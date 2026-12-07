/* The interactive showcase: a working miniature of the app's window. Nothing
   here calls an AI model; every reply is a script, and the controls really work. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { IconBot, IconChat, IconCheck, IconCode, IconFile, IconFolder, IconGlobe, IconPause, IconPlay, IconRefresh, IconSend, IconUsers } from "@/ui/icons";
import { Select } from "@/ui/pickers";
import { cx, Segmented, Toggle } from "@/ui/primitives";
import { Logo, useReducedMotion } from "./common";

type ModeId = "chat" | "code" | "cowork" | "buddy";

const MODES: { id: ModeId; name: string; icon: typeof IconChat; line: string; title: string; view: (p: ViewProps) => ReactNode }[] = [
  { id: "chat", name: "Chat", icon: IconChat, line: "Ask anything, and switch models without starting over.", title: "Pricing question", view: ChatView },
  { id: "code", name: "Code", icon: IconCode, line: "Say what to change. See the edit and the running app side by side.", title: "Focus timer", view: CodeView },
  { id: "cowork", name: "Cowork", icon: IconUsers, line: "Hand over a big job. It asks what matters, shows you a plan, then does the work.", title: "Sort Downloads", view: CoworkView },
  { id: "buddy", name: "SparkBuddy and teams", icon: IconBot, line: "Agents that work on a schedule, or as a team of specialists that check each other.", title: "SparkBuddy", view: BuddyView },
];

interface ViewProps {
  /** the demo is on screen */
  live: boolean;
}

/* ---------------- animation helpers ---------------- */

/** walks 0 → delays.length while `live`; jumps to the end with reduced motion */
export function useSteps(delays: number[], live: boolean, runKey: unknown = 0): number {
  const reduced = useReducedMotion();
  const [n, setN] = useState(0);
  const key = useRef(runKey);
  useEffect(() => {
    if (key.current !== runKey) {
      key.current = runKey;
      setN(0);
    }
  }, [runKey]);
  const end = delays.length;
  const wait = delays[n];
  useEffect(() => {
    if (reduced) return setN(end);
    if (!live || n >= end) return;
    const t = window.setTimeout(() => setN((x) => x + 1), wait);
    return () => window.clearTimeout(t);
  }, [n, live, reduced, end, wait, runKey]);
  return Math.min(n, end);
}

/** types a string out, a few characters per frame */
export function Typed({ text, on, live, speed = 2, onDone }: { text: string; on: boolean; live: boolean; speed?: number; onDone?: () => void }) {
  const reduced = useReducedMotion();
  const [len, setLen] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => setLen(0), [text]);
  useEffect(() => {
    if (!on) return;
    if (reduced) return setLen(text.length);
    if (!live || len >= text.length) return;
    const t = window.setTimeout(() => setLen((l) => Math.min(text.length, l + speed)), 24);
    return () => window.clearTimeout(t);
  }, [on, live, len, text, speed, reduced]);
  const finished = on && len >= text.length;
  useEffect(() => {
    if (finished) done.current?.();
  }, [finished]);
  if (!on) return null;
  return (
    <>
      {text.slice(0, len)}
      {!finished && <span className="demo-caret" aria-hidden />}
    </>
  );
}

const In = ({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) => (show ? <div className={cx("demo-in", className)}>{children}</div> : null);
const Dot = ({ s }: { s: "pending" | "in_progress" | "completed" }) => (
  <span className="step-dot" data-s={s}>
    {s === "completed" && <IconCheck size={10} strokeWidth={3} />}
  </span>
);
const Bubble = ({ children }: { children: ReactNode }) => (
  <div className="ml-auto w-fit max-w-[85%] rounded-[18px] rounded-br-[6px] border border-line bg-raised px-4 py-2.5 text-[14px] leading-relaxed">{children}</div>
);

/** the prompt box at the bottom of every mode */
function Prompt({ children, text }: { children?: ReactNode; text: string }) {
  return (
    <div className="rounded-[18px] border border-line-strong bg-panel/80 px-3.5 pb-2.5 pt-3">
      <div className="text-[13.5px] text-faint">{text}</div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {children}
        <span className="ml-auto grid size-8 place-items-center rounded-[10px] bg-fg text-bg" aria-hidden>
          <IconSend size={15} />
        </span>
      </div>
    </div>
  );
}

/* ---------------- the window ---------------- */

export function Showcase() {
  const [mode, setMode] = useState<ModeId>("chat");
  const [run, setRun] = useState(0);
  const [live, setLive] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setLive(e.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const m = MODES.find((x) => x.id === mode)!;
  const pick = useCallback((id: ModeId) => {
    setMode(id);
    setRun((r) => r + 1);
    document.getElementById(`tab-${id}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = (MODES.findIndex((x) => x.id === mode) + d + MODES.length) % MODES.length;
    pick(MODES[i].id);
    document.getElementById(`tab-${MODES[i].id}`)?.focus();
  };

  return (
    <section id="modes" data-demo={mode} className="relative scroll-mt-20 pb-8">
      <div className="demo-field" aria-hidden />
      <div className="site-wrap relative">
        <h2 className="sr-only">See it working</h2>
        <div className="flex justify-center">
          <div className="demo-tabs site-glass" role="tablist" aria-label="Modes" onKeyDown={onKey}>
            {MODES.map((x) => (
              <button
                key={x.id}
                id={`tab-${x.id}`}
                role="tab"
                aria-selected={mode === x.id}
                aria-controls="demo-panel"
                tabIndex={mode === x.id ? 0 : -1}
                onClick={() => pick(x.id)}
                className={cx("demo-tab", mode === x.id && "is-on")}
              >
                <x.icon size={16} className="max-sm:hidden" />
                {x.name}
              </button>
            ))}
          </div>
        </div>
        <p className="mx-auto mt-5 max-w-[64ch] text-center text-[17px] leading-relaxed">{m.line}</p>

        <div ref={ref} id="demo-panel" role="tabpanel" aria-labelledby={`tab-${mode}`} className="demo-window site-glass mt-7">
          <aside className="hidden w-[196px] flex-none flex-col border-r border-line px-3 py-4 lg:flex" aria-hidden>
            <div className="flex items-center gap-2 px-1.5 text-[14px] font-semibold">
              <Logo size={22} /> Spark Studio
            </div>
            <div className="mt-4 grid grid-cols-2 gap-0.5 rounded-lg border border-line p-0.5 text-center text-[12px]">
              <span className={cx("rounded-md py-1", mode !== "buddy" && "bg-raised")}>Studio</span>
              <span className={cx("rounded-md py-1", mode === "buddy" && "bg-raised")}>Buddies</span>
            </div>
            <div className="mt-4 space-y-0.5 text-[13px]">
              {MODES.filter((x) => x.id !== "buddy").map((x) => (
                <div key={x.id} className={cx("flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors", x.id === mode ? "bg-raised text-fg" : "text-faint")}>
                  <x.icon size={14} /> {x.title}
                </div>
              ))}
            </div>
          </aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-12 flex-none items-center gap-2.5 border-b border-line px-4 text-[13.5px] font-medium">
              <m.icon size={15} className="flex-none text-faint" /> <span className="truncate">{m.title}</span>
              <span className="ml-auto flex-none text-[12px] font-normal text-faint">Sample<span className="max-sm:hidden">, no AI running</span></span>
              <button onClick={() => setRun((r) => r + 1)} className="grid size-8 place-items-center rounded-lg text-faint hover:bg-hover hover:text-fg" aria-label="Play this demo again" title="Play again">
                <IconRefresh size={14} />
              </button>
            </div>
            <div key={`${mode}-${run}`} className="demo-view min-h-0 flex-1">
              <m.view live={live} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ---------------- Chat ---------------- */

type Effort = "low" | "medium" | "high";
type ModelId = "sonnet" | "gemini" | "llama" | "local";

const CHAT: Record<ModelId, { label: string; via: string; secs: Record<Effort, number>; cost: Record<Effort, string>; text: string; points: [string, string][] }> = {
  sonnet: {
    label: "Claude Sonnet 5.5",
    via: "Anthropic",
    secs: { low: 1, medium: 4, high: 11 },
    cost: { low: "$0.004", medium: "$0.011", high: "$0.027" },
    text: "Start per seat. Your customers budget yearly, and a seat count is something they can predict.",
    points: [
      ["Per seat", "Easy to budget, but teams share logins"],
      ["Per use", "Fair for small teams, but bills surprise people"],
      ["Hybrid", "Best later: seats, plus a usage allowance"],
    ],
  },
  gemini: {
    label: "Gemini Flash",
    via: "Google AI Studio",
    secs: { low: 1, medium: 3, high: 8 },
    cost: { low: "free tier", medium: "free tier", high: "free tier" },
    text: "Go hybrid from day one. Your heaviest users cost ten times more to serve than your lightest.",
    points: [
      ["Per seat", "Heavy users eat your margin"],
      ["Per use", "Revenue follows cost, growth is slower"],
      ["Hybrid", "A base price covers costs, usage covers the rest"],
    ],
  },
  llama: {
    label: "GPT-OSS 120B",
    via: "Groq",
    secs: { low: 0, medium: 1, high: 2 },
    cost: { low: "$0.0003", medium: "$0.0006", high: "$0.0011" },
    text: "Per seat is the simplest to explain and to sell. Add usage limits once you have real data.",
    points: [
      ["Per seat", "One number on the pricing page"],
      ["Per use", "Needs metering you haven't built"],
      ["Hybrid", "Two things to explain"],
    ],
  },
  local: {
    label: "Qwen on your PC",
    via: "Ollama",
    secs: { low: 2, medium: 6, high: 14 },
    cost: { low: "free", medium: "free", high: "free" },
    text: "Per seat, if customers know how many people will use it. Otherwise charge for what they use.",
    points: [
      ["Per seat", "Good for fixed teams"],
      ["Per use", "Good for uneven demand"],
      ["Hybrid", "Good once you're bigger"],
    ],
  },
};

function ChatView({ live }: ViewProps) {
  const [model, setModel] = useState<ModelId>("sonnet");
  const [effort, setEffort] = useState<Effort>("medium");
  const key = `${model}-${effort}`;
  const [typedKey, setTypedKey] = useState("");
  const step = useSteps([500, 900], live, key);
  const c = CHAT[model];
  const typed = typedKey === key;
  const rows = useSteps([250, 250, 250, 250], live && typed, key);
  return (
    <div className="flex h-full flex-col gap-4 p-4 sm:px-8 sm:py-6">
      <div className="min-h-0 flex-1 space-y-5 overflow-hidden">
        <Bubble>Should we charge per seat or per use?</Bubble>
        <div className="max-w-[620px]">
          {step === 1 && <span className="shimmer text-[13.5px]">Thinking with {c.label}</span>}
          {step >= 2 && (
            <>
              <div className="text-[12.5px] text-faint">{c.secs[effort] ? `Thought for ${c.secs[effort]}s` : "Answered right away"}</div>
              <p className="mt-1.5 text-[15px] leading-relaxed">
                <Typed key={key} text={c.text} on live={live} onDone={() => setTypedKey(key)} />
              </p>
            </>
          )}
          <In show={typed && rows > 0} className="mt-4">
            <div className="overflow-hidden rounded-xl border border-line text-[13.5px]">
              {c.points.slice(0, rows).map(([k, v], i) => (
                <div key={k} className={cx("demo-in grid grid-cols-[92px_1fr] gap-3 px-4 py-2.5", i && "border-t border-line")}>
                  <span className="font-medium">{k}</span>
                  <span className="text-muted">{v}</span>
                </div>
              ))}
            </div>
          </In>
          <In show={typed && rows > 3} className="mt-3 text-[12.5px] text-faint">
            {c.label} through {c.via}, {c.cost[effort]}
          </In>
        </div>
      </div>
      <Prompt text="Try another model or effort level">
        <div className="w-[176px]">
          <Select<ModelId>
            size="sm"
            ariaLabel="Model"
            width={250}
            value={model}
            onChange={setModel}
            options={(Object.keys(CHAT) as ModelId[]).map((id) => ({ value: id, label: CHAT[id].label, hint: CHAT[id].via }))}
          />
        </div>
        <Segmented<Effort>
          size="sm"
          value={effort}
          onChange={setEffort}
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
          ]}
        />
      </Prompt>
    </div>
  );
}

/* ---------------- Code ---------------- */

const DIFF: { t: " " | "-" | "+"; s: string }[] = [
  { t: " ", s: "export function Timer() {" },
  { t: "-", s: "  const length = 25 * 60;" },
  { t: "+", s: "  const [length, setLength] = useState(25 * 60);" },
  { t: " ", s: "  const [left, setLeft] = useState(length);" },
  { t: " ", s: "  return (" },
  { t: "-", s: "    <Clock value={left} />" },
  { t: "+", s: "    <Ring value={left / length}>" },
  { t: "+", s: "      <Clock value={left} />" },
  { t: "+", s: "    </Ring>" },
  { t: "+", s: "    <Presets onPick={setLength} />" },
  { t: " ", s: "  );" },
  { t: " ", s: "}" },
];

function CodeView({ live }: ViewProps) {
  const lines = useSteps([900, ...DIFF.map(() => 170), 700], live);
  const [undone, setUndone] = useState(false);
  const shown = Math.max(0, lines - 1);
  const built = lines >= DIFF.length + 2 && !undone;
  const adds = DIFF.slice(0, shown).filter((d) => d.t === "+").length;
  const dels = DIFF.slice(0, shown).filter((d) => d.t === "-").length;
  return (
    <div className="grid h-full grid-rows-[auto_1fr] sm:grid-cols-[1.25fr_1fr] sm:grid-rows-1">
      <div className="flex min-h-0 min-w-0 flex-col border-b border-line sm:border-b-0 sm:border-r">
        <div className="space-y-3 p-4">
          <Bubble>Add a progress ring and a few preset lengths</Bubble>
          <div className="flex items-center gap-2 text-[13px] text-muted">
            <Dot s={lines >= DIFF.length + 2 ? "completed" : "in_progress"} />
            {lines >= DIFF.length + 2 ? (undone ? "Edit undone" : "Checked in the preview, no errors") : lines ? "Editing Timer.tsx" : "Reading the project"}
          </div>
        </div>
        <div className="mx-4 mb-4 flex min-h-0 flex-1 overflow-hidden rounded-xl border border-line bg-bg">
          <div className="hidden w-[126px] flex-none border-r border-line py-3 text-[12px] text-faint md:block" aria-hidden>
            <div className="flex items-center gap-1.5 px-3 py-1">
              <IconFolder size={12} /> src
            </div>
            {["App.tsx", "Timer.tsx", "Ring.tsx", "styles.css"].map((f) => (
              <div key={f} className={cx("flex items-center gap-1.5 py-1 pl-6 pr-2", f === "Timer.tsx" && "bg-tint/8 text-fg", f === "Ring.tsx" && !built && "opacity-0")}>
                <IconFile size={12} /> {f}
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-line px-3 py-2 font-mono text-[12px]">
              Timer.tsx <span className="text-ok">+{undone ? 0 : adds}</span> <span className="text-bad">-{undone ? 0 : dels}</span>
              <button disabled={lines < DIFF.length + 2} onClick={() => setUndone((u) => !u)} className="ml-auto rounded-md border border-line-strong px-2 py-0.5 font-sans text-[11.5px] hover:bg-hover disabled:opacity-40">
                {undone ? "Redo" : "Undo"}
              </button>
            </div>
            <pre className="min-h-[200px] flex-1 overflow-auto py-2 font-mono text-[12px] leading-[1.65]">
              {DIFF.slice(0, shown)
                .filter((d) => (undone ? d.t !== "+" : true))
                .map((d, i) => (
                  <div key={i} className={cx("px-3", !undone && d.t === "+" && "demo-line bg-ok/12 text-ok-fg", !undone && d.t === "-" && "demo-line bg-bad/12 text-bad-fg line-through decoration-bad/40", (undone || d.t === " ") && "text-muted")}>
                    {undone ? " " : d.t} {d.s}
                  </div>
                ))}
            </pre>
          </div>
        </div>
      </div>
      <div className="flex min-h-[250px] flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-[12px] text-faint">
          <IconGlobe size={13} /> Live preview
        </div>
        <MiniTimer upgraded={built} />
      </div>
    </div>
  );
}

/** a timer that really runs; the "edit" adds the ring and the presets */
function MiniTimer({ upgraded }: { upgraded: boolean }) {
  const [len, setLen] = useState(25);
  const [left, setLeft] = useState(25 * 60);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => window.clearInterval(t);
  }, [on]);
  const R = 62;
  const C = 2 * Math.PI * R;
  return (
    <div className="grid flex-1 place-items-center bg-[#f4f6f5] p-4 text-[#12211c]">
      <div className="flex flex-col items-center">
        <div className="relative grid size-[150px] place-items-center">
          <svg viewBox="0 0 150 150" className={cx("absolute inset-0 -rotate-90 transition-all duration-500", upgraded ? "scale-100 opacity-100" : "scale-90 opacity-0")} aria-hidden>
            <circle cx="75" cy="75" r={R} fill="none" stroke="#12211c" strokeOpacity=".1" strokeWidth="9" />
            <circle cx="75" cy="75" r={R} fill="none" stroke="#0e9f7a" strokeWidth="9" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - left / (len * 60)) + C * 0.0001} />
          </svg>
          <span className="text-[34px] font-semibold tabular-nums tracking-tight">
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
          </span>
        </div>
        <div className="mt-3 flex gap-1.5">
          <button onClick={() => setOn((o) => !o)} className="flex h-9 items-center gap-1.5 rounded-full bg-[#12211c] px-4 text-[13px] font-medium text-white">
            {on ? <IconPause size={13} /> : <IconPlay size={13} />} {on ? "Pause" : "Start"}
          </button>
        </div>
        <div className={cx("mt-3 flex gap-1.5 transition-opacity duration-500", upgraded ? "opacity-100" : "pointer-events-none opacity-0")} aria-hidden={!upgraded}>
          {[5, 15, 25].map((m) => (
            <button
              key={m}
              tabIndex={upgraded ? 0 : -1}
              onClick={() => {
                setLen(m);
                setLeft(m * 60);
              }}
              className={cx("h-8 rounded-full border px-3 text-[12.5px]", len === m ? "border-[#0e9f7a] bg-[#0e9f7a]/12" : "border-black/15")}
            >
              {m} min
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Cowork: it plans, you agree, it does it ---------------- */

type SortBy = "kind" | "month";
const SORTS: Record<SortBy, { label: string; desc: string; folders: string[] }> = {
  kind: { label: "By what they are", desc: "Invoices, contracts and photos", folders: ["Invoices", "Contracts", "Photos"] },
  month: { label: "By month", desc: "April, May and June", folders: ["April", "May", "June"] },
};
const FILES: { name: string; kind: string; month: string }[] = [
  { name: "invoice_0417.pdf", kind: "Invoices", month: "April" },
  { name: "IMG_2231.jpg", kind: "Photos", month: "May" },
  { name: "Scan 3 (final).pdf", kind: "Contracts", month: "April" },
  { name: "acme-bill-may.pdf", kind: "Invoices", month: "May" },
  { name: "lease_signed.pdf", kind: "Contracts", month: "June" },
  { name: "IMG_2240.jpg", kind: "Photos", month: "June" },
  { name: "receipt-hotel.pdf", kind: "Invoices", month: "May" },
];

function CoworkView({ live }: ViewProps) {
  const [by, setBy] = useState<SortBy | null>(null);
  const [started, setStarted] = useState(false);
  const intro = useSteps([600, 700], live);
  const n = useSteps([700, ...FILES.map(() => 420), 700, 1100, 500], live && started);
  const moved = started ? Math.min(FILES.length, Math.max(0, n - 1)) : 0;
  const reading = n === FILES.length + 2;
  const done = n >= FILES.length + 3;
  const pct = done ? 100 : Math.round((Math.min(n, FILES.length + 2) / (FILES.length + 3)) * 100);
  const folders = by ? SORTS[by].folders : [];
  const steps: [string, "pending" | "in_progress" | "completed"][] = !by
    ? []
    : [
        ["Make the three folders", !started ? "pending" : n >= 1 ? "completed" : "in_progress"],
        ["Move the 7 files", !started || n < 1 ? "pending" : moved === FILES.length ? "completed" : "in_progress"],
        ["Read the invoices", moved < FILES.length ? "pending" : done ? "completed" : "in_progress"],
        ["Write a spending summary", done ? "completed" : started && reading ? "in_progress" : "pending"],
      ];
  return (
    <div className="grid h-full content-start gap-5 overflow-y-auto p-4 grid-cols-[minmax(0,1fr)] sm:grid-cols-[264px_minmax(0,1fr)] sm:px-7 sm:py-6">
      <div className="space-y-4">
        <Bubble>Sort my Downloads and total up what I've spent</Bubble>
        {!by ? (
          <In show={intro >= 2}>
            <div className="rounded-[18px] border border-line-strong bg-panel/70 p-3.5">
              <div className="text-[14px] font-medium">How should I sort them?</div>
              <div className="mt-2.5 space-y-1.5">
                {(Object.keys(SORTS) as SortBy[]).map((k) => (
                  <button key={k} onClick={() => setBy(k)} className="block w-full rounded-xl border border-line px-3 py-2 text-left transition-colors hover:border-line-strong hover:bg-tint/5">
                    <span className="block text-[13.5px] font-medium">{SORTS[k].label}</span>
                    <span className="block text-[12.5px] text-faint">{SORTS[k].desc}</span>
                  </button>
                ))}
              </div>
            </div>
          </In>
        ) : (
          <>
            <div className="demo-in">
              <Bubble>{SORTS[by].label}</Bubble>
            </div>
            <div className="demo-in rounded-[18px] border border-line-strong bg-panel/70 p-3.5">
              <div className="text-[14px] font-medium">Plan</div>
              <ol className="mt-2.5 space-y-2">
                {steps.map(([t, s]) => (
                  <li key={t} className={cx("flex items-center gap-2.5 text-[13.5px]", started && s === "pending" && "text-faint")}>
                    <Dot s={s} /> {t}
                  </li>
                ))}
              </ol>
              {!started ? (
                <div className="mt-3.5 flex items-center gap-3">
                  <button onClick={() => setStarted(true)} className="flex h-8 items-center gap-1.5 rounded-lg bg-fg px-3.5 text-[13px] font-medium text-bg">
                    <IconPlay size={10} /> Start
                  </button>
                  <span className="text-[12.5px] text-faint">Nothing moves until you say so</span>
                </div>
              ) : (
                <div className="mt-3.5">
                  <div className="h-1.5 overflow-hidden rounded-full bg-tint/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress">
                    <div className="h-full rounded-full bg-[var(--demo)] transition-[width] duration-500" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-1.5 text-[12.5px] tabular-nums text-faint">{done ? "Finished" : `${moved} of ${FILES.length} files sorted`}</div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <div className="space-y-4">
        <div className={cx("grid grid-cols-2 gap-3", by && "md:grid-cols-4")}>
          <FolderBox name="Downloads" files={FILES.slice(moved).map((f) => f.name)} muted />
          {by && folders.map((d) => <FolderBox key={d} name={d} planned={!started} files={FILES.slice(0, moved).filter((f) => f[by] === d).map((f) => f.name)} />)}
        </div>
        <In show={started && done}>
          <div className="rounded-[18px] border border-line-strong bg-panel/70 p-4">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <IconFile size={14} className="text-faint" /> Spending summary.md
            </div>
            <div className="mt-3 max-w-[420px] space-y-1.5 text-[13.5px]">
              {(
                [
                  ["Acme, May", "$1,240.00"],
                  ["Invoice 0417", "$310.50"],
                  ["Hotel", "$186.00"],
                ] as const
              ).map(([a, b]) => (
                <div key={a} className="flex justify-between text-muted">
                  <span>{a}</span>
                  <span className="tabular-nums">{b}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-line pt-1.5 font-medium">
                <span>Total</span>
                <span className="tabular-nums">$1,736.50</span>
              </div>
            </div>
          </div>
        </In>
        <In show={started && moved === FILES.length && !done}>
          <span className="shimmer text-[13.5px]">Reading 3 invoices</span>
        </In>
      </div>
    </div>
  );
}

function FolderBox({ name, files, muted, planned }: { name: string; files: string[]; muted?: boolean; planned?: boolean }) {
  return (
    <div className={cx("min-h-[148px] rounded-xl border p-2.5 transition-opacity", muted || planned ? "border-dashed border-line-strong" : "border-line", planned && "demo-in opacity-60")}>
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
        <IconFolder size={13} className="text-faint" /> {name}
        {files.length > 0 && <span className="ml-auto font-normal tabular-nums text-faint">{files.length}</span>}
      </div>
      <div className="mt-2 space-y-1">
        {files.map((f) => (
          <div key={f} className="demo-drop truncate rounded-md bg-tint/7 px-2 py-1 text-[11.5px] text-muted" title={f}>
            {f}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- SparkBuddy and Agent Teams ---------------- */

function BuddyView({ live }: ViewProps) {
  const [tab, setTab] = useState<"one" | "team">("one");
  return (
    <div className="flex h-full flex-col">
      <div className="flex-none px-4 pt-4 sm:px-6">
        <Segmented
          size="sm"
          value={tab}
          onChange={setTab}
          options={[
            { value: "one", label: "SparkBuddies" },
            { value: "team", label: "Agent Team" },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1">{tab === "one" ? <SoloView live={live} /> : <TeamView live={live} />}</div>
    </div>
  );
}

type Flow = "sequence" | "parallel";
type AgentState = "pending" | "in_progress" | "completed";
interface Moment {
  wait: number;
  /** for each agent: how it stands and what it's doing */
  at: [AgentState, string][];
}
const P: [AgentState, string] = ["pending", "Waiting"];
const TEAMS: Record<Flow, { name: string; task: string; agents: string[]; play: Moment[]; result: [string, string] }> = {
  sequence: {
    name: "Build crew",
    task: "Build a sign-up form for the newsletter",
    agents: ["Architect", "Builder", "QA Reviewer"],
    play: [
      { wait: 900, at: [["in_progress", "Reading the project"], P, P] },
      { wait: 1300, at: [["in_progress", "Writing docs/design.md"], P, P] },
      { wait: 1400, at: [["completed", "One form, one table, one email"], ["in_progress", "Writing SignUp.jsx"], P] },
      { wait: 1400, at: [["completed", "One form, one table, one email"], ["in_progress", "Running the preview"], P] },
      { wait: 1500, at: [["completed", "One form, one table, one email"], ["completed", "The form works"], ["in_progress", "Trying to break it"]] },
      { wait: 1900, at: [["completed", "One form, one table, one email"], ["in_progress", "Fixing: an empty email was accepted"], ["pending", "Sent it back once"]] },
      { wait: 1400, at: [["completed", "One form, one table, one email"], ["completed", "Checks the email now"], ["in_progress", "Trying again"]] },
      { wait: 0, at: [["completed", "One form, one table, one email"], ["completed", "Checks the email now"], ["completed", "Approved"]] },
    ],
    result: ["The sign-up form is ready", "It refuses addresses that can't be right, thanks people by name, and passed every check."],
  },
  parallel: {
    name: "Research desk",
    task: "Should a team of 12 try a four-day week?",
    agents: ["Facts", "Other side", "Practice"],
    play: [
      { wait: 1200, at: [["in_progress", "Searching the web"], ["in_progress", "Searching the web"], ["in_progress", "Searching the web"]] },
      { wait: 1300, at: [["in_progress", "Reading a trial's report"], ["in_progress", "Looking for teams that went back"], ["in_progress", "Reading what managers wrote"]] },
      { wait: 1300, at: [["completed", "4 sources"], ["in_progress", "Comparing support teams"], ["in_progress", "Adding up the costs"]] },
      { wait: 1200, at: [["completed", "4 sources"], ["completed", "3 sources"], ["in_progress", "Adding up the costs"]] },
      { wait: 0, at: [["completed", "4 sources"], ["completed", "3 sources"], ["completed", "5 sources"]] },
    ],
    result: ["Try it for three months", "Start with the teams that don't answer phones. The report weighs both sides and links its 12 sources."],
  },
};

function TeamView({ live }: ViewProps) {
  const [flow, setFlow] = useState<Flow>("sequence");
  const t = TEAMS[flow];
  const n = useSteps(
    t.play.slice(0, -1).map((m) => m.wait),
    live,
    flow
  );
  const now = t.play[Math.min(n, t.play.length - 1)];
  const done = n >= t.play.length - 1;
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4 sm:px-6 sm:py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2.5 text-[14.5px] font-medium">
          <Logo variant="buddy" size={26} /> {t.name}
        </span>
        <Segmented<Flow>
          size="sm"
          value={flow}
          onChange={setFlow}
          options={[
            { value: "sequence", label: "One after another" },
            { value: "parallel", label: "At the same time" },
          ]}
        />
      </div>
      <Bubble>{t.task}</Bubble>
      <div className="overflow-hidden rounded-[18px] border border-line-strong bg-panel/70">
        <div className="flex justify-between px-4 py-2.5 text-[13px]">
          <span className="font-medium">{t.name}</span>
          <span className="tabular-nums text-faint">{done ? `${t.agents.length} agents` : `${now.at.filter(([s]) => s === "completed").length} of ${t.agents.length} done`}</span>
        </div>
        <ul>
          {t.agents.map((a, i) => {
            const [s, what] = now.at[i];
            return (
              <li key={a} className="flex items-center gap-3 border-t border-line px-4 py-3 text-[13.5px]">
                <Dot s={s} />
                <span className="w-[104px] flex-none font-medium">{a}</span>
                <span className={cx("min-w-0 flex-1 truncate", s === "in_progress" ? "shimmer" : "text-faint")}>{what}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <In show={done}>
        <div className="text-[14.5px] leading-relaxed">
          <b className="font-semibold">{t.result[0]}.</b> {t.result[1]}
        </div>
      </In>
    </div>
  );
}

type Sched = "15m" | "1h" | "6h" | "24h";
const SCHED: Record<Sched, { label: string; next: string }> = {
  "15m": { label: "Every 15 min", next: "in 11 minutes" },
  "1h": { label: "Hourly", next: "in 42 minutes" },
  "6h": { label: "Every 6 hours", next: "at 18:00" },
  "24h": { label: "Daily", next: "tomorrow at 08:00" },
};

const BUDDIES = [
  { id: "inbox", name: "Inbox triage", status: "Waiting for you", skills: ["reply-in-my-voice", "meeting-notes"], scopes: { Gmail: true, Web: true, GitHub: false, Terminal: false }, log: ["Read 14 new emails", "Wrote 3 drafts", "Wants to send a reply to Maria"] },
  { id: "watch", name: "Repo watcher", status: "Next run soon", skills: ["code-review", "release-notes"], scopes: { Gmail: false, Web: false, GitHub: true, Terminal: true }, log: ["Checked 2 pull requests", "Ran the tests, all passed", "Nothing needs you"] },
] as const;
type Buddy = (typeof BUDDIES)[number];

function SoloView({ live }: ViewProps) {
  const [id, setId] = useState<Buddy["id"]>("inbox");
  const b = BUDDIES.find((x) => x.id === id)!;
  const [sched, setSched] = useState<Record<string, Sched>>({ inbox: "1h", watch: "6h" });
  const [scopes, setScopes] = useState<Record<string, boolean>>({});
  const on = (k: string) => scopes[`${id}.${k}`] ?? (b.scopes as Record<string, boolean>)[k];
  const n = useSteps([500, 700, 700, 900], live, id);
  const [choice, setChoice] = useState<"allow" | "deny" | null>(null);
  return (
    <div className="grid h-full content-start gap-5 overflow-y-auto p-4 sm:px-6 sm:py-5 grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_248px]">
      <div className="space-y-4">
        <div className="flex gap-2">
          {BUDDIES.map((x) => (
            <button
              key={x.id}
              onClick={() => setId(x.id)}
              aria-pressed={id === x.id}
              className={cx("flex min-w-0 flex-1 items-center gap-2.5 rounded-[16px] border px-3 py-3 text-left transition-colors", id === x.id ? "border-fg/50 bg-tint/7" : "border-line hover:bg-tint/4")}
            >
              <Logo variant="buddy" size={26} />
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">{x.name}</span>
                <span className="block truncate text-[12.5px] text-faint">{x.id === "inbox" && choice ? `Next run ${SCHED[sched.inbox].next}` : x.status}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="mb-1.5 text-[13px] font-medium">Schedule</div>
            <Select<Sched> ariaLabel="Schedule" value={sched[id]} onChange={(v) => setSched({ ...sched, [id]: v })} options={(Object.keys(SCHED) as Sched[]).map((k) => ({ value: k, label: SCHED[k].label }))} />
            <div className="mt-1.5 text-[12.5px] text-faint">Next run {SCHED[sched[id]].next}</div>
            <div className="mb-1.5 mt-4 text-[13px] font-medium">Skills</div>
            <div className="flex flex-wrap gap-1.5">
              {b.skills.map((s) => (
                <span key={s} className="rounded-full border border-line px-2.5 py-0.5 font-mono text-[11.5px] text-muted">
                  /{s}
                </span>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1 text-[13px] font-medium">May use</div>
            <div className="divide-y divide-line">
              {Object.keys(b.scopes).map((k) => (
                <label key={k} className="flex items-center justify-between py-1.5 text-[13.5px]">
                  <span className={on(k) ? "" : "text-faint"}>{k}</span>
                  <Toggle checked={on(k)} onChange={(v) => setScopes({ ...scopes, [`${id}.${k}`]: v })} label={k} />
                </label>
              ))}
            </div>
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[13px] font-medium">Latest run</div>
          <ol className="min-h-[92px] space-y-2">
            {b.log.slice(0, n).map((l, i) => {
              const ask = id === "inbox" && i === 2 && !choice;
              const text = id === "inbox" && i === 2 && choice ? (choice === "allow" ? "Sent the reply to Maria" : "Kept the reply to Maria as a draft") : l;
              return (
                <li key={l} className="demo-in flex items-center gap-2.5 text-[13.5px] text-muted">
                  {ask ? <span className="size-4 rounded-full border-[5px] border-warn" /> : <Dot s="completed" />} {text}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <Phone key={id} ask={id === "inbox"} ready={n >= 3} live={live} choice={choice} setChoice={setChoice} />
    </div>
  );
}

function Phone({ ask, ready, live, choice, setChoice }: { ask: boolean; ready: boolean; live: boolean; choice: "allow" | "deny" | null; setChoice: (c: "allow" | "deny") => void }) {
  const after = useSteps([900], live && !!choice, choice ?? "");
  return (
    <div className="mx-auto w-[248px] rounded-[30px] border border-line-strong bg-[#0e1621] p-2 text-white">
      <div className="px-3 pb-2 pt-1.5 text-[12.5px] font-medium">
        Spark bot <span className="font-normal text-white/50">Telegram</span>
      </div>
      <div className="flex min-h-[258px] flex-col justify-end gap-2 rounded-[22px] bg-[#17212b] p-2.5 text-[12.5px] leading-snug">
        {!ready ? (
          <span className="pb-1 text-center text-white/35">No new messages</span>
        ) : ask ? (
          <>
            <div className="demo-in w-[94%] rounded-2xl rounded-bl-md bg-[#22303d] px-3 py-2">
              <b className="font-medium">Inbox triage</b> wants to send an email
              <div className="mt-1 text-white/65">To Maria: “Thursday at 10 works. See you then!”</div>
            </div>
            {choice ? (
              <div className="demo-in text-[11.5px] text-white/60">{choice === "allow" ? "✓ Allowed once" : "Denied"}</div>
            ) : (
              <div className="grid w-[94%] grid-cols-2 gap-1.5">
                <button onClick={() => setChoice("allow")} className="rounded-lg bg-[#2b5278] py-2 font-medium hover:bg-[#346391]">
                  Allow once
                </button>
                <button onClick={() => setChoice("deny")} className="rounded-lg bg-[#22303d] py-2 font-medium hover:bg-[#2b3b4a]">
                  Deny
                </button>
              </div>
            )}
            {choice && after >= 1 && (
              <div className="demo-in w-fit rounded-2xl rounded-bl-md bg-[#22303d] px-3 py-2">{choice === "allow" ? "Sent. Your inbox is clear." : "OK, I kept it as a draft."}</div>
            )}
          </>
        ) : (
          <>
            <div className="demo-in ml-auto rounded-2xl rounded-br-md bg-[#2b5278] px-3 py-2">/run repo watcher</div>
            <div className="demo-in w-[94%] rounded-2xl rounded-bl-md bg-[#22303d] px-3 py-2">
              <b className="font-medium">Repo watcher</b> finished. Two pull requests look good, and all tests passed.
            </div>
          </>
        )}
      </div>
    </div>
  );
}
