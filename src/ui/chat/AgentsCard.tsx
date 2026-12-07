/* Several agents at work (subagents, a team, sandbox players): one row each with what it's
   doing right now. Open a row for its steps and its report. */

import { useEffect, useState } from "react";
import { formatUsd } from "@/core/pricing";
import type { AgentRun, Block } from "@/core/types";
import { BuddyAvatar } from "../BrandLogo";
import { IconChevron, IconFile, IconWrench } from "../icons";
import { cx, formatDuration, formatTokens } from "../primitives";
import { StepDot } from "./blocks";
import { Markdown } from "./Markdown";

const DOT = { queued: "pending", running: "in_progress", done: "completed", failed: "failed", stopped: "pending" } as const;

export function AgentsCard({ block }: { block: Extract<Block, { type: "agents" }> }) {
  const done = block.agents.filter((a) => a.status === "done").length;
  const working = block.agents.some((a) => a.status === "running" || a.status === "queued");
  const [, tick] = useState(0);
  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [working]);
  const cost = block.agents.reduce<number | null>((n, a) => (n == null || a.cost === null ? null : n + (a.cost ?? 0)), 0);
  const tokens = block.agents.reduce((n, a) => n + (a.tokens ?? 0), 0);

  return (
    <section className="agents-card my-3 overflow-hidden rounded-xl border border-line-strong" aria-label={block.title}>
      <header className="flex items-center gap-3 px-4 py-2.5">
        <span className="min-w-0 truncate text-[13px] font-medium">{block.title}</span>
        <span className="ml-auto flex-none text-[12px] tabular-nums text-faint">
          {working ? `${done} of ${block.agents.length} done` : `${block.agents.length} agents`}
          {tokens > 0 && `, ${formatTokens(tokens)} tokens`}
          {!!cost && `, ${formatUsd(cost)}`}
        </span>
      </header>
      <ul>
        {block.agents.map((a) => (
          <AgentRow key={a.id} a={a} />
        ))}
      </ul>
    </section>
  );
}

function AgentRow({ a }: { a: AgentRun }) {
  const [open, setOpen] = useState(false);
  const running = a.status === "running";
  const time = a.startedAt ? (a.endedAt ?? Date.now()) - a.startedAt : 0;
  return (
    <li className="border-t border-line">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-hover/60">
        <StepDot status={DOT[a.status]} />
        {a.icon && <BuddyAvatar icon={a.icon} size={15} />}
        <span className="w-[130px] flex-none truncate text-[13px]">{a.name}</span>
        <span className={cx("min-w-0 flex-1 truncate text-[12.5px]", running ? "shimmer" : a.status === "failed" ? "text-bad" : "text-faint")}>{running || !a.report ? a.activity : summaryOf(a.report)}</span>
        {time > 0 && <span className="flex-none text-[11.5px] tabular-nums text-dim">{formatDuration(time)}</span>}
        <IconChevron size={12} className={cx("flex-none text-dim transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <div className="fade-in space-y-3 px-4 pb-4 pl-11">
          <p className="max-h-28 overflow-y-auto whitespace-pre-wrap text-[12.5px] leading-relaxed text-faint">{a.task}</p>
          {a.log.length > 0 && (
            <ul className="max-h-56 space-y-1 overflow-y-auto text-[12.5px]">
              {a.log.map((l) => (
                <li key={l.id} className={cx("flex items-center gap-2", l.status === "failed" ? "text-bad" : "text-muted")}>
                  {l.status === "running" ? <StepDot status="in_progress" /> : l.kind === "file" ? <IconFile size={13} className="flex-none text-dim" /> : <IconWrench size={13} className="flex-none text-dim" />}
                  <span className="min-w-0 truncate">{l.text}</span>
                </li>
              ))}
            </ul>
          )}
          {a.error && <p className="text-[12.5px] text-bad">{a.error}</p>}
          {a.report && (
            <div className="border-l border-line pl-3 text-[13px]">
              <Markdown text={a.report} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** the first real sentence of a report */
const summaryOf = (t: string) =>
  t
    .split("\n")
    .map((l) => l.replace(/^[#>*\-\s\d.]+|[*`]+/g, "").trim())
    .find((l) => l.length > 12) ?? "Done";
