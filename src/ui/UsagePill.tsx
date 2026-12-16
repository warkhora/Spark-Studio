import { useEffect, useState } from "react";
import { BUDGET_PRESETS, budgetStatus, MAX_MONTHLY, when, type BudgetStatus, type Limit } from "@/core/budget";
import { money } from "@/core/pricing";
import { unrecorded, useStore } from "@/state/store";
import { cx } from "./primitives";

export { when };

/** what's left right now, the request in flight included */
export function useBudget(): BudgetStatus {
  const budget = useStore((s) => s.settings.budget);
  const spend = useStore((s) => s.spend);
  const live = useStore((s) => (s.running && s.hud.cost ? Math.max(0, s.hud.cost - unrecorded.recorded) : 0));
  // windows and pacing markers move on by themselves
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (budget.monthly == null) return;
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [budget.monthly]);
  return budgetStatus(budget, spend, Math.max(now, spend.log[spend.log.length - 1]?.[0] ?? 0), live);
}

/** $0.0000: what was actually spent, to a hundredth of a cent */
export const exact = (n: number) => `$${n.toFixed(4)}`;

const levelOf = (l: Limit) => (l.overridden && l.reached ? "high" : l.percent < 75 ? "ok" : l.percent < 100 ? "warn" : "high");

/** opened from the pill: Usage & Budget shows its overview first */
export const quotaFocus = { pending: false };

/** one quota bar, with the pacing marker on it */
export function QuotaBar({ l, className }: { l: Limit; className?: string }) {
  const pct = Math.floor(l.percent);
  return (
    <span data-level={levelOf(l)} className={cx("usage-track quota-track relative block h-1.5 rounded-full", className)} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${l.label} quota: ${pct}% used`}>
      <span className={cx("usage-fill absolute inset-y-0 left-0 rounded-full", l.reached && l.overridden && "quota-over")} style={{ width: `${Math.min(100, l.percent)}%` }} />
      {l.marker != null && <span className="pace-mark" style={{ left: `${Math.min(100, l.marker)}%` }} title={`Pace: ${Math.round(l.marker)}% by now`} aria-hidden />}
    </span>
  );
}

/** under the composer: the 12-hour or weekly quota, whichever is closer to its target */
export function UsagePill() {
  const status = useBudget();
  const setModal = useStore((s) => s.setModal);
  const open = () => {
    quotaFocus.pending = true;
    setModal("settings", "alerts");
    window.dispatchEvent(new Event("spark:quota-focus"));
  };
  if (status.monthly == null)
    return (
      <div className="flex justify-center pt-1.5">
        <button onClick={open} className="rounded-full px-2.5 py-0.5 text-[11px] text-dim transition-colors hover:text-muted">
          Set a budget
        </button>
      </div>
    );
  if (status.monthly === 0)
    return (
      <div className="flex justify-center pt-1.5">
        <button onClick={open} className="usage-pill inline-flex h-6 items-center gap-2 text-[11.5px]" data-level={status.full ? "high" : "ok"} title="Free plan: $0 of API credit a month">
          <b>Free plan</b>
          <span>free and local models</span>
        </button>
      </div>
    );
  const [window12, week, month] = status.limits;
  const l = window12.percent >= week.percent ? window12 : week;
  const pct = Math.floor(l.percent);
  return (
    <div className="flex justify-center pt-1.5">
      <button
        onClick={open}
        data-level={levelOf(l)}
        className="usage-pill inline-flex h-6 items-center gap-2.5 text-[11.5px] tabular-nums transition-colors"
        title={[...status.limits.map((x) => `${x.label}: ${exact(x.used)} of ${money(x.limit)}, resets ${when(x.resets)}`), status.pace?.text].filter(Boolean).join("\n")}
        aria-label={`${pct}% of your ${l.label} quota used. ${status.pace?.text ?? ""}. ${money(month.left)} left this month. Open Usage & Budget`}
      >
        <QuotaBar l={l} className="w-24" />
        <b>{pct}% used</b>
        <span>{l.id === "window" ? "12 h" : "week"}</span>
        <span className="hidden sm:inline">· {money(month.left)} left this month</span>
      </button>
    </div>
  );
}

/** $0 Free, $5 … $200, or any amount up to $100,000 */
export function BudgetPicker({ value, onChange, compact }: { value: number | null; onChange: (v: number | null) => void; compact?: boolean }) {
  const preset = value != null && BUDGET_PRESETS.includes(value);
  const [custom, setCustom] = useState(value != null && !preset ? String(value) : "");
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (value != null && !BUDGET_PRESETS.includes(value)) setCustom(String(value));
  }, [value]);
  const commit = () => {
    const t = custom.trim().replace(/[$,\s]/g, "");
    if (!t) return;
    const n = Number(t);
    if (!Number.isFinite(n) || n < 1 || n > MAX_MONTHLY) return setBad(true);
    setBad(false);
    onChange(Math.round(n * 100) / 100);
  };
  return (
    <div className={cx("flex flex-wrap items-center gap-2", compact && "gap-1.5")} role="radiogroup" aria-label="Monthly API credit budget">
      {BUDGET_PRESETS.map((p) => (
        <button
          key={p}
          role="radio"
          aria-checked={value === p}
          onClick={() => {
            setCustom("");
            setBad(false);
            onChange(p);
          }}
          className={cx(
            "h-8 rounded-lg border px-3 text-[12.5px] tabular-nums transition-colors",
            value === p ? "border-tint bg-tint/15 text-fg" : "border-line text-muted hover:bg-hover hover:text-fg"
          )}
        >
          {p === 0 ? "$0 Free" : `$${p}`}
        </button>
      ))}
      <label className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[12.5px] text-dim">$</span>
        <input
          inputMode="decimal"
          value={custom}
          placeholder="Custom"
          onChange={(e) => {
            setCustom(e.target.value);
            setBad(false);
          }}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          aria-label="Custom monthly budget in dollars, 1 to 100,000"
          aria-invalid={bad}
          className={cx(
            "h-8 w-28 rounded-lg border bg-transparent pl-5 pr-2 text-[12.5px] tabular-nums outline-none focus:border-tint",
            value != null && !preset ? "border-tint" : "border-line",
            bad && "border-bad"
          )}
        />
      </label>
      {value != null && (
        <button onClick={() => onChange(null)} className="h-8 px-1.5 text-[12px] text-dim hover:text-muted">
          No budget
        </button>
      )}
      {bad && <span className="w-full text-[11.5px] text-bad-fg">Enter an amount from $1 to $100,000.</span>}
    </div>
  );
}
