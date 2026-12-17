/* Ctrl+K: everything there is to do, every conversation (also by what was said in it), every file. */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { desktop } from "@/core/platform";
import type { Session, UiMessage } from "@/core/types";
import { fuzzy, suggest } from "@/core/workspace/mentions";
import { useCheckpoints } from "@/state/checkpoints";
import { openMission } from "@/state/mission";
import { forkToWorktree } from "@/state/worktree";
import { useStore } from "@/state/store";
import { useProcesses } from "@/state/processes";
import { IconChart, IconChat, IconCode, IconColumns, IconCopy, IconEye, IconFile, IconGlobe, IconPanel, IconPlus, IconRotate, IconSearch, IconSettings, IconSidebar, IconStore, IconTerminal, IconUsers, IconBot } from "./icons";
import { cx, usePresence } from "./primitives";
import { useThemeList } from "./themes";

type State = ReturnType<typeof useStore.getState>;

interface PaletteState {
  open: boolean;
  set(open: boolean): void;
}
export const usePalette = create<PaletteState>((set) => ({ open: false, set: (open) => set({ open }) }));

interface Item {
  id: string;
  group: "Actions" | "Conversations" | "Files";
  label: string;
  /** more words to find it by */
  also?: string;
  hint?: ReactNode;
  icon: ReactNode;
  run(): void;
}

const SETTINGS: [State["settingsTab"], string, string][] = [
  ["account", "Account & sync", "sign out"],
  ["providers", "Providers", "models api key"],
  ["agent", "Agent & search", "effort tools verify"],
  ["permissions", "Permissions", "allow ask"],
  ["connectors", "Connectors", "github gmail mcp bridge"],
  ["skills", "Skills & macros", "slash commands"],
  ["alerts", "Usage & Budget", "spend lifetime cost limit"],
  ["tokens", "Token & Context", "history compact"],
  ["appearance", "Appearance", "glass motion"],
  ...(desktop ? ([["desktop", "Desktop app", "cli update tray"]] as [State["settingsTab"], string, string][]) : []),
  ["memory", "Memory", "profile"],
  ["data", "Data", "backup export"],
  ["about", "About", "version update"],
];

const saidIn = (m: UiMessage): string => (m.role === "user" ? (m.text ?? "") : (m.blocks ?? []).map((b) => (b.type === "text" ? b.text : "")).join(" "));

/** where in a conversation the words are */
function found(s: Session, q: string): string | null {
  for (let i = s.messages.length - 1; i >= 0; i--) {
    const t = saidIn(s.messages[i]);
    const at = t.toLowerCase().indexOf(q);
    if (at >= 0) return `${at > 24 ? "…" : ""}${t.slice(Math.max(0, at - 24), at + q.length + 60).replace(/\s+/g, " ")}`;
  }
  return null;
}

export function CommandPalette() {
  const { open, set } = usePalette();
  const { mounted, state } = usePresence(open, 160);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      set(!usePalette.getState().open);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [set]);
  return mounted ? createPortal(<Palette state={state} close={() => set(false)} />, document.body) : null;
}

function Palette({ state, close }: { state: string; close: () => void }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const actions = useActions();
  const sessions = useStore((s) => s.sessions);
  const activeId = useStore((s) => s.activeId);
  const files = useStore((s) => s.files);
  const query = q.trim().toLowerCase();

  useEffect(() => () => before.current?.focus?.({ preventScroll: true }), []);
  useEffect(() => setAt(0), [query]);

  const items = useMemo(() => {
    const best = <T,>(all: T[], score: (x: T) => number, max: number) =>
      all
        .map((x) => ({ x, s: score(x) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s)
        .slice(0, max)
        .map((r) => r.x);
    const words = (text: string, also = "") => {
      const t = text.toLowerCase();
      if (t.startsWith(query)) return 100;
      if (t.includes(query)) return 80;
      return query.split(/\s+/).every((w) => `${t} ${also.toLowerCase()}`.includes(w)) ? 60 : 0;
    };
    const acts = query ? best(actions, (i) => words(i.label, i.also), 8) : actions.slice(0, 7);
    const open = (s: Session) => () => {
      const st = useStore.getState();
      const view = s.buddy ? "buddy" : "studio";
      if (st.view !== view) st.setView(view);
      st.selectSession(s.id);
    };
    const asItem = (s: Session, hint?: string): Item => ({ id: `s:${s.id}`, group: "Conversations", label: s.buddy?.name ?? s.title, hint, icon: s.buddy ? <IconBot size={14} /> : s.mode === "code" ? <IconCode size={14} /> : s.mode === "cowork" ? <IconUsers size={14} /> : <IconChat size={14} />, run: open(s) });
    let talks: Item[];
    if (!query) talks = sessions.filter((s) => s.id !== activeId && !s.buddy && s.messages.length).slice(0, 5).map((s) => asItem(s));
    else {
      const named = best(sessions, (s) => words(s.buddy?.name ?? s.title), 6);
      talks = named.map((s) => asItem(s));
      if (query.length > 2)
        for (const s of sessions) {
          if (talks.length >= 9) break;
          if (named.includes(s)) continue;
          const hit = found(s, query);
          if (hit) talks.push(asItem(s, hit));
        }
    }
    const docs: Item[] = query.length > 1 ? suggest(query, Object.keys(files), 12).filter((p) => !p.endsWith("/") && fuzzy(query, p) > 10).slice(0, 5).map((p) => ({ id: `f:${p}`, group: "Files", label: p.split("/").at(-1)!, hint: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : undefined, icon: <IconFile size={14} />, run: () => useStore.getState().setOpenFile(p) })) : [];
    return [...acts, ...talks, ...docs];
  }, [query, actions, sessions, activeId, files]);

  const chosen = Math.min(at, items.length - 1);
  // in braces: in a new Chromium scrollIntoView returns a promise, which React would take for a cleanup
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [chosen, items]);

  const pick = (i: Item | undefined) => {
    if (!i) return;
    before.current = null;
    close();
    i.run();
  };

  return (
    <div data-state={state} className="modal-root fixed inset-0 z-[60] flex justify-center p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Commands and search">
      <div className="modal-backdrop absolute inset-0" onClick={close} />
      <div className="modal-panel relative flex h-fit max-h-[min(70vh,560px)] w-full max-w-[580px] flex-col overflow-hidden border border-line-strong bg-panel shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
        <div className="flex flex-none items-center gap-3 border-b border-line px-4">
          <IconSearch size={15} className="text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Do something, or find a conversation or file"
            aria-label="Search"
            className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-dim"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (items.length) setAt((chosen + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                pick(items[chosen]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          />
        </div>
        <div ref={list} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {items.map((i, n) => (
            <div key={i.id}>
              {items[n - 1]?.group !== i.group && <div className="px-2.5 pb-1 pt-2 text-[11.5px] text-faint">{i.group}</div>}
              <button
                role="option"
                tabIndex={-1}
                aria-selected={n === chosen}
                onMouseMove={() => n !== chosen && setAt(n)}
                onClick={() => pick(i)}
                className={cx("flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-[13px]", n === chosen && "bg-hover")}
              >
                <span className="flex-none text-faint">{i.icon}</span>
                <span className={cx("truncate", i.hint ? "max-w-[60%] flex-none" : "flex-1")}>{i.label}</span>
                {i.hint && <span className="min-w-0 flex-1 truncate text-right text-[11.5px] text-faint">{i.hint}</span>}
              </button>
            </div>
          ))}
          {!items.length && <div className="px-3 py-6 text-center text-[13px] text-faint">Nothing found for “{q.trim()}”.</div>}
        </div>
      </div>
    </div>
  );
}

function useActions(): Item[] {
  const st = useStore.getState;
  const themes = useThemeList();
  const theme = useStore((s) => s.settings.theme);
  const sid = useStore((s) => s.activeId);
  const undone = useCheckpoints((s) => !!s.undone[sid]);
  const online = useStore((s) => s.bridge.state === "online");
  return useMemo(() => {
    const a = (id: string, label: string, icon: ReactNode, run: () => void, also?: string, hint?: ReactNode): Item => ({ id: `a:${id}`, group: "Actions", label, icon, run, also, hint });
    const studio = () => st().view !== "studio" && st().setView("studio");
    const panel = (p: State["panel"]) => () => {
      if (st().view === "market") studio();
      st().openPanel(p);
    };
    return [
      a("new", "New session", <IconPlus size={14} />, () => (studio(), st().newSession()), "conversation chat"),
      a("changes", "Review changes", <IconCopy size={14} />, panel("changes"), "diff files undo", "/diff"),
      a("undo", "Undo the last message", <IconRotate size={14} className="-scale-x-100" />, () => void st().send("/undo", []), "rewind checkpoint back", "/undo"),
      ...(undone ? [a("redo", "Redo", <IconRotate size={14} />, () => void st().redo(), "rewind")] : []),
      a("preview", "Open the builder", <IconEye size={14} />, panel("preview"), "website preview 3d scene"),
      ...(desktop ? [a("browser", "Open the AI browser", <IconGlobe size={14} />, panel("browser"), "web page search")] : []),
      a("files", "Open the files", <IconPanel size={14} />, panel("files"), "workspace editor"),
      ...(online ? [a("term", "Show or hide the terminal", <IconTerminal size={14} />, () => useProcesses.getState().setOpen(!useProcesses.getState().open), "console shell", "Ctrl+`")] : []),
      a("mission", "Open Mission Control", <IconChart size={14} />, () => openMission(), "tasks agents running approvals status overview", "Ctrl+Shift+M"),
      a("remote", "Mobile Remote: control Spark from your phone", <IconChart size={14} />, () => openMission(true, true), "phone qr pair remote mobile"),
      ...(desktop?.worktree ? [a("fork", "Fork to Worktree", <IconCopy size={14} />, () => void forkToWorktree(), "git branch worktree isolate experiment refactor")] : []),
      a("usage", "Usage and cost", <IconChart size={14} />, () => st().setModal("usage"), "spend money tokens"),
      ...(["code", "cowork", "chat"] as const).map((m) => a(`mode-${m}`, `Switch to ${m[0].toUpperCase()}${m.slice(1)} mode`, <IconCode size={14} />, () => (studio(), st().setMode(m)))),
      a("compare", "Compare two models", <IconColumns size={14} />, () => st().setCompareOn(!st().compareOn), "arena side by side"),
      a("compact", "Compact the conversation", <IconCopy size={14} />, () => void st().compact(), "summarize context tokens"),
      a("side", "Show or hide the sidebar", <IconSidebar size={14} />, () => st().toggleSidebar(), undefined, "Ctrl+B"),
      a("studio", "Go to the Studio", <IconChat size={14} />, () => st().setView("studio")),
      a("buddy", "Go to SparkBuddy", <IconBot size={14} />, () => st().setView("buddy"), "agents teams"),
      a("market", "Go to the Marketplace", <IconStore size={14} />, () => st().setView("market"), "themes skills"),
      ...SETTINGS.map(([tab, label, also]) => a(`set-${tab}`, `Settings: ${label}`, <IconSettings size={14} />, () => st().setModal("settings", tab), also)),
      ...themes.filter((t) => t.id !== theme).map((t) => a(`theme-${t.id}`, `Theme: ${t.name}`, <span className="block size-3.5 rounded-full border border-line-strong" style={{ background: t.swatch }} />, () => st().setTheme(t.id), "color appearance")),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themes, theme, undone, online]);
}
