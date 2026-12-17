/* Goal mode in the message box: the toggle, and the strip where the goal is set and followed. */

import { DEFAULT_GOAL, GOAL_PASSES, goalLive } from "@/core/goal";
import { useActiveSession, useStore } from "@/state/store";
import { pillCls } from "./ComposerControls";
import { IconTarget, IconX } from "./icons";
import { Select } from "./pickers";
import { cx } from "./primitives";

export function GoalToggle() {
  const session = useActiveSession();
  const setGoal = useStore((s) => s.setGoal);
  if (session.buddy || session.partner) return null;
  const g = session.goal ?? DEFAULT_GOAL;
  const on = g.on || goalLive(g);
  return (
    <button
      type="button"
      aria-pressed={on}
      data-on={on}
      onClick={() => setGoal({ on: !on })}
      className={cx(pillCls(), "search-toggle ctl-extra")}
      aria-label="Goal"
      title={on ? "Goal on: Spark keeps working, pass after pass, until your check passes" : "Goal: give Spark a check it has to pass, and it keeps working until it does"}
    >
      <IconTarget size={15} className="ctl-icon" />
      <span className="ctl-label">Goal</span>
    </button>
  );
}

const STATUS: Record<string, string> = {
  working: "Working",
  checking: "Checking the goal",
  met: "Goal met",
  capped: "Not met: pass limit reached",
  stopped: "Stopped",
  budget: "Stopped: usage limit",
};

export function GoalBar() {
  const session = useActiveSession();
  const setGoal = useStore((s) => s.setGoal);
  const g = session.goal;
  if (!g || session.buddy || session.partner) return null;
  const live = goalLive(g);
  if (!g.on && !live) return null;
  const last = g.verdicts[g.verdicts.length - 1];
  return (
    <div className="border-b border-line px-3 py-2">
      <div className="flex items-center gap-2">
        <IconTarget size={14} className={cx("flex-none", live ? "text-spark" : "text-faint")} />
        {live ? (
          <div className="min-w-0 flex-1 text-[12.5px]">
            <span className="font-medium">{STATUS[g.status]}</span>
            <span className="text-muted">
              {" "}
              · pass {g.pass} of {g.max} · {g.check}
            </span>
          </div>
        ) : (
          <input
            value={g.check}
            onChange={(e) => setGoal({ check: e.target.value.slice(0, 600) })}
            placeholder="Done when… e.g. npm test passes, or the page loads with no console errors"
            aria-label="What has to be true for the goal to be met"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-fg outline-none placeholder:text-dim"
          />
        )}
        {!live && (
          <Select
            size="sm"
            value={String(g.max)}
            ariaLabel="Most passes"
            width={130}
            align="end"
            className="!w-[112px] flex-none"
            options={GOAL_PASSES.map((n) => ({ value: String(n), label: `${n} passes`, text: `${n} passes` }))}
            onChange={(v) => setGoal({ max: Number(v) })}
          />
        )}
        <button
          onClick={() => setGoal({ on: false })}
          className="grid size-6 flex-none place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
          aria-label={live ? "Stop the goal loop" : "Turn Goal off"}
          title={live ? "Stop after this pass" : "Turn Goal off"}
        >
          <IconX size={12} />
        </button>
      </div>
      {!live && g.status !== "idle" && (
        <div className="mt-1 truncate pl-[22px] text-[11.5px] text-faint">
          Last goal: {STATUS[g.status] ?? g.status}
          {last && !last.met && last.note ? ` · ${last.note}` : ""}
        </div>
      )}
      {!live && !g.check.trim() && <div className="mt-1 pl-[22px] text-[11.5px] text-faint">Say what has to be true. After each pass the fast model checks it, and Spark carries on until it is.</div>}
    </div>
  );
}
