import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { formatUsd } from "@/core/pricing";
import { formatModelDisplayName } from "@/core/providers";
import type { CompareSide, Mode, UiMessage } from "@/core/types";
import { useActiveSession, useStore } from "@/state/store";
import { BrandLogo } from "../BrandLogo";
import { IconChat, IconCheck, IconChevron, IconCode, IconCopy, IconFile, IconUndo, IconGlobe, IconInbox, IconUsers } from "../icons";
import { NoteComposer } from "../mission/MissionControl";
import { previewEntry } from "../previewBuild";
import { loadCheckpoints, useCheckpoints } from "@/state/checkpoints";
import { changesSinceAny } from "@/core/workspace/checkpoints";
import { ChangesLine } from "../ChangesPanel";
import { Button, cx, formatDuration, formatTokens, PopoverPanel, useDismiss } from "../primitives";
import { AgentsCard } from "./AgentsCard";
import { ApprovalCard, ArtifactChip, AskCard, Citations, FileRow, NoticeRow, QuotaBanner, PermissionCard, PlanChecklist, QuestionCard, ReasoningRow, ToolRow } from "./blocks";
import { Markdown } from "./Markdown";

/** `empty`: what shows before the first message (the mode's welcome by default) */
export function Thread({ empty }: { empty?: ReactNode } = {}) {
  const session = useActiveSession();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const top = useRef(0);
  const count = useRef(session.messages.length);

  // auto-follow the stream unless the user scrolled up
  const last = session.messages[session.messages.length - 1];
  const tick = last?.blocks?.reduce((n, b) => n + ("text" in b ? (b.text as string).length : 1), 0) ?? 0;
  useEffect(() => {
    const el = scroller.current;
    // what the user just said is always in view
    if (session.messages.length > count.current) pinned.current = true;
    count.current = session.messages.length;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [session.messages.length, tick, last?.plan, last?.status]);

  useEffect(() => {
    pinned.current = true;
    void loadCheckpoints(session.id);
  }, [session.id]);

  // the prompt box floats over the end of the conversation: stay there when it grows
  useEffect(() => {
    const el = scroller.current!;
    const o = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
    });
    o.observe(el);
    o.observe(content.current!, { box: "border-box" });
    return () => o.disconnect();
  }, []);

  return (
    <div
      ref={scroller}
      className="chat-scroll flex-1 overflow-x-hidden overflow-y-auto"
      onScroll={(e) => {
        const el = e.currentTarget;
        // only scrolling up lets go: a lot of text arriving at once isn't the user leaving
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) pinned.current = true;
        else if (el.scrollTop < top.current - 1) pinned.current = false;
        top.current = el.scrollTop;
      }}
    >
      <div ref={content} data-flip className={cx("mx-auto w-full max-w-[760px]", empty ? "px-3 pt-4" : "px-5 pt-8")}>
        {session.messages.length === 0 ? (
          (empty ?? <EmptyState mode={session.mode} />)
        ) : (
          session.messages.map((m, i) =>
            m.role === "user" ? <UserMessage key={m.id} m={m} /> : <AssistantMessage key={m.id} m={m} isLast={i === session.messages.length - 1} prompt={i === session.messages.length - 1 && session.messages[i - 1]?.role === "user" ? session.messages.filter((x) => x.role === "user" && !x.told).at(-1)?.id : undefined} sid={session.id} />
          )
        )}
      </div>
    </div>
  );
}

/* ---------------- staggered timeline entrance ----------------
   Blocks that appear while a reply is live (tasks, tool calls, file writes,
   searches, text) are queued ~75ms apart, so a burst of six "Created …"
   rows flows in one after another instead of popping in together.
   Messages loaded from history render instantly. */

const STAGGER_MS = 75;
const MAX_WAIT_MS = 450;
let nextSlot = 0;
function claimDelay(): number {
  const now = performance.now();
  const at = Math.min(Math.max(now, nextSlot), now + MAX_WAIT_MS);
  nextSlot = at + STAGGER_MS;
  return Math.round(at - now);
}

function Appear({ animate, children }: { animate: boolean; children: ReactNode }) {
  const [delay] = useState(() => (animate ? claimDelay() : -1));
  if (delay < 0) return <>{children}</>;
  return (
    <div className="tl-in" style={{ animationDelay: `${delay}ms` }}>
      <div>{children}</div>
    </div>
  );
}

const UserMessage = memo(function UserMessage({ m }: { m: UiMessage }) {
  return (
    <div className="fade-in group/msg flex justify-end mb-6">
      <div className="relative max-w-[85%]">
        {!!m.attachments?.length && (
          <div className="flex flex-wrap justify-end gap-1.5 mb-1.5">
            {m.attachments.map((a) =>
              a.kind === "image" && a.dataUrl ? (
                <img key={a.id} src={a.dataUrl} alt={a.name} className="h-20 rounded-lg border border-line object-cover" />
              ) : (
                <span key={a.id} className="inline-flex items-center gap-1.5 h-7 rounded-lg border border-line bg-raised px-2.5 text-[12px] text-muted">
                  <IconFile size={13} />
                  {a.name}
                </span>
              )
            )}
          </div>
        )}
        {m.text && (
          <div className="bubble glass relative rounded-2xl rounded-br-md bg-raised border border-line px-4 py-2.5 text-[14px] text-fg whitespace-pre-wrap break-words">
            {m.text}
          </div>
        )}
        <MessageTools m={m} />
      </div>
    </div>
  );
});

/** copy a message, or go back to before it */
function MessageTools({ m }: { m: UiMessage }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const busy = useStore((s) => !!s.running);
  useDismiss(open, ref, () => setOpen(false));
  const tool = "grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg";
  return (
    <div ref={ref} className={cx("absolute right-0 top-full z-10 flex gap-0.5 pt-0.5 transition-opacity focus-within:opacity-100 group-hover/msg:opacity-100", !open && "opacity-0")}>
      {m.text && (
        <button
          className={tool}
          title="Copy"
          aria-label="Copy"
          onClick={() => {
            void navigator.clipboard.writeText(m.text ?? "").catch(() => undefined);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
        </button>
      )}
      {!busy && !m.told && (
        <button className={tool} title="Go back to before this message" aria-label="Go back to before this message" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <IconUndo size={12} />
        </button>
      )}
      <PopoverPanel open={open && !busy} role="menu" origin="top right" className="right-0 top-8 w-64 p-1.5">
        <RewindMenu m={m} close={() => setOpen(false)} />
      </PopoverPanel>
    </div>
  );
}

function RewindMenu({ m, close }: { m: UiMessage; close: () => void }) {
  const session = useActiveSession();
  const list = useCheckpoints((s) => s.lists[session.id]);
  const rewind = useStore((s) => s.rewind);
  const at = session.messages.findIndex((x) => x.id === m.id);
  const n = list ? Object.keys(changesSinceAny(list, new Set(session.messages.slice(Math.max(0, at)).map((x) => x.id)))).length : 0;
  const item = (what: "both" | "files" | "chat", label: string, hint: string) => (
    <button
      role="menuitem"
      className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-hover focus-visible:bg-hover"
      onClick={() => {
        close();
        void rewind(m.id, what);
      }}
    >
      <span className="block text-[13px]">{label}</span>
      <span className="block text-[11.5px] text-faint">{hint}</span>
    </button>
  );
  const files = `${n} file${n === 1 ? "" : "s"}`;
  if (!n) return item("chat", "Go back to before this", "The message returns to the prompt box");
  return (
    <>
      {item("both", "Go back, files too", `Puts ${files} back`)}
      {item("chat", "Only the conversation", "Files stay as they are")}
      {item("files", "Only the files", `Puts ${files} back`)}
    </>
  );
}

const WEB_FILE = /\.(html?|css|m?jsx?|tsx|svg)$/i;

const AssistantMessage = memo(function AssistantMessage({ m, isLast, prompt, sid }: { m: UiMessage; isLast: boolean; prompt?: string; sid: string }) {
  const commit = useStore((s) => s.commitPlan);
  const resume = useStore((s) => s.resume);
  const running = useStore((s) => !!s.running);
  const live = m.status === "streaming";
  const blocks = m.blocks ?? [];
  const lastText = [...blocks].reverse().find((b) => b.type === "text");
  const nothingYet = live && !blocks.length && !m.plan && !m.compare;

  return (
    <div className="fade-in mb-8">
      {m.plan && m.plan.length > 0 && <PlanChecklist steps={m.plan} title={m.text || "Tasks"} live={live || m.status === "awaiting"} />}

      {nothingYet && (
        <div className="flex items-center gap-2 text-[13px] text-faint py-1">
          <span className="step-dot" data-s="in_progress" />
          <span className="shimmer">Thinking</span>
        </div>
      )}

      {blocks.map((b) => {
        let el: ReactNode;
        switch (b.type) {
          case "text":
            el = b.text.trim() ? (
              <div className="my-1.5">
                <Markdown text={b.text} streaming={live && b === lastText} />
              </div>
            ) : null;
            break;
          case "reasoning":
            el = <ReasoningRow text={b.text} live={live && b === blocks[blocks.length - 1]} />;
            break;
          case "tool":
            el = <ToolRow block={b} />;
            break;
          case "file":
            el = <FileRow block={b} />;
            break;
          case "approval":
            el = <ApprovalCard block={b} />;
            break;
          case "permission":
            el = <PermissionCard block={b} />;
            break;
          case "ask":
            el = <AskCard block={b} messageId={m.id} />;
            break;
          case "question":
            el = <QuestionCard block={b} messageId={m.id} />;
            break;
          case "agents":
            el = <AgentsCard block={b} />;
            break;
          case "artifact":
            el = <ArtifactChip block={b} />;
            break;
          case "notice":
            el = <NoticeRow block={b} />;
            break;
          case "quota":
            el = <QuotaBanner block={b} messageId={m.id} />;
            break;
          default:
            el = null;
        }
        return el ? (
          <Appear key={b.id} animate={live}>
            {el}
          </Appear>
        ) : null;
      })}

      {m.compare && <CompareCards m={m} />}

      {!!m.sources?.length && <Citations sources={m.sources} />}

      {!live && m.status !== "awaiting" && prompt && <ChangesLine sid={sid} prompt={prompt} />}

      {!live && m.status !== "awaiting" && !m.compare && <OpenPreviewCard m={m} isLast={isLast} />}

      {m.status === "paused" && !m.blocks?.some((b) => b.type === "quota" && !b.resolved) && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-warn/30 bg-panel px-4 py-3">
          <span className="size-2 flex-none rounded-full bg-warn pulse-dot" />
          <div className="flex-1 text-[13px]">
            <span className="font-medium">Paused</span>
            <span className="text-muted"> — click Resume to continue from the last saved step.</span>
          </div>
          <Button variant="primary" size="sm" disabled={running} onClick={() => resume(m.id)}>
            Resume
          </Button>
        </div>
      )}

      {m.committable && m.status === "done" && (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-line-strong bg-raised px-4 py-3">
          <div className="flex-1 text-[13px] text-muted">Start this plan, or reply with what to change.</div>
          <Button
            variant="outline"
            size="sm"
            disabled={running}
            onClick={() => commit(m.id, true)}
            title="Clears the conversation so far and builds from the approved plan alone: far fewer tokens on every step"
          >
            Clear context & build
          </Button>
          <Button variant="primary" size="sm" disabled={running} onClick={() => commit(m.id)}>
            Start plan
          </Button>
        </div>
      )}

      {!live && m.status !== "awaiting" && (m.usage || m.durationMs) ? <MetaLine m={m} /> : null}
    </div>
  );
});

/* ---------------- multi-model compare: split cards ---------------- */

function CompareCards({ m }: { m: UiMessage }) {
  const choose = useStore((s) => s.chooseCompare);
  const running = useStore((s) => !!s.running);
  const run = m.compare!;
  return (
    <div className="compare-grid my-2 grid gap-3 sm:grid-cols-2">
      {run.sides.map((side, i) => {
        const chosen = run.chosen === i;
        return (
          <div
            key={i}
            className={cx(
              "card glass flex min-w-0 flex-col rounded-xl border bg-raised transition-colors",
              chosen ? "border-tint/60 ring-1 ring-tint/30" : run.chosen != null ? "border-line opacity-70" : "border-line-strong"
            )}
          >
            <div className="flex items-center gap-2 border-b border-line px-3.5 py-2">
              <span className="grid size-5 flex-none place-items-center rounded-md border border-line bg-bg text-[10.5px] font-semibold">{i ? "B" : "A"}</span>
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" title={`${side.providerLabel} · ${side.model}`}>
                {formatModelDisplayName(side.model)}
                <span className="font-normal text-faint"> · {side.providerLabel}</span>
              </span>
              {side.status === "streaming" && <span className="step-dot flex-none" data-s="in_progress" />}
            </div>
            <div className="min-h-[80px] flex-1 px-3.5 py-2.5 text-[13.5px]">
              {side.status === "error" ? (
                <div className="text-[12.5px] text-bad">{side.error ?? "Failed."}</div>
              ) : side.text ? (
                <Markdown text={side.text} streaming={side.status === "streaming"} />
              ) : (
                <span className="shimmer text-[13px] text-faint">{side.status === "stopped" ? "Stopped" : "Thinking"}</span>
              )}
            </div>
            <CompareHud side={side} />
            <div className="flex items-center justify-end border-t border-line px-3 py-2">
              {chosen ? (
                <span className="text-[12px] text-ok">In the thread ✓</span>
              ) : (
                <Button size="sm" variant={run.chosen == null ? "primary" : "ghost"} disabled={running || side.status !== "done" || !side.text} onClick={() => choose(m.id, i)}>
                  Use this response
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CompareHud({ side }: { side: CompareSide }) {
  const u = side.usage;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line px-3.5 py-1.5 font-mono text-[10.5px] tabular-nums text-faint">
      {u ? (
        <span>
          {formatTokens(u.input + u.cacheRead + u.cacheWrite)} in · {formatTokens(u.output)} out
        </span>
      ) : (
        <span>{side.status === "streaming" ? `${formatTokens(Math.ceil(side.text.length / 3.8))} out…` : "—"}</span>
      )}
      {side.tps != null && <span>{side.tps.toFixed(side.tps < 10 ? 1 : 0)} t/s</span>}
      {side.ttftMs != null && <span>TTFT {formatDuration(side.ttftMs)}</span>}
      {side.durationMs != null && <span>{formatDuration(side.durationMs)}</span>}
      {side.cost !== undefined && <span>{formatUsd(side.cost, { free: side.cost === 0 })}</span>}
    </div>
  );
}

/** End-of-response action: shown when this turn wrote web files, or on the latest turn of a
    Code/Cowork session whose workspace has something previewable. */
function OpenPreviewCard({ m, isLast }: { m: UiMessage; isLast: boolean }) {
  const entry = useStore((s) => previewEntry(s.files));
  const openPreview = useStore((s) => s.openPreview);
  if (!entry) return null;
  const touched = (m.blocks ?? []).filter(
    (b): b is Extract<NonNullable<UiMessage["blocks"]>[number], { type: "file" }> => b.type === "file" && b.status === "synced" && b.op !== "delete" && WEB_FILE.test(b.path)
  );
  if (!touched.length && !(isLast && (m.mode === "code" || m.mode === "cowork"))) return null;
  const changed = touched.length > 0;
  return (
    <button
      onClick={openPreview}
      className="card glass step-in group relative mt-3 flex w-full max-w-sm items-center gap-3 rounded-xl border border-line-strong bg-raised px-3.5 py-2.5 text-left transition-colors duration-200 hover:bg-hover"
    >
      <span className="grid size-8 flex-none place-items-center rounded-lg border border-line bg-bg">
        <IconGlobe size={15} className="text-muted group-hover:text-fg" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">Open Preview</span>
        <span className="block truncate text-[11.5px] text-faint">{changed ? `${touched.length} web file${touched.length > 1 ? "s" : ""} updated · ` : ""}renders the latest workspace</span>
      </span>
      <span className="flex-none rounded-md border border-line px-1.5 py-0.5 font-mono text-[10.5px] text-muted">{entry.split("/").pop()}</span>
      <IconChevron size={13} className="flex-none text-dim" />
    </button>
  );
}

function MetaLine({ m }: { m: UiMessage }) {
  const u = m.usage;
  const status = m.status === "stopped" ? "Stopped" : m.status === "error" ? "Failed" : m.status === "paused" ? "Paused" : null;
  const [note, setNote] = useState(false);
  const from = useStore((s) => s.activeId);
  const others = useStore((s) => s.sessions.length > 1);
  const text = [...(m.blocks ?? [])].reverse().find((b) => b.type === "text" && b.text.trim());
  return (
    <>
    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-dim tabular-nums">
      {status && <span className={m.status === "error" ? "text-bad/80" : "text-warn/80"}>{status}</span>}
      {m.model && <span>{formatModelDisplayName(m.model)}</span>}
      {u && (
        <span>
          {formatTokens(u.input + u.cacheRead + u.cacheWrite)} in · {formatTokens(u.output)} out
          {u.cacheRead > 0 && ` · ${formatTokens(u.cacheRead)} cached`}
        </span>
      )}
      {m.cost !== undefined && <span>{formatUsd(m.cost, { free: m.cost === 0 })}</span>}
      {m.durationMs != null && <span>{formatDuration(m.durationMs)}</span>}
      {others && text?.type === "text" && (
        <button onClick={() => setNote((v) => !v)} className="flex items-center gap-1 hover:text-fg" title="Send this answer to another conversation">
          <IconInbox size={12} /> Send to…
        </button>
      )}
    </div>
    {note && text?.type === "text" && (
      <div className="mt-2">
        <NoteComposer from={from} text={text.text.slice(0, 8000)} onDone={() => setNote(false)} />
      </div>
    )}
    </>
  );
}

/* ---------------- empty state ---------------- */

const MODE_INFO: Record<Mode, { icon: typeof IconCode; title: string; blurb: string; prompts: string[] }> = {
  code: {
    icon: IconCode,
    title: "Code",
    blurb: "Reads, writes and patches files in your workspace — synced live to a local folder — then verifies its work.",
    prompts: ["Build a pomodoro timer web app with a clean dark UI", "Audit this project and fix any obvious bugs", "Add dark/light theme toggle to index.html"],
  },
  cowork: {
    icon: IconUsers,
    title: "Cowork",
    blurb: "Plans big tasks with you, asks what it needs to know, then carries them out step by step.",
    prompts: ["Plan and write a product launch: brief, emails and a press release", "Plan a migration of this app to TypeScript", "Research habit trackers and design a better one"],
  },
  chat: {
    icon: IconChat,
    title: "Chat",
    blurb: "Fast conversation with live artifacts in the preview panel, persistent memory and /compact.",
    prompts: ["Make an interactive solar-system demo", "Explain CRDTs with a small diagram", "Compare Bun, Deno and Node in a table"],
  },
};

function EmptyState({ mode }: { mode: Mode }) {
  const info = MODE_INFO[mode];
  const send = useStore((s) => s.send);
  const connected = useStore((s) => !!s.settings.providers[s.settings.provider]?.apiKey);
  const setModal = useStore((s) => s.setModal);
  const Icon = info.icon;
  return (
    <div className="pt-[10vh] text-center">
      <div className="mx-auto mb-5 grid size-11 place-items-center rounded-xl border border-line-strong bg-raised">
        <BrandLogo variant="studio" size={28} />
      </div>
      <h1 className="text-[22px] font-semibold tracking-tight">What are we building?</h1>
      <p className="mx-auto mt-2 max-w-md text-[13.5px] text-faint">
        <Icon size={13} className="inline -mt-0.5 mr-1" />
        <span className="text-muted">{info.title} mode.</span> {info.blurb}
      </p>
      {!connected ? (
        <Button variant="primary" className="mt-6" onClick={() => setModal("settings", "providers")}>
          Connect a provider
        </Button>
      ) : (
        <div className="mx-auto mt-7 grid max-w-lg gap-1.5">
          {info.prompts.map((p) => (
            <button
              key={p}
              onClick={() => void send(p, [])}
              className="rounded-xl border border-line px-4 py-2.5 text-left text-[13px] text-muted hover:text-fg hover:bg-raised transition-colors"
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
