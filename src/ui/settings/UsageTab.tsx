import { useEffect, useMemo, useRef } from "react";
import { isAffordable, weeklyOf, windowOf, type Limit } from "@/core/budget";
import { totalCost } from "@/core/lifetime";
import { formatPrice, formatUsd, money, priceOf } from "@/core/pricing";
import { kindOf, modelListFor, formatModelDisplayName, shortOf } from "@/core/providers";
import { notificationPermission } from "@/core/runtime/notify";
import { allOf, useLifetime } from "@/state/lifetime";
import { useStore } from "@/state/store";
import { connectedProviders } from "../ComposerExtras";
import { Button, inputCls, Toggle, cx } from "../primitives";
import { BudgetPicker, exact, QuotaBar, quotaFocus, useBudget, when } from "../UsagePill";
import { Lifetime } from "./Lifetime";
import { NumberInput, Row } from "./parts";

import { GlassDropdown } from "../pickers";
function Meter({ l }: { l: Limit }) {
  const over = l.reached && l.overridden;
  return (
    <div className="usage-meter">
      <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
        <span className="font-medium">{l.id === "window" ? "12-hour quota" : l.id === "week" ? "Weekly quota" : "This month"}</span>
        <span className={cx("tabular-nums", over ? "font-medium text-bad-fg" : "text-muted")}>
          {Math.floor(l.percent)}% used
          <span className="text-faint">
            {" "}
            · {exact(l.used)} of {money(l.limit)}
          </span>
        </span>
      </div>
      <QuotaBar l={l} className="mt-2" />
      <div className="mt-1.5 flex justify-between gap-3 text-[11.5px] text-faint">
        <span>{over ? "Past the target: continuing because you chose to" : l.full ? "Reached. Spark pauses before its next step" : `${money(l.left)} left`}</span>
        <span>Resets {when(l.resets)}</span>
      </div>
    </div>
  );
}

/** first thing on the page: the quotas, how the pace looks, and the monthly budget */
function QuotaOverview() {
  const budget = useStore((s) => s.settings.budget);
  const spend = useStore((s) => s.spend);
  const set = useStore((s) => s.setBudget);
  const restart = useStore((s) => s.restartBudget);
  const continueAnyway = useStore((s) => s.continueAnyway);
  const status = useBudget();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const focus = () => {
      quotaFocus.pending = false;
      const el = ref.current;
      if (!el) return;
      // the settings body scrolls, not the window
      let p: HTMLElement | null = el.parentElement;
      while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement;
      p?.scrollTo({ top: 0, behavior: "smooth" });
      el.focus({ preventScroll: true });
    };
    if (quotaFocus.pending) requestAnimationFrame(focus);
    window.addEventListener("spark:quota-focus", focus);
    return () => window.removeEventListener("spark:quota-focus", focus);
  }, []);
  const m = budget.monthly;
  const [w12, week, month] = status.limits;
  const tone = status.pace?.state === "runs-out" || status.pace?.state === "reached" ? "text-bad-fg" : status.pace?.state === "ahead" || status.pace?.state === "over" ? "text-warn-fg" : "text-ok-fg";
  return (
    <section ref={ref} tabIndex={-1} aria-labelledby="quota-title" className="quota-overview space-y-5 rounded-xl border border-line bg-raised/40 p-5 outline-none focus-visible:ring-2 focus-visible:ring-tint/50">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="quota-title" className="text-[15px] font-semibold tracking-tight">
            Quota & budget
          </h3>
          {m == null ? (
            <p className="mt-1 max-w-md text-[12.5px] text-faint">Pick how much API credit you want to use a month. Spark counts what each request costs from the model's price; it never looks at your bank or provider account.</p>
          ) : m === 0 ? (
            <p className="mt-1 max-w-md text-[12.5px] text-faint">Free plan: $0 of API credit. Local models and free models run as much as you like; paid models pause first and ask.</p>
          ) : (
            <p className="mt-1 text-[12.5px] text-muted tabular-nums">
              <b className="font-semibold text-fg">{money(month.left)} left this month</b> · spent {exact(month.used)} of {money(m)}
            </p>
          )}
        </div>
        {status.pace && m !== 0 && (
          <p role="status" aria-live="polite" className={cx("pace-status text-[13px] font-medium", tone)}>
            {status.pace.text}
          </p>
        )}
      </div>

      {m != null && m > 0 && (
        <div className="space-y-4">
          <Meter l={w12} />
          <Meter l={week} />
          {status.full && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-bad/30 bg-bad/[0.07] px-3.5 py-2.5">
              <span className="text-[12.5px] text-bad-fg">
                {status.limits
                  .filter((l) => l.full)
                  .map((l) => (l.id === "window" ? "The 12-hour quota" : l.id === "week" ? "The weekly quota" : "This month's budget"))
                  .join(" and ")}{" "}
                is reached. Spark pauses its work until it resets.
              </span>
              <button onClick={() => continueAnyway()} className="quota-continue h-8 rounded-lg bg-[#dc2626] px-3.5 text-[12.5px] font-semibold text-white hover:brightness-110">
                Continue anyway
              </button>
            </div>
          )}
          <p className="text-[11.5px] text-faint">
            The line on each bar is the pace: half of the 12 hours' share in their first six hours, then steadily to all of it at the reset; a seventh of the week for each day. You're told at 75%, and Spark pauses at 100% until you continue.
          </p>
        </div>
      )}

      <div className="border-t border-line pt-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[12.5px] font-medium">Monthly API credit</span>
          {m != null && m > 0 && (
            <span className="text-[11.5px] tabular-nums text-faint">
              {money(weeklyOf(m))} a week ({money(m)} ÷ 4.33) · {money(windowOf(m))} each 12 hours
            </span>
          )}
        </div>
        <BudgetPicker value={m} onChange={(v) => set({ monthly: v })} />
        {spend.since > 0 && m != null && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-[11.5px] text-dim">Counted since {new Date(spend.since).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}.</p>
            <Button onClick={restart} title="Count spending from zero again, and start the 12-hour and weekly windows now">
              Start over
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function UsageTab() {
  const budget = useStore((s) => s.settings.budget);
  const providers = useStore((s) => s.settings.providers);
  const set = useStore((s) => s.setBudget);
  const { handoff } = budget;
  const cheap = useMemo(
    () =>
      connectedProviders(providers).flatMap((p) =>
        modelListFor(kindOf(p), providers[p])
          .filter((m) => isAffordable(priceOf(providers[p], m.id), budget))
          .map((m) => ({ p, id: m.id, label: `${formatModelDisplayName(m.id)} (${shortOf(p, providers[p])}, ${formatPrice(priceOf(providers[p], m.id))})` }))
      ),
    [providers, budget]
  );
  const to = handoff.to ? `${handoff.to.provider}\n${handoff.to.model}` : "";
  return (
    <div className="space-y-6 p-6">
      <QuotaOverview />
      <Lifetime />

      <Row title="Hand over to a cheaper model" desc={`In Code, Cowork and SparkBuddy, when less than ${handoff.below}% is left, an expensive model wraps up its step and a cheaper one carries on with the task.`}>
        <Toggle checked={handoff.on} onChange={(on) => set({ handoff: { ...handoff, on } })} label="Hand over to a cheaper model" />
      </Row>
      {handoff.on && (
        <div className="!-mt-1 space-y-4 border-b border-line pb-5">
          <div className="grid grid-cols-3 gap-4">
            <label className="text-[12px] text-faint">
              <span className="mb-1.5 block">When this much is left</span>
              <NumberInput label="Percent left" suffix="%" value={handoff.below} onCommit={(v) => set({ handoff: { ...handoff, below: v ?? 10 } })} />
            </label>
            <label className="text-[12px] text-faint">
              <span className="mb-1.5 block">Cheap means input up to</span>
              <NumberInput label="Highest input price per million tokens" prefix="$" suffix="/ M" value={handoff.maxIn} onCommit={(v) => set({ handoff: { ...handoff, maxIn: v ?? 2 } })} />
            </label>
            <label className="text-[12px] text-faint">
              <span className="mb-1.5 block">and output up to</span>
              <NumberInput label="Highest output price per million tokens" prefix="$" suffix="/ M" value={handoff.maxOut} onCommit={(v) => set({ handoff: { ...handoff, maxOut: v ?? 4 } })} />
            </label>
          </div>
          <label className="block text-[12px] text-faint">
            <span className="mb-1.5 block">Who takes over</span>
            <GlassDropdown
              value={to}
              onChange={(e) => {
                const [provider, model] = e.target.value.split("\n");
                set({ handoff: { ...handoff, to: model ? { provider, model } : null } });
              }}
              className={cx(inputCls, "max-w-[460px]")}
            >
              <option value="">Automatic: the best cheap model you've set up</option>
              {handoff.to && !cheap.some((c) => `${c.p}\n${c.id}` === to) && <option value={to}>{formatModelDisplayName(handoff.to.model)}</option>}
              {cheap.map((c) => (
                <option key={`${c.p}:${c.id}`} value={`${c.p}\n${c.id}`}>
                  {c.label}
                </option>
              ))}
            </GlassDropdown>
          </label>
          {!cheap.length && <p className="text-[12px] text-faint">None of the models you've set up has a known price this low, so the model just wraps up.</p>}
        </div>
      )}

      <Alerts />
    </div>
  );
}

/** notices that never stop anything */
function Alerts() {
  const alerts = useStore((s) => s.settings.alerts);
  const setAlerts = useStore((s) => s.setAlerts);
  const lifetime = useLifetime((s) => totalCost(allOf(s)));
  const perm = notificationPermission();
  return (
    <>
      <Row title="Tell me when one prompt costs more than" desc="With all its steps and subagents. Alerts never stop the agent.">
        <NumberInput label="Alert for one prompt in dollars" prefix="$" value={alerts.prompt} placeholder="0.25" onCommit={(v) => void setAlerts({ prompt: v })} />
      </Row>
      <Row title="Tell me when a conversation costs more than" desc="Everything spent in it so far.">
        <NumberInput label="Alert for a conversation in dollars" prefix="$" value={alerts.session} placeholder="2.00" onCommit={(v) => void setAlerts({ session: v })} />
      </Row>
      <Row title="Tell me when I've spent more than" desc={`Everything ever spent: ${formatUsd(lifetime)} so far.`}>
        <NumberInput label="Alert for everything in dollars" prefix="$" value={alerts.lifetime} placeholder="10.00" onCommit={(v) => void setAlerts({ lifetime: v })} />
      </Row>
      <p className="text-[12px] text-faint">
        {perm === "granted" ? "Notifications are allowed." : perm === "denied" ? "Your system blocks notifications, so they appear inside Spark Studio." : perm === "unsupported" ? "Notifications appear inside Spark Studio." : "Your system asks about notifications when you set an alert."} Models without a known price can't be counted.
      </p>
    </>
  );
}
