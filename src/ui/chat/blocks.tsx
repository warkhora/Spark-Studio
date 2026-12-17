import { useState } from "react";
import type { Block, PlanStep, QuestionAnswer, QuestionOption, Source } from "@/core/types";
import { useStore } from "@/state/store";
import { IconAlert, IconBrain, IconCheck, IconChevron, IconChevronDown, IconEye, IconFile, IconGlobe, IconSearch, IconWrench, IconX } from "../icons";
import { Button, cx } from "../primitives";
import { useThemeMode } from "../themes";

/* ---------------- universal plan checklist ---------------- */

export function StepDot({ status }: { status: PlanStep["status"] }) {
  return (
    <span className="step-dot" data-s={status} aria-label={status}>
      {status === "completed" && <IconCheck size={10} strokeWidth={3} className="" />}
      {status === "failed" && <IconX size={10} strokeWidth={3} className="text-white" />}
    </span>
  );
}

export function PlanChecklist({ steps, title, live = true }: { steps: PlanStep[]; title?: string; live?: boolean }) {
  const done = steps.filter((s) => s.status === "completed").length;
  const failed = steps.filter((s) => s.status === "failed").length;
  // a plan emitted during a live reply flows in step by step; history renders instantly
  const [animate] = useState(live);
  // "after 2" only makes sense when you can see which one is 2
  const numbered = steps.some((s) => s.after?.length);
  return (
    <div className="my-3 border-l border-line pl-4">
      <div className="flex items-center gap-2 text-[12px] text-faint mb-2">
        <span className="font-medium text-muted">{title ?? "Plan"}</span>
        <span>
          {done}/{steps.length}
          {failed ? ` · ${failed} failed` : ""}
        </span>
      </div>
      <ol className="space-y-1.5">
        {steps.map((s, i) => (
          <li
            key={`${i}-${s.title}`}
            className={cx("flex items-start gap-2.5", animate && "step-in")}
            style={animate ? { animationDelay: `${Math.min(i, 6) * 75}ms` } : undefined}
          >
            <span className="mt-[3px]">
              {/* a finished turn never spins: stale in-progress steps show as not done */}
              <StepDot status={!live && s.status === "in_progress" ? "pending" : s.status} />
            </span>
            {numbered && <span className="w-3.5 flex-none text-right text-[12px] leading-[20px] tabular-nums text-dim">{i + 1}</span>}
            <span
              className={cx(
                "text-[13.5px] transition-colors duration-300",
                s.status === "completed" && "text-faint",
                s.status === "in_progress" && (live ? "text-fg font-medium" : "text-muted"),
                s.status === "pending" && "text-muted",
                s.status === "failed" && "text-bad"
              )}
            >
              {s.title}
              {!!s.after?.length && s.status === "pending" && <span className="ml-2 whitespace-nowrap text-[11.5px] text-dim">after {s.after.join(", ")}</span>}
              {s.detail && s.status !== "completed" && <span className="block text-[12px] font-normal leading-snug text-faint">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---------------- file creation indicator ---------------- */

function WaveDots() {
  return (
    <span className="wave-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export function FileRow({ block }: { block: Extract<Block, { type: "file" }> }) {
  const setOpenFile = useStore((s) => s.setOpenFile);
  const verb = { create: ["Writing", "Created"], update: ["Editing", "Updated"], delete: ["Deleting", "Deleted"] }[block.op];
  if (block.status === "writing") {
    return (
      <div className="flex items-center gap-2.5 py-1 text-[13px]">
        <IconFile size={14} className="text-faint" />
        <span className="shimmer font-medium">
          {verb[0]} {block.path}
        </span>
        <WaveDots />
      </div>
    );
  }
  if (block.status === "failed") {
    return (
      <div className="snap-in flex items-start gap-2.5 py-1 text-[13px]">
        <span className="mt-[3px]">
          <StepDot status="failed" />
        </span>
        <div>
          <span className="text-bad">Failed: {block.path}</span>
          {block.error && <div className="text-[12px] text-faint">{block.error}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="snap-in py-1">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13px]">
        <StepDot status="completed" />
        <span className="text-muted">
          {verb[1]}{" "}
          {block.op === "delete" ? (
            <span className="font-mono text-[12.5px] text-fg">{block.path}</span>
          ) : (
            <button className="font-mono text-[12.5px] text-fg hover:underline underline-offset-4" onClick={() => setOpenFile(block.path)}>
              {block.path}
            </button>
          )}
        </span>
        {block.diff && <DiffToggle diff={block.diff} />}
      </div>
    </div>
  );
}

/* ---------------- collapsible red/green diff ---------------- */

function DiffToggle({ diff }: { diff: string }) {
  const [open, setOpen] = useState(false);
  const lines = diff.split("\n");
  const added = lines.filter((l) => l.startsWith("+ ")).length;
  const removed = lines.filter((l) => l.startsWith("- ")).length;
  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="ml-0.5 inline-flex items-center gap-1.5 rounded-md border border-line px-1.5 py-px font-mono text-[11px] tabular-nums hover:border-line-strong"
        title={open ? "Hide diff" : "Show diff"}
      >
        <span className="diff-add-fg">+{added}</span>
        <span className="diff-del-fg">−{removed}</span>
        <IconChevronDown size={11} className={cx("text-dim transition-transform", open && "rotate-180")} />
      </button>
      {open && <DiffView lines={lines} />}
    </>
  );
}

export function DiffView({ lines }: { lines: string[] }) {
  return (
    <div className="diff-view fade-in basis-full" role="region" aria-label="Diff">
      {lines.map((l, i) => {
        const kind = l.startsWith("@@") ? "hunk" : l.startsWith("+ ") ? "add" : l.startsWith("- ") ? "del" : l.startsWith("…") ? "hunk" : "ctx";
        return (
          <div key={i} className="diff-line" data-k={kind}>
            <span className="diff-sign" aria-hidden="true">{kind === "add" ? "+" : kind === "del" ? "−" : " "}</span>
            <span className="diff-code">{kind === "hunk" ? l : l.slice(2) || " "}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- tool row ---------------- */

/* ---------------- web search / page read ---------------- */

const favicon = (url: string) => {
  try {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(new URL(url).hostname)}&sz=32`;
  } catch {
    return "";
  }
};

function WebToolRow({ block }: { block: Extract<Block, { type: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const running = block.status === "running";
  const failed = block.status === "failed";
  const isSearch = block.name === "web_search";
  const sources = block.sources ?? [];
  const target = block.query ?? "";
  const shortUrl = target.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60);
  const label = isSearch
    ? running
      ? <>Searching “{target}”…</>
      : failed
        ? <>Search failed: “{target}”</>
        : <>Searched “{target}”</>
    : running
      ? <>Reading {shortUrl}…</>
      : failed
        ? <>Couldn't read {shortUrl}</>
        : <>Read {sources[0]?.title && sources[0].title !== target ? sources[0].title : shortUrl}</>;

  return (
    <div className="py-0.5">
      <button
        className="group flex max-w-full items-center gap-2.5 text-[13px] text-muted hover:text-fg disabled:cursor-default"
        onClick={() => setOpen((o) => !o)}
        disabled={running || (!sources.length && !failed)}
        aria-expanded={open}
      >
        {running ? (
          <IconSearch size={14} className="pulse-dot flex-none text-fg" />
        ) : failed ? (
          <StepDot status="failed" />
        ) : (
          <IconGlobe size={14} className="flex-none text-faint" />
        )}
        <span className={cx("truncate", running && "shimmer")}>{label}</span>
        {!running && isSearch && !failed && (
          <span className="flex-none rounded-full border border-line px-1.5 text-[10.5px] tabular-nums text-faint">{sources.length}</span>
        )}
        {!running && (sources.length > 0 || failed) && <IconChevronDown size={12} className={cx("flex-none text-dim transition-transform", open && "rotate-180")} />}
      </button>
      {open && failed && block.output && <div className="ml-6 mt-1.5 text-[12px] text-faint">{block.output}</div>}
      {open && sources.length > 0 && (
        <ul className="fade-in ml-6 mt-2 space-y-1 border-l border-line pl-3">
          {sources.map((s) => {
            let domain = s.url;
            try {
              domain = new URL(s.url).hostname.replace(/^www\./, "");
            } catch {
              /* keep raw */
            }
            return (
              <li key={s.url}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group/link flex items-start gap-2 rounded-lg px-2 py-1.5 hover:bg-hover"
                  title={s.snippet || s.url}
                >
                  <img src={favicon(s.url)} alt="" loading="lazy" className="mt-0.5 size-3.5 flex-none rounded-sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] text-fg group-hover/link:underline underline-offset-2">{s.title || domain}</span>
                    {s.snippet && <span className="block truncate text-[11.5px] text-faint">{s.snippet}</span>}
                  </span>
                  <span className="flex-none rounded-full border border-line px-1.5 py-px text-[10.5px] text-faint">{domain}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ToolRow({ block }: { block: Extract<Block, { type: "tool" }> }) {
  if (block.name === "web_search" || block.name === "fetch_webpage") return <WebToolRow block={block} />;
  return <GenericToolRow block={block} />;
}

function GenericToolRow({ block }: { block: Extract<Block, { type: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const running = block.status === "running";
  const Icon = block.name.startsWith("browser_") ? IconGlobe : IconWrench;
  return (
    <div className="py-0.5">
      <button
        className="group flex items-center gap-2.5 text-[13px] text-muted hover:text-fg max-w-full"
        onClick={() => setOpen((o) => !o)}
        disabled={!block.output}
      >
        {running ? (
          <StepDot status="in_progress" />
        ) : block.status === "failed" ? (
          <StepDot status="failed" />
        ) : (
          <Icon size={14} className="text-faint" />
        )}
        <span className={cx("truncate", block.name === "run_command" && "font-mono text-[12.5px]", running && "shimmer")}>{block.summary}</span>
        {block.output && <IconChevron size={12} className={cx("text-dim transition-transform", open && "rotate-90")} />}
      </button>
      {block.image && (
        <button
          onClick={() => setZoom((z) => !z)}
          className={cx("mt-1.5 ml-6 block overflow-hidden rounded-lg border border-line bg-bg transition-[max-width] duration-300", zoom ? "max-w-full" : "max-w-[260px]")}
          title={zoom ? "Shrink" : "Enlarge"}
          aria-label="Screenshot"
        >
          <img src={block.image} alt="Screenshot of the page" className="block h-auto w-full" />
        </button>
      )}
      {open && block.output && (
        <pre className="mt-1.5 ml-6 max-h-72 overflow-auto rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[11.5px] leading-relaxed text-muted whitespace-pre-wrap">
          {block.output}
        </pre>
      )}
    </div>
  );
}

/* ---------------- reasoning ---------------- */

export function ReasoningRow({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="py-0.5">
      <button className="flex items-center gap-2 text-[12.5px] text-faint hover:text-muted" onClick={() => setOpen((o) => !o)}>
        <IconBrain size={14} />
        <span className={cx(live && "shimmer")}>{live ? "Reasoning" : "Reasoned"}</span>
        <IconChevron size={11} className={cx("transition-transform", open && "rotate-90")} />
      </button>
      {open && <div className="mt-1.5 ml-6 border-l border-line pl-3 text-[12.5px] text-faint whitespace-pre-wrap">{text}</div>}
    </div>
  );
}

/* ---------------- approvals & permissions ---------------- */

/** true on dark themes (built-in or custom themes classified dark by luminance) */
export function useDarkBackground(): boolean {
  return useThemeMode() === "dark";
}

/** exact contrast spec: primary = solid inverse; secondary = transparent with a thin outline */
function decisionStyles(dark: boolean) {
  return {
    primary: dark
      ? { background: "#ffffff", color: "#000000", border: "1px solid #ffffff", fontWeight: 700 }
      : { background: "#111827", color: "#ffffff", border: "1px solid #111827", fontWeight: 700 },
    secondary: dark
      ? { background: "transparent", color: "#ffffff", border: "1px solid rgba(255, 255, 255, 0.75)", fontWeight: 500 }
      : { background: "transparent", color: "#111827", border: "1px solid rgba(17, 24, 39, 0.75)", fontWeight: 500 },
  } as const;
}

const decisionBtn = "h-8 rounded-lg px-3.5 text-[12.5px] transition-opacity hover:opacity-85 focus-visible:outline-2";

function DetailPre({ text }: { text: string }) {
  return (
    <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-bg border border-line px-3 py-2 font-mono text-[11.5px] text-muted whitespace-pre-wrap">
      {text}
    </pre>
  );
}

export function ApprovalCard({ block }: { block: Extract<Block, { type: "approval" }> }) {
  const decide = useStore((s) => s.decideApproval);
  const dark = useDarkBackground();
  const st = decisionStyles(dark);
  const [first, ...rest] = block.detail.split("\n");
  return (
    <div className="my-2 rounded-xl border border-line-strong bg-panel px-4 py-3">
      <div className="flex items-center gap-2 text-[13px]">
        <IconAlert size={14} className="text-warn" />
        <span className="font-medium">{block.action}</span>
        <span className="font-mono text-[12px] text-muted truncate">{first}</span>
      </div>
      {rest.length > 0 && <DetailPre text={rest.join("\n")} />}
      {block.decision ? (
        <div className={cx("mt-2 text-[12px]", block.decision === "approved" ? "text-ok" : "text-bad")}>
          {block.decision === "approved" ? "Approved" : "Denied"}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={decisionBtn} style={st.primary} onClick={() => decide(block.id, true)}>
            Approve
          </button>
          <button className={decisionBtn} style={st.secondary} onClick={() => decide(block.id, false)}>
            Deny
          </button>
        </div>
      )}
    </div>
  );
}

const CAP_TITLE: Record<Extract<Block, { type: "permission" }>["capability"], string> = {
  delete: "Delete local files or folders",
  overwrite: "Overwrite existing local files",
  run_code: "Run sandboxed code",
  web: "Fetch external URLs",
  clipboard: "Clipboard / downloads",
  github_write: "Write to GitHub (branches, commits, pull requests)",
  database_write: "Write to your Supabase database",
  mcp: "Use a connected MCP server tool",
  local_system: "Act on your computer through the Local Bridge",
  email_send: "Send an email from your Gmail account",
  drive_write: "Create a file in your Google Drive",
  workspace_write: "Write to Notion or Linear, or post to Discord",
  browser: "Use a website in the AI browser",
  send_messages: "Send an email or message from an app on this computer",
  system_settings: "Change a system setting on this computer",
  payments: "Make a payment or purchase",
};

export function PermissionCard({ block }: { block: Extract<Block, { type: "permission" }> }) {
  const decide = useStore((s) => s.decidePermission);
  const dark = useDarkBackground();
  const st = decisionStyles(dark);
  const [first, ...rest] = block.target.split("\n");
  const perCall = block.capability === "local_system" || block.capability === "database_write" || block.capability === "email_send";
  const label = { once: perCall ? "Allowed once" : "Allowed for this prompt", forever: "Always allowed (Settings updated)", deny: "Denied" } as const;
  return (
    <div className="my-2 rounded-xl border border-line-strong bg-panel px-4 py-3" role="group" aria-label="Permission request">
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-faint">
        <IconAlert size={12} className="text-warn" />
        Permission required · {CAP_TITLE[block.capability]}
      </div>
      <div className="mt-1.5 text-[13.5px] font-medium">{block.action}</div>
      {first && <div className="mt-0.5 break-all font-mono text-[12px] text-muted">{first}</div>}
      {rest.length > 0 && <DetailPre text={rest.join("\n")} />}
      {block.decision ? (
        <div className={cx("mt-2.5 text-[12px]", block.decision === "deny" ? "text-bad" : "text-ok")}>{label[block.decision]}</div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className={decisionBtn} style={st.primary} onClick={() => decide(block.id, "once")}>
            {perCall ? "Allow once" : "Accept (only for this prompt)"}
          </button>
          {block.capability !== "local_system" && block.capability !== "email_send" && (
            <button className={decisionBtn} style={st.secondary} onClick={() => decide(block.id, "forever")}>
              Accept (forever)
            </button>
          )}
          <button className={decisionBtn} style={st.secondary} onClick={() => decide(block.id, "deny")}>
            Deny
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- structured clarifying questions ---------------- */

export function AskCard({ block, messageId }: { block: Extract<Block, { type: "ask" }>; messageId: string }) {
  const answer = useStore((s) => s.answerAsk);
  const running = useStore((s) => !!s.running);
  const [picks, setPicks] = useState<string[]>(() => block.questions.map(() => ""));
  const [custom, setCustom] = useState<string[]>(() => block.questions.map(() => ""));
  const answered = !!block.answers;
  const final = picks.map((p, i) => custom[i].trim() || p);
  const ready = final.every(Boolean);

  return (
    <div className="my-3 rounded-xl border border-line-strong bg-raised">
      {block.questions.map((q, i) => (
        <div key={i} className={cx("px-4 py-3.5", i > 0 && "border-t border-line")}>
          <div className="text-[13.5px] font-medium mb-2.5">{q.question}</div>
          {answered ? (
            <div className="text-[13px] text-muted">
              <IconCheck size={12} className="inline mr-1.5 text-ok" />
              {block.answers![i] ?? block.answers![0]}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {q.options.map((o) => (
                <button
                  key={o}
                  onClick={() => setPicks((p) => p.map((v, j) => (j === i ? o : v)))}
                  className={cx(
                    "h-7.5 px-3 rounded-lg border text-[12.5px] transition-colors",
                    picks[i] === o && !custom[i] ? "border-tint/50 bg-tint/8 text-fg" : "border-line-strong text-muted hover:text-fg hover:bg-hover"
                  )}
                >
                  {o}
                </button>
              ))}
              <input
                value={custom[i]}
                onChange={(e) => setCustom((c) => c.map((v, j) => (j === i ? e.target.value : v)))}
                placeholder="Other…"
                className="h-7.5 w-36 rounded-lg border border-line-strong bg-bg px-2.5 text-[12.5px] outline-none focus:border-tint/30"
              />
            </div>
          )}
        </div>
      ))}
      {!answered && (
        <div className="flex justify-end border-t border-line px-4 py-2.5">
          <Button size="sm" variant="primary" disabled={!ready || running} onClick={() => answer(messageId, block.id, final)}>
            Continue
          </Button>
        </div>
      )}
    </div>
  );
}

/* ---------------- ask_user_question: dynamic question cards ---------------- */

const MODE_LABEL = { single_choice: "Question", multi_choice: "Choose any that apply", text_input: "Your input", permission_gate: "Permission required" } as const;

function optionStyle(o: QuestionOption, dark: boolean, selected = false) {
  const st = decisionStyles(dark);
  if (selected) return st.primary;
  const style = o.style ?? (o.actionType === "allow_once" ? "primary" : o.actionType === "deny" || o.actionType === "allow_forever" ? "secondary" : "secondary");
  if (style === "primary") return st.primary;
  if (style === "danger")
    return dark
      ? { background: "transparent", color: "#fca5a5", border: "1px solid rgba(252, 165, 165, 0.7)", fontWeight: 500 }
      : { background: "transparent", color: "#b91c1c", border: "1px solid rgba(185, 28, 28, 0.7)", fontWeight: 500 };
  return st.secondary;
}

export function QuestionCard({ block, messageId }: { block: Extract<Block, { type: "question" }>; messageId: string }) {
  const answerQuestion = useStore((s) => s.answerQuestion);
  const running = useStore((s) => !!s.running);
  const dark = useDarkBackground();
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState("");
  const answered = block.answer;
  const multi = block.mode === "multi_choice";
  const textMode = block.mode === "text_input";
  const showText = textMode || block.allowCustomText;
  const stacked = block.options.some((o) => o.description);

  const submit = (ids: string[], extra?: string) => {
    const chosen = block.options.filter((o) => ids.includes(o.id));
    const ans: QuestionAnswer = {
      optionIds: chosen.map((o) => o.id),
      labels: chosen.map((o) => o.label),
      text: extra?.trim() || undefined,
      actionType: chosen.length === 1 ? chosen[0].actionType : undefined,
    };
    answerQuestion(messageId, block.id, ans);
  };

  const pick = (o: QuestionOption) => {
    if (running) return;
    if (multi) setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]));
    else submit([o.id], text);
  };

  return (
    <div
      className={cx("question-card my-3 rounded-xl border bg-panel px-4 py-3.5", block.mode === "permission_gate" ? "border-warn/40" : "border-line-strong")}
      role="group"
      aria-label={block.title}
    >
      <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-faint">
        {block.mode === "permission_gate" ? <IconAlert size={12} className="text-warn" /> : <span className="pulse-dot size-1.5 rounded-full bg-tint" />}
        {MODE_LABEL[block.mode]}
      </div>
      <div className="mt-1.5 text-[14px] font-medium leading-snug">{block.title}</div>
      {block.description && <div className="mt-1 text-[12.5px] text-muted whitespace-pre-wrap">{block.description}</div>}

      {answered ? (
        <div className="mt-2.5 flex items-start gap-1.5 text-[12.5px] text-muted">
          <IconCheck size={13} className={cx("mt-[2px] flex-none", answered.actionType === "deny" ? "text-bad" : "text-ok")} />
          <span>
            {[answered.labels.join(", "), answered.text].filter(Boolean).join(" — ") || "Dismissed"}
          </span>
        </div>
      ) : (
        <>
          {block.options.length > 0 && (
            <div className={cx("mt-3 gap-2", stacked ? "grid" : "flex flex-wrap")}>
              {block.options.map((o) => {
                const sel = picked.includes(o.id);
                return (
                  <button
                    key={o.id}
                    disabled={running}
                    onClick={() => pick(o)}
                    aria-pressed={multi ? sel : undefined}
                    className={cx(decisionBtn, "disabled:opacity-50", stacked && "h-auto py-2 text-left")}
                    style={optionStyle(o, dark, multi && sel)}
                  >
                    <span className="flex items-center gap-2">
                      {multi && (
                        <span className={cx("grid size-3.5 flex-none place-items-center rounded-[4px] border", sel ? "border-current" : "border-current/60")}>
                          {sel && <IconCheck size={10} strokeWidth={3} className="" />}
                        </span>
                      )}
                      <span>{o.label}</span>
                    </span>
                    {stacked && o.description && <span className="mt-0.5 block text-[11.5px] font-normal opacity-75">{o.description}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {(showText || multi) && (
            <div className="mt-3 flex items-end gap-2">
              {showText && (
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && (text.trim() || picked.length)) {
                      e.preventDefault();
                      submit(picked, text);
                    }
                  }}
                  rows={textMode ? 2 : 1}
                  placeholder={textMode ? "Type your answer…" : "Or write your own answer…"}
                  className="min-h-8 flex-1 resize-y rounded-lg border border-line-strong bg-bg px-3 py-1.5 text-[13px] outline-none focus:border-tint/40"
                />
              )}
              {(multi || showText) && (
                <button
                  className={cx(decisionBtn, "disabled:opacity-40 flex-none")}
                  style={decisionStyles(dark).primary}
                  disabled={running || (!picked.length && !text.trim())}
                  onClick={() => submit(picked, text)}
                >
                  {multi ? `Continue${picked.length ? ` (${picked.length})` : ""}` : "Send"}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------------- citations: one compact row of deduped domain pills ---------------- */

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

export function Citations({ sources }: { sources: Source[] }) {
  const [all, setAll] = useState(false);
  // dedupe by domain — one pill per site, title from the first hit
  const byDomain = new Map<string, Source & { count: number }>();
  for (const s of sources) {
    const d = host(s.url);
    const prev = byDomain.get(d);
    if (prev) prev.count++;
    else byDomain.set(d, { ...s, count: 1 });
  }
  const list = [...byDomain.entries()];
  const shown = all ? list : list.slice(0, 6);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      {shown.map(([domain, s]) => (
        <a
          key={domain}
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
          title={s.title ?? s.url}
          className="inline-flex items-center gap-1.5 h-6.5 max-w-[220px] rounded-full border border-line bg-raised pl-1.5 pr-2.5 text-[11.5px] text-muted hover:text-fg hover:border-line-strong transition-colors"
        >
          <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`} alt="" className="size-3.5 rounded-sm" loading="lazy" />
          <span className="truncate">{domain}</span>
          {s.count > 1 && <span className="text-dim">·{s.count}</span>}
        </a>
      ))}
      {list.length > 6 && (
        <button onClick={() => setAll((a) => !a)} className="h-6.5 px-2 text-[11.5px] text-faint hover:text-muted">
          {all ? "Less" : `+${list.length - 6} more`}
        </button>
      )}
    </div>
  );
}

/* ---------------- notices & artifacts ---------------- */

export function NoticeRow({ block }: { block: Extract<Block, { type: "notice" }> }) {
  return (
    <div
      className={cx(
        "my-2 flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] border",
        block.tone === "error" && "border-bad/25 bg-bad/[0.06] text-bad-fg",
        block.tone === "warn" && "border-warn/20 bg-warn/[0.05] text-warn-fg",
        block.tone === "info" && "border-line bg-raised text-muted"
      )}
    >
      <IconAlert size={14} className="mt-[2px] flex-none opacity-80" />
      <span>{block.text}</span>
    </div>
  );
}

/** the soft cap paused this answer: why, and the red "Continue anyway" */
export function QuotaBanner({ block, messageId }: { block: Extract<Block, { type: "quota" }>; messageId: string }) {
  const continueAnyway = useStore((s) => s.continueAnyway);
  const setModal = useStore((s) => s.setModal);
  const paused = useStore((s) => s.sessions.find((x) => x.id === s.activeId)?.messages.find((m) => m.id === messageId)?.status === "paused");
  const running = useStore((s) => !!s.running);
  if (block.resolved || !paused)
    return (
      <div className="my-2 flex items-start gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-[12.5px] text-muted">
        <IconAlert size={14} className="mt-[2px] flex-none opacity-80" />
        <span>{block.resolved ? "Quota reached. You chose to continue anyway." : block.text}</span>
      </div>
    );
  return (
    <div role="alert" className="quota-banner my-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-bad/30 bg-bad/[0.07] px-3.5 py-2.5 text-[12.5px] text-bad-fg">
      <IconAlert size={15} className="flex-none" />
      <span className="min-w-0 flex-1">{block.text}</span>
      <button onClick={() => setModal("settings", "alerts")} className="h-8 rounded-lg px-2.5 text-[12px] text-muted hover:bg-hover hover:text-fg">
        Usage & Budget
      </button>
      <button
        onClick={() => continueAnyway(messageId)}
        disabled={running}
        className="quota-continue h-8 rounded-lg bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-50"
      >
        Continue anyway
      </button>
    </div>
  );
}

export function ArtifactChip({ block }: { block: Extract<Block, { type: "artifact" }> }) {
  const open = useStore((s) => s.openArtifact);
  return (
    <button
      onClick={() => open(block.artifactId)}
      className="my-2 flex w-full max-w-sm items-center gap-3 rounded-xl border border-line-strong bg-raised px-3.5 py-2.5 text-left hover:bg-hover transition-colors"
    >
      <span className="grid size-8 place-items-center rounded-lg bg-bg border border-line">
        <IconEye size={15} className="text-muted" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium">{block.title}</span>
        <span className="block text-[11.5px] text-faint uppercase tracking-wide">{block.kind} · open preview</span>
      </span>
    </button>
  );
}
