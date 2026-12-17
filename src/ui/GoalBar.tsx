/* Goal mode in the message box: the toggle, and the strip where the goal is set and followed. */

import { DEFAULT_GOAL, GOAL_PASSES, goalLive } from "@/core/goal";
import { persistLive } from "@/core/persistent";
import { useActiveSession, useStore } from "@/state/store";
import { pillCls } from "./ComposerControls";
import { IconBug, IconTarget, IconX } from "./icons";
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

const PERSIST_STATUS: Record<string, string> = {
  working: "Persistent",
  finishing: "Finishing",
  finished: "Finished",
  stopped: "Stopped",
  capped: "Stopped at the pass limit",
  budget: "Stopped: usage limit",
};

/** Persistent Mode in the message box: what it's doing, and Finish */
export function PersistBar() {
  const session = useActiveSession();
  const finish = useStore((s) => s.finishPersistent);
  const setPersistent = useStore((s) => s.setPersistent);
  const p = session.persist;
  if (!p || session.buddy || session.partner) return null;
  const live = persistLive(p);
  if (!p.on && !live) return null;
  return (
    <div className="persist-bar flex items-center gap-2 border-b border-line px-3 py-2">
      <span className={cx("persist-dot flex-none", live && p.status === "working" && "is-live")} aria-hidden="true" />
      <div className="min-w-0 flex-1 truncate text-[12.5px]">
        <span className="persist-text font-medium">{PERSIST_STATUS[p.status] ?? "Persistent"}</span>
        <span className="text-muted">
          {live
            ? p.status === "finishing"
              ? ` · completing pass ${p.pass}, then wrapping up`
              : ` · pass ${p.pass} · keeps improving until you press Finish`
            : p.pass > 0 && p.status !== "idle"
              ? ` after ${p.pass} ${p.pass === 1 ? "pass" : "passes"} · your next message starts a new run`
              : " · after your task, Spark keeps improving it (features, edge cases, bugs) until you press Finish"}
        </span>
      </div>
      {live && p.status === "working" && (
        <button onClick={() => finish()} className="persist-finish flex-none rounded-md px-2.5 py-1 text-[12px] font-medium" title="The improvement under way is the last one: Spark completes it, verifies it and wraps up">
          Finish
        </button>
      )}
      {!live && (
        <button onClick={() => setPersistent(false)} className="grid size-6 flex-none place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Turn Persistent Mode off" title="Turn Persistent Mode off">
          <IconX size={12} />
        </button>
      )}
    </div>
  );
}

/** the Test tool: a stress-test and bug-hunting sweep on every run (Code and Cowork) */
export function TestToggle() {
  const session = useActiveSession();
  const setBugHunt = useStore((s) => s.setBugHunt);
  if (session.buddy || session.partner || session.mode === "chat") return null;
  const on = !!session.bugHunt;
  return (
    <button
      type="button"
      aria-pressed={on}
      data-on={on}
      onClick={() => setBugHunt(!on)}
      className={cx(pillCls(), "search-toggle test-toggle ctl-extra")}
      aria-label="Test"
      title={on ? "Test on: Spark also stress-tests the work, hunts bugs, fixes them and re-checks until the build and tests are green" : "Test: have Spark try to break the work (edge cases, double clicks, accounts, build and console errors) and fix every bug it finds"}
    >
      <IconBug size={15} className="ctl-icon" />
      <span className="ctl-label">Test</span>
    </button>
  );
}
