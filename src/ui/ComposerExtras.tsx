/* ============================================================
   v3.0 composer extras:
   • slash-command autocomplete (built-ins + skills), keyboard driven
   • Compare toggle with Model A / Model B pickers
   • context meter with /compact, /clear and "Save workflow as skill"
   ============================================================ */

import { runningMods, useMods } from "@/state/mods";
import { Fragment, useMemo, useRef, useState } from "react";
import { modelNotes } from "@/core/modelRank";
import { approxTokens, formatPrice, priceOf } from "@/core/pricing";
import { BUILTIN_ORDER, kindOf, modelListFor, formatModelDisplayName, shortOf, type ProviderKey } from "@/core/providers";
import { discoverProject } from "@/core/skills/skills";
import type { ChatMsg } from "@/core/types";
import { shapeHistory } from "@/core/agent/context";
import { selectModel, useActiveSession, useStore, type CompareSlot } from "@/state/store";
import { caretCls, ModelBadges, ModelHeading, pillCls } from "./ComposerControls";
import { IconCheck, IconChevronDown, IconColumns, IconSearch } from "./icons";
import { cx, PopoverPanel, useDismiss } from "./primitives";

/* ---------------- slash menu ---------------- */

export interface SlashItem {
  name: string;
  hint: string;
  kind: "command" | "skill" | "macro";
  /** commands that run immediately when picked */
  instant?: boolean;
}

const COMMANDS: SlashItem[] = [
  { name: "diff", hint: "Review what Spark changed in your files", kind: "command", instant: true },
  { name: "undo", hint: "Go back to before your last message, files included", kind: "command", instant: true },
  { name: "redo", hint: "Take the last undo back", kind: "command", instant: true },
  { name: "btw", hint: "Ask something on the side, also while Spark works", kind: "command" },
  { name: "compact", hint: "Summarize the conversation into a checkpoint to free context", kind: "command", instant: true },
  { name: "clear", hint: "Clear this conversation's messages (asks first)", kind: "command", instant: true },
  { name: "compare", hint: "Toggle side-by-side model comparison", kind: "command", instant: true },
  { name: "preview", hint: "Open the live preview of the workspace", kind: "command", instant: true },
  { name: "new", hint: "Start a new session", kind: "command", instant: true },
  { name: "skills", hint: "Manage skills", kind: "command", instant: true },
  { name: "memory", hint: "Cross-session memory settings", kind: "command", instant: true },
  { name: "usage", hint: "Usage & spend", kind: "command", instant: true },
];

/** items matching the current input, or null when the menu shouldn't show */
export function useSlashItems(text: string): SlashItem[] | null {
  const session = useActiveSession();
  const files = useStore((s) => s.files);
  const skills = useStore((s) => s.settings.skills);
  const m = text.match(/^\/([\w-]*)$/);
  const query = m?.[1].toLowerCase() ?? null;
  const all = useMemo(() => {
    const project = session.mode === "code" || session.mode === "cowork" ? discoverProject(files).skills : [];
    const seen = new Set<string>();
    const sk: SlashItem[] = [];
    for (const s of [...project, ...skills.filter((x) => x.enabled)]) {
      if (seen.has(s.name)) continue;
      seen.add(s.name);
      sk.push({ name: s.name, hint: s.description || "No description", kind: s.macro ? "macro" : "skill" });
    }
    return [...COMMANDS, ...sk];
  }, [files, skills, session.mode]);
  if (query == null) return null;
  const hits = all.filter((i) => i.name.startsWith(query) || (query.length > 1 && i.name.includes(query)));
  return hits.length ? hits.slice(0, 60) : null;
}

export function SlashMenu({ items, index, onPick, onHover }: { items: SlashItem[]; index: number; onPick: (i: SlashItem) => void; onHover: (i: number) => void }) {
  return (
    <PopoverPanel open autoFocus={false} role="listbox" className="slash-menu bottom-full left-2 mb-2 w-[min(460px,calc(100%-1rem))] p-1.5">
      <div className="px-2.5 pb-1 pt-1 text-[11px] text-faint">Commands & skills · ↑↓ to move · Enter to pick · Esc to close</div>
      <div className="max-h-[300px] overflow-y-auto">
        {items.map((it, i) => (
          <button
            key={`${it.kind}:${it.name}`}
            role="option"
            aria-selected={i === index}
            ref={(el) => {
              if (i === index) el?.scrollIntoView({ block: "nearest" });
            }}
            onMouseDown={(e) => {
              e.preventDefault(); // keep focus in the textarea
              onPick(it);
            }}
            onMouseEnter={() => onHover(i)}
            className="slash-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left"
          >
            <span className="max-w-[170px] flex-none truncate font-mono text-[12.5px] text-fg">/{it.name}</span>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-faint">{it.hint}</span>
            {it.kind !== "command" && <span className="flex-none rounded border border-line px-1 text-[10px] text-faint">{it.kind}</span>}
          </button>
        ))}
      </div>
    </PopoverPanel>
  );
}

/* ---------------- compare ---------------- */

export const connectedProviders = (providers: Record<string, { apiKey?: string; baseUrl?: string } | undefined>): ProviderKey[] => [
  ...BUILTIN_ORDER.filter((p) => providers[p]?.apiKey),
  ...Object.keys(providers).filter((k) => k.startsWith("custom:") && providers[k]?.baseUrl),
];

export function ComparePill() {
  const on = useStore((s) => s.compareOn);
  const setOn = useStore((s) => s.setCompareOn);
  const running = useStore((s) => !!s.running);
  return (
    <>
      <button
        disabled={running}
        onClick={() => setOn(!on)}
        className={cx(pillCls(on), "ctl-extra flex-none")}
        aria-label="Compare"
        aria-pressed={on}
        title="Compare two models side by side (/compare)"
      >
        <IconColumns size={15} className="ctl-icon" />
        <span className="ctl-label">Compare</span>
        {on && <span className="size-1.5 rounded-full bg-fg" aria-hidden="true" />}
      </button>
      {on && (
        <>
          <CompareSlotPill slot="a" />
          <span className="flex-none text-[11px] text-dim">vs</span>
          <CompareSlotPill slot="b" />
        </>
      )}
    </>
  );
}

function CompareSlotPill({ slot }: { slot: "a" | "b" }) {
  const value = useStore((s) => s.settings.compare[slot]);
  const setSlot = useStore((s) => s.setCompareSlot);
  const running = useStore((s) => !!s.running);
  return <ModelSlotPill label={`Model ${slot.toUpperCase()}`} tag={slot.toUpperCase()} value={value} onChange={(v) => setSlot(slot, v)} disabled={running} />;
}

/** a provider + model choice in a pill (compare slots, Settings → Models & Routing) */
export function ModelSlotPill({ label, tag, value, onChange, disabled, below, wide }: { label: string; tag?: string; value: CompareSlot; onChange: (v: CompareSlot) => void; disabled?: boolean; below?: boolean; wide?: boolean }) {
  const providerCfgs = useStore((s) => s.settings.providers);
  const settings = { providers: providerCfgs };
  const [open, setOpen] = useState(false);
  const [prov, setProv] = useState<ProviderKey>(value.provider);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setQ("");
  };
  useDismiss(open, ref, close);
  const providers = connectedProviders(settings.providers);
  const cfg = settings.providers[prov];
  const list = useMemo(() => {
    const all = modelListFor(kindOf(prov), cfg);
    const n = q.trim().toLowerCase();
    return n ? all.filter((m) => m.id.toLowerCase().includes(n) || m.label.toLowerCase().includes(n)) : all;
  }, [prov, cfg, q]);
  const custom = q.trim() && !list.some((m) => m.id === q.trim()) ? q.trim() : null;
  const pick = (model: string) => {
    onChange({ provider: prov, model });
    close();
  };
  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        disabled={disabled}
        onClick={() => {
          setProv(value.provider);
          setOpen((o) => !o);
        }}
        className={cx(pillCls(open), wide ? "max-w-[260px]" : "max-w-[165px]", "disabled:opacity-60")}
        title={`${label}: ${value.model || "not set"}`}
      >
        {tag && <span className="font-semibold text-faint">{tag}</span>}
        <span className="min-w-0 truncate text-fg">{value.model ? formatModelDisplayName(value.model) : "Choose…"}</span>
        <IconChevronDown size={11} className={caretCls(open)} />
      </button>
      <PopoverPanel open={open} role="listbox" className={cx(below ? "top-9 right-0" : "bottom-9 left-0", "w-[340px] max-w-[calc(100vw-2rem)]")}>
        <div className="px-3 pt-2.5 text-[11px] text-faint">{label}</div>
        {providers.length > 0 ? (
          <div className="flex flex-wrap gap-1 border-b border-line p-2">
            {providers.map((p) => (
              <button
                key={p}
                onClick={() => setProv(p)}
                className={cx("h-6.5 rounded-md px-2 text-[11.5px] transition-colors", p === prov ? "bg-hover text-fg" : "text-faint hover:text-muted")}
              >
                {shortOf(p, settings.providers[p])}
              </button>
            ))}
          </div>
        ) : (
          <div className="px-3 py-2 text-[12px] text-faint">Connect a provider in Settings first.</div>
        )}
        <div className="flex items-center gap-2 border-b border-line px-3">
          <IconSearch size={14} className="text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search or type a model id…"
            className="h-9 flex-1 bg-transparent text-[13px] outline-none placeholder:text-dim"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (custom || list[0])) pick(custom ?? list[0].id);
            }}
          />
        </div>
        <div className="max-h-[280px] overflow-y-auto p-1.5">
          {custom && (
            <button onClick={() => pick(custom)} className="flex w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-hover/70">
              Use “{custom}”
            </button>
          )}
          {list.map((m, i) => {
            const active = m.id === value.model && prov === value.provider;
            const notes = modelNotes(m.id, formatPrice(priceOf(cfg, m.id)));
            return (
              <Fragment key={m.id}>
              <ModelHeading list={list} at={i} />
              <button title={notes.map((n) => n.text).join("\n") || undefined} onClick={() => pick(m.id)} className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left", active ? "bg-hover" : "hover:bg-hover/70")}>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[13px]">
                    <span className="truncate">{m.label}</span>
                    <ModelBadges notes={notes} />
                  </span>
                  <span className="block truncate text-[11px] text-faint">{m.id}</span>
                </span>
                {active && <IconCheck size={13} />}
              </button>
              </Fragment>
            );
          })}
        </div>
      </PopoverPanel>
    </div>
  );
}

/* ---------------- context meter ---------------- */

/** rough context window by model family (tokens) */
export function contextWindow(model: string): number {
  const m = model.toLowerCase();
  if (/gemini/.test(m)) return 1_000_000;
  if (/gpt-4\.1|llama-4/.test(m)) return 1_000_000;
  if (/gpt-5|o3|o4/.test(m)) return 400_000;
  if (/claude|anthropic|opus|sonnet|haiku|fable/.test(m)) return 200_000;
  if (/grok/.test(m)) return 256_000;
  return 128_000;
}

/** approximate tokens of the history the next request will carry (images ≈ 1.6k each) */
export function historyTokens(history: ChatMsg[]): number {
  let chars = 0;
  let images = 0;
  for (const m of history) {
    chars += m.content.length;
    if (m.role === "assistant" && m.toolCalls) chars += JSON.stringify(m.toolCalls).length;
    if (m.role === "user")
      for (const a of m.attachments ?? []) {
        if (a.kind === "image") images++;
        else chars += a.text?.length ?? a.name.length;
      }
  }
  return approxTokens(chars) + images * 1600;
}

const fmtK = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : `${n}`);

export function ContextMeter() {
  const session = useActiveSession();
  const model = useStore(selectModel);
  const running = useStore((s) => !!s.running);
  const compact = useStore((s) => s.compact);
  const setConfirm = useStore((s) => s.setConfirm);
  const saveWorkflow = useStore((s) => s.saveWorkflowAsSkill);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const chosen = useStore((s) => s.settings.historyLevel);
  const paced = useMods((s) => runningMods(s).find((m) => m.manifest.pacing.history)?.manifest.pacing.history);
  const level = paced ?? chosen;
  // what the next request carries: the system prompt and tools (~1.5k) and as much history as the user chose
  const used = useMemo(() => historyTokens(shapeHistory(session.history, level)) + (session.history.length ? 1500 : 0), [session.history, level]);
  const max = contextWindow(model);
  const pct = Math.min(100, (used / max) * 100);
  const tone = pct >= 85 ? "high" : pct >= 60 ? "warn" : "ok";
  const empty = !session.history.length;
  return (
    <div className="ctl-extra relative flex-none" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className={cx(pillCls(open), "gap-2 text-[11.5px] tabular-nums")}
        title={`About ${used.toLocaleString()} of ${max.toLocaleString()} tokens of context in use`}
        aria-expanded={open}
        aria-label="Context usage"
      >
        <span className={cx(tone === "high" ? "text-bad" : tone === "warn" && "text-warn")}>
          {fmtK(used)}
        </span>
      </button>
      <PopoverPanel open={open} role="menu" origin="bottom right" className="bottom-9 right-0 w-72 p-1.5">
        <div className="px-2.5 pb-2 pt-1.5">
          <div className="text-[12px] text-muted">Context · {formatModelDisplayName(model) || "no model"}</div>
          <div className="mt-1 font-mono text-[11.5px] tabular-nums text-faint">
            ≈{used.toLocaleString()} of {max.toLocaleString()} tokens ({pct.toFixed(pct < 10 ? 1 : 0)}%)
          </div>
          <div className="meter-bar mt-2" data-level={tone}>
            <i style={{ width: `${pct}%` }} />
          </div>
        </div>
        <MeterItem
          label="Compact"
          hint="Checkpoint the conversation with the active model (keeps files, decisions & SPARK.md rules)"
          disabled={running || session.history.length < 3}
          onClick={() => {
            setOpen(false);
            void compact();
          }}
        />
        <MeterItem
          label="Clear"
          hint="Reset this session's messages (asks first)"
          disabled={running || (empty && !session.messages.length)}
          onClick={() => {
            setOpen(false);
            setConfirm("clear");
          }}
        />
        <MeterItem
          label="Save workflow as skill"
          hint="The agent turns this session's workflow into a reusable SKILL.md"
          disabled={running || session.history.length < 2}
          onClick={() => {
            setOpen(false);
            saveWorkflow();
          }}
        />
      </PopoverPanel>
    </div>
  );
}

function MeterItem({ label, hint, disabled, onClick }: { label: string; hint: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button disabled={disabled} onClick={onClick} className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-hover disabled:opacity-40 disabled:hover:bg-transparent">
      <span className="text-[13px]">{label}</span>
      <span className="text-[11px] text-faint">{hint}</span>
    </button>
  );
}
