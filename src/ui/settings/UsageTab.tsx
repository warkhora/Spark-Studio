import { useMemo } from "react";
import { isAffordable, type Limit } from "@/core/budget";
import { totalCost } from "@/core/lifetime";
import { formatPrice, formatUsd, money, priceFor } from "@/core/pricing";
import { kindOf, modelListFor, formatModelDisplayName, shortOf } from "@/core/providers";
import { notificationPermission } from "@/core/runtime/notify";
import { allOf, useLifetime } from "@/state/lifetime";
import { useStore } from "@/state/store";
import { connectedProviders } from "../ComposerExtras";
import { Button, inputCls, Toggle, cx } from "../primitives";
import { useBudget, when } from "../UsagePill";
import { Lifetime } from "./Lifetime";
import { NumberInput, Row } from "./parts";

function Meter({ l }: { l: Limit }) {
  const level = l.percent < 75 ? "ok" : l.percent <= 90 ? "warn" : "high";
  return (
    <div data-level={level} className="usage-meter">
      <div className="flex items-baseline justify-between text-[12.5px]">
        <span>{l.label}</span>
        <span className="tabular-nums text-muted">
          {money(l.used)} of {money(l.limit)}
        </span>
      </div>
      <div className="usage-track relative mt-1.5 h-1.5 overflow-hidden rounded-full" role="meter" aria-valuenow={Math.floor(l.percent)} aria-valuemin={0} aria-valuemax={100} aria-label={l.label}>
        <span className="usage-fill absolute inset-y-0 left-0 rounded-full" style={{ width: `${l.percent}%` }} />
      </div>
      {l.full && <div className="mt-1 text-[11.5px] text-faint">{l.eases ? `Used up. Frees up bit by bit from ${when(l.eases)}.` : "Used up. Spark pauses until you raise it or start over."}</div>}
    </div>
  );
}

export function UsageTab() {
  const budget = useStore((s) => s.settings.budget);
  const providers = useStore((s) => s.settings.providers);
  const spend = useStore((s) => s.spend);
  const set = useStore((s) => s.setBudget);
  const restart = useStore((s) => s.restartBudget);
  const status = useBudget();
  const { pacing, handoff } = budget;
  const weekly = pacing.weekly ?? budget.amount;
  const cheap = useMemo(
    () =>
      connectedProviders(providers).flatMap((p) =>
        modelListFor(kindOf(p), providers[p])
          .filter((m) => isAffordable(priceFor(m.id, providers[p]?.livePrices), budget))
          .map((m) => ({ p, id: m.id, label: `${formatModelDisplayName(m.id)} (${shortOf(p, providers[p])}, ${formatPrice(priceFor(m.id, providers[p]?.livePrices))})` }))
      ),
    [providers, budget]
  );
  const to = handoff.to ? `${handoff.to.provider}\n${handoff.to.model}` : "";
  return (
    <div className="space-y-6 p-6">
      <Lifetime />
      <Row title="Budget" desc="How much you want to spend on AI requests. Spark adds up what each one costs from the model's price; it never looks at your bank or provider account.">
        <NumberInput label="Budget in dollars" prefix="$" value={budget.amount} placeholder="No limit" onCommit={(v) => set({ amount: v })} />
      </Row>
      {status.limits.length > 0 && (
        <div className="!-mt-1 space-y-4 border-b border-line pb-5">
          {status.limits.map((l) => (
            <Meter key={l.id} l={l} />
          ))}
          <div className="flex items-center justify-between gap-4">
            <p className="max-w-md text-[12px] text-faint">You're told at 75%. The last 1% is kept back, so that at 100% Spark can finish its step and pause instead of stopping mid-sentence.</p>
            <Button onClick={restart} title="Count spending from zero again">
              Start over
            </Button>
          </div>
          {spend.since > 0 && <p className="!mt-1 text-[11.5px] text-dim">Counted since {new Date(spend.since).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}.</p>}
        </div>
      )}

      <Row
        title="Dynamic Usage Pacing"
        desc={
          weekly
            ? `Spreads ${money(weekly)} over 7 days: at most ${money(pacing.perWindow ?? weekly / 7)} in any ${pacing.hours} hours, so a week's money can't go on the first day.`
            : "Spreads a weekly amount over 7 days, so it can't all go on the first day. Enter a budget above, or a weekly amount below."
        }
      >
        <Toggle checked={pacing.on} onChange={(on) => set({ pacing: { ...pacing, on } })} label="Dynamic Usage Pacing" />
      </Row>
      {pacing.on && (
        <div className="!-mt-1 grid grid-cols-3 gap-4 border-b border-line pb-5">
          <label className="text-[12px] text-faint">
            <span className="mb-1.5 block">For 7 days</span>
            <NumberInput label="Weekly amount in dollars" prefix="$" value={pacing.weekly} placeholder={budget.amount ? String(budget.amount) : "100"} onCommit={(v) => set({ pacing: { ...pacing, weekly: v } })} />
          </label>
          <label className="text-[12px] text-faint">
            <span className="mb-1.5 block">Short window</span>
            <NumberInput label="Short window in hours" suffix="hours" value={pacing.hours} onCommit={(v) => set({ pacing: { ...pacing, hours: v ?? 5 } })} />
          </label>
          <label className="text-[12px] text-faint">
            <span className="mb-1.5 block">For one window</span>
            <NumberInput label="Amount for one window in dollars" prefix="$" value={pacing.perWindow} placeholder={weekly ? (weekly / 7).toFixed(2) : "14.28"} onCommit={(v) => set({ pacing: { ...pacing, perWindow: v } })} />
          </label>
        </div>
      )}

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
            <select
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
            </select>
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
