import { useEffect, useState } from "react";
import { budgetStatus, type BudgetStatus } from "@/core/budget";
import { money } from "@/core/pricing";
import { unrecorded, useStore } from "@/state/store";
import { cx } from "./primitives";

/** what's left right now, the request in flight included */
export function useBudget(): BudgetStatus {
  const budget = useStore((s) => s.settings.budget);
  const spend = useStore((s) => s.spend);
  const live = useStore((s) => (s.running && s.hud.cost ? Math.max(0, s.hud.cost - unrecorded.recorded) : 0));
  // windows move on by themselves
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!budget.pacing.on) return;
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [budget.pacing.on]);
  return budgetStatus(budget, spend, Math.max(now, spend.log[spend.log.length - 1]?.[0] ?? 0), live);
}

export const when = (t: number) => new Date(t).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** under the composer: how much of the budget is used */
export function UsagePill() {
  const { tight, level, limits } = useBudget();
  const setModal = useStore((s) => s.setModal);
  if (!tight)
    return (
      <div className="flex justify-center pt-1.5">
        <button onClick={() => setModal("settings", "alerts")} className="rounded-full px-2.5 py-0.5 text-[11px] text-dim transition-colors hover:text-muted">
          Set a budget
        </button>
      </div>
    );
  const percent = tight.full ? 100 : Math.floor(tight.percent);
  return (
    <div className="flex justify-center pt-1.5">
      <button
        onClick={() => setModal("settings", "alerts")}
        data-level={level}
        className="usage-pill inline-flex h-6 items-center gap-2 rounded-full px-2.5 text-[11.5px] tabular-nums transition-colors"
        title={limits.map((l) => `${l.label}: ${money(l.used)} of ${money(l.limit)}${l.eases && l.full ? `, frees up from ${when(l.eases)}` : ""}`).join("\n")}
        aria-label={`${percent}% of your ${tight.id === "budget" ? "budget" : `${tight.label} limit`} used, ${money(tight.left)} left`}
      >
        <span className="usage-track relative h-1 w-12 overflow-hidden rounded-full">
          <span className="usage-fill absolute inset-y-0 left-0 rounded-full" style={{ width: `${percent}%` }} />
        </span>
        <span>{percent}% used</span>
        <span className={cx("usage-left")}>
          {money(tight.left)} left{tight.id !== "budget" && ` this ${tight.id === "week" ? "week" : "window"}`}
        </span>
      </button>
    </div>
  );
}
