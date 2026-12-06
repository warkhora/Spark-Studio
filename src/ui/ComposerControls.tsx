/* ============================================================
   Controls that live INSIDE the prompt composer's toolbar:
   mode switcher · model picker · web-search toggle · local folder.
   Every popover opens upward and animates in and out.
   ============================================================ */

import { useMemo, useRef, useState } from "react";
import { supportsVision } from "@/core/models";
import { formatPrice, priceFor } from "@/core/pricing";
import { BUILTIN_ORDER, defOf, kindOf, modelListFor, prettyModel, shortOf } from "@/core/providers";
import type { Mode } from "@/core/types";
import { diskSupported } from "@/core/workspace/disk";
import { selectModel, useActiveSession, useSessionDisk, useStore } from "@/state/store";
import { IconChat, IconCheck, IconChevronDown, IconCode, IconFolder, IconGlobe, IconMap, IconPlus, IconSearch, IconUsers, IconX } from "./icons";
import { cx, PopoverPanel, useDismiss } from "./primitives";

/** shared look of every composer pill */
export const pillCls = (active = false) =>
  cx(
    "inline-flex h-7 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[11.5px] transition-colors duration-200 disabled:opacity-50",
    active ? "border-line-strong bg-hover text-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"
  );

/* ---------------- mode ---------------- */

export const MODES: { value: Mode; label: string; icon: typeof IconCode; title: string }[] = [
  { value: "code", label: "Code", icon: IconCode, title: "Full workspace read/write, verification loop" },
  { value: "cowork", label: "Cowork", icon: IconUsers, title: "Documents, batching, sub-agents, approvals" },
  { value: "plan", label: "Plan", icon: IconMap, title: "Read-only architecture & planning" },
  { value: "chat", label: "Chat", icon: IconChat, title: "Conversation + live artifacts" },
];

export function ModePill() {
  const session = useActiveSession();
  const setMode = useStore((s) => s.setMode);
  const running = useStore((s) => s.running === s.activeId);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const cur = MODES.find((m) => m.value === session.mode) ?? MODES[0];

  return (
    <div className="relative" ref={ref}>
      <button
        disabled={running}
        onClick={() => setOpen((o) => !o)}
        className={pillCls(open)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={running ? "Mode can't change while a task runs" : `${cur.label} mode — click to switch`}
      >
        <cur.icon size={13} />
        <span className="font-medium text-fg">{cur.label}</span>
        <IconChevronDown size={11} className={cx("text-faint transition-transform duration-200", open && "rotate-180")} />
      </button>
      <PopoverPanel open={open} role="menu" className="bottom-9 left-0 w-72 p-1.5">
        <div className="px-2.5 pb-1.5 pt-1 text-[11px] text-faint">Mode for this session</div>
        {MODES.map((m) => {
          const active = m.value === session.mode;
          return (
            <button
              key={m.value}
              role="menuitemradio"
              aria-checked={active}
              onClick={() => {
                setMode(m.value);
                setOpen(false);
              }}
              className={cx("flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", active ? "bg-hover" : "hover:bg-hover/70")}
            >
              <m.icon size={15} className="mt-0.5 flex-none text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px]">{m.label}</span>
                <span className="block text-[11px] text-faint">{m.title}</span>
              </span>
              {active && <IconCheck size={13} className="mt-1 flex-none" />}
            </button>
          );
        })}
      </PopoverPanel>
    </div>
  );
}

/* ---------------- model ---------------- */

export function ModelPill() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const providers = useStore((s) => s.settings.providers);
  const providerId = useStore((s) => s.settings.provider);
  const webSearch = useStore((s) => s.settings.webSearch);
  const searchMode = useStore((s) => s.settings.searchMode);
  const settings = { providers, provider: providerId, webSearch, searchMode };
  const model = useStore(selectModel);
  const updateSettings = useStore((s) => s.updateSettings);
  const setModel = useStore((s) => s.setModel);
  const setModal = useStore((s) => s.setModal);
  const running = useStore((s) => !!s.running);
  const provider = settings.provider;
  const cfg = settings.providers[provider];
  const close = () => {
    setOpen(false);
    setQ("");
  };
  useDismiss(open, ref, close);

  const list = useMemo(() => {
    const all = modelListFor(kindOf(provider), cfg);
    const needle = q.trim().toLowerCase();
    return needle ? all.filter((m) => m.id.toLowerCase().includes(needle) || m.label.toLowerCase().includes(needle)) : all;
  }, [provider, cfg, q]);

  const connectedProviders = [
    ...BUILTIN_ORDER.filter((p) => settings.providers[p]?.apiKey),
    ...Object.keys(settings.providers).filter((k) => k.startsWith("custom:") && settings.providers[k]?.baseUrl),
  ];
  const custom = q.trim() && !list.some((m) => m.id === q.trim()) ? q.trim() : null;
  const pick = (id: string) => {
    setModel(id);
    close();
  };

  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        disabled={running}
        onClick={() => (open ? close() : setOpen(true))}
        className={cx(pillCls(open), "max-w-[260px]")}
        title={`${shortOf(provider, cfg)} · ${model || "no model"} — click to change`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="text-faint">{shortOf(provider, cfg)}</span>
        <span className="text-dim">·</span>
        <span className="min-w-0 truncate font-medium text-fg">{model ? prettyModel(model) : "Choose model"}</span>
        <IconChevronDown size={11} className={cx("flex-none text-faint transition-transform duration-200", open && "rotate-180")} />
      </button>
      <PopoverPanel open={open} role="listbox" className="bottom-9 left-0 w-[360px] max-w-[calc(100vw-2rem)]">
        {connectedProviders.length > 1 && (
          <div className="flex flex-wrap gap-1 border-b border-line p-2">
            {connectedProviders.map((p) => (
              <button
                key={p}
                onClick={() => updateSettings({ provider: p })}
                className={cx("h-6.5 rounded-md px-2 text-[11.5px] transition-colors", p === provider ? "bg-hover text-fg" : "text-faint hover:text-muted")}
              >
                {shortOf(p, settings.providers[p])}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 border-b border-line px-3">
          <IconSearch size={14} className="text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search or type a model id…"
            className="h-10 flex-1 bg-transparent text-[13px] outline-none placeholder:text-dim"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (custom || list[0])) pick(custom ?? list[0].id);
            }}
          />
        </div>
        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {custom && <PickRow label={`Use “${custom}”`} sub="custom model id" active={false} onPick={() => pick(custom)} />}
          {list.map((m) => (
            <PickRow
              key={m.id}
              label={m.label}
              badge={m.badge}
              sub={`${m.id} · ${formatPrice(priceFor(m.id, cfg?.livePrices))}${supportsVision(m.id, cfg) ? " · vision" : ""}`}
              active={m.id === model}
              onPick={() => pick(m.id)}
            />
          ))}
          {!list.length && !custom && <div className="px-3 py-6 text-center text-[12.5px] text-faint">No models. Validate your key in Settings to load the catalog.</div>}
        </div>
        <button
          onClick={() => {
            close();
            setModal("settings", "providers");
          }}
          className="w-full border-t border-line px-3 py-2.5 text-left text-[12px] text-faint hover:text-muted"
        >
          Manage providers & keys…
        </button>
      </PopoverPanel>
    </div>
  );
}

function PickRow({ label, sub, badge, active, onPick }: { label: string; sub: string; badge?: string; active: boolean; onPick: () => void }) {
  return (
    <button onClick={onPick} className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors", active ? "bg-hover" : "hover:bg-hover/70")}>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13px]">
          <span className="truncate">{label}</span>
          {badge && <span className="rounded bg-spark/15 px-1 text-[9.5px] font-semibold text-spark">{badge}</span>}
        </span>
        <span className="block truncate text-[11px] text-faint">{sub}</span>
      </span>
      {active && <span className="size-1.5 rounded-full bg-fg" />}
    </button>
  );
}

/* ---------------- web search toggle ---------------- */

/** never disappears: turquoise when on, muted gray when off (colors in index.css, per theme) */
export function SearchToggle() {
  const webSearch = useStore((s) => s.settings.webSearch);
  const searchMode = useStore((s) => s.settings.searchMode);
  const provider = useStore((s) => s.settings.provider);
  const updateSettings = useStore((s) => s.updateSettings);
  // Spark's own web tools (LangSearch) work with every provider; provider-native only where it exists
  const label = searchMode === "spark" ? "Spark web tools · LangSearch" : defOf(provider).webSearchLabel;
  const on = webSearch && !!label;
  return (
    <button
      type="button"
      data-on={on}
      aria-pressed={on}
      disabled={!label}
      onClick={() => updateSettings({ webSearch: !webSearch })}
      className="search-toggle inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60"
      title={!label ? "Web search isn't available for this provider" : on ? `Web search on (${label}) — click to turn off` : "Web search off — click to turn on"}
    >
      <IconGlobe size={12} />
      Search
    </button>
  );
}

/* ---------------- local folder (Code & Cowork) ---------------- */

function ago(t: number): string {
  const s = (Date.now() - t) / 1000;
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function FolderMenu() {
  const session = useActiveSession();
  const disk = useSessionDisk();
  const recent = useStore((s) => s.recentFolders);
  const running = useStore((s) => s.running === s.activeId);
  const connectFolder = useStore((s) => s.connectFolder);
  const connectRecent = useStore((s) => s.connectRecentFolder);
  const forgetRecent = useStore((s) => s.forgetRecentFolder);
  const disconnect = useStore((s) => s.disconnectFolder);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  if (session.mode !== "code" && session.mode !== "cowork") return null;
  const supported = diskSupported();
  const act = (fn: () => unknown) => {
    setOpen(false);
    void fn();
  };

  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={cx(pillCls(open), "max-w-[200px]")}
        aria-haspopup="menu"
        aria-expanded={open}
        title={disk.connected ? `This session edits “${disk.name}” directly` : "Connect a local folder to this session"}
      >
        {disk.connected && <span className="size-1.5 flex-none rounded-full bg-ok" />}
        <IconFolder size={13} className="flex-none" />
        <span className="min-w-0 truncate">{disk.connected ? disk.name : "Folder"}</span>
        <IconChevronDown size={11} className={cx("flex-none text-faint transition-transform duration-200", open && "rotate-180")} />
      </button>
      <PopoverPanel open={open} role="menu" className="bottom-9 left-0 w-72 p-1.5">
        {!supported ? (
          <div className="px-2.5 py-2 text-[12px] text-faint">Local folders need Chrome, Edge or Arc (File System Access API).</div>
        ) : (
          <>
            <button
              role="menuitem"
              disabled={running}
              onClick={() => act(connectFolder)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-hover disabled:opacity-50"
            >
              <IconPlus size={14} className="text-muted" />
              Connect New Local Folder…
            </button>
            {recent.length > 0 && (
              <>
                <div className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-[11px] text-faint">Recent folders · click to connect to this session</div>
                {recent.map((r) => {
                  const current = disk.connected && disk.name === r.name;
                  return (
                    <div key={r.id} className="group flex items-center rounded-lg transition-colors hover:bg-hover">
                      <button
                        role="menuitem"
                        disabled={running || current}
                        onClick={() => act(() => connectRecent(r.id))}
                        className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-left disabled:cursor-default"
                      >
                        <IconFolder size={13} className={cx("flex-none", current ? "text-ok" : "text-faint")} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px]">{r.name}</span>
                          <span className="block text-[10.5px] text-faint">{current ? "connected to this session" : `last used ${ago(r.lastUsed)}`}</span>
                        </span>
                      </button>
                      <button
                        onClick={() => void forgetRecent(r.id)}
                        className="mr-1.5 grid size-6 flex-none place-items-center rounded-md text-dim opacity-0 transition-opacity hover:text-fg group-hover:opacity-100 focus-visible:opacity-100"
                        aria-label={`Remove ${r.name} from recent folders`}
                        title="Remove from recent"
                      >
                        <IconX size={12} />
                      </button>
                    </div>
                  );
                })}
              </>
            )}
            {disk.connected && (
              <button
                role="menuitem"
                disabled={running}
                onClick={() => act(disconnect)}
                className="mt-1 flex w-full items-center gap-2.5 rounded-lg border-t border-line px-2.5 pb-1.5 pt-2.5 text-left text-[13px] text-bad-fg transition-colors hover:bg-hover disabled:opacity-50"
              >
                <IconX size={14} />
                <span>
                  Disconnect Folder
                  <span className="block text-[10.5px] text-faint">Files are snapshotted into this session's sandbox</span>
                </span>
              </button>
            )}
          </>
        )}
      </PopoverPanel>
    </div>
  );
}
