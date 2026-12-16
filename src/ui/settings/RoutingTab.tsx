/* Settings → Models & Routing: a planner, a builder and a fast model, each doing what it's best at. */

import { useMemo } from "react";
import { formatModelDisplayName, kindOf, shortOf, type ProviderKey } from "@/core/providers";
import { priceOf, formatPrice } from "@/core/pricing";
import { routeTable, TIER_INFO, TIERS, type RouteSlot, type Tier } from "@/core/routing";
import { selectModel, useStore } from "@/state/store";
import { ModelSlotPill } from "../ComposerExtras";
import { cx, Toggle } from "../primitives";
import { Row } from "./parts";

const TIER_TINT: Record<Tier, string> = {
  planner: "from-violet-500/80 to-fuchsia-500/70",
  coder: "from-sky-500/80 to-cyan-400/70",
  tool: "from-emerald-500/80 to-lime-400/70",
};

export function RoutingTab() {
  const routing = useStore((s) => s.settings.routing);
  const providers = useStore((s) => s.settings.providers);
  const active = useStore((s) => s.settings.provider);
  const model = useStore(selectModel);
  const update = useStore((s) => s.updateSettings);
  const set = (patch: Partial<typeof routing>) => update({ routing: { ...routing, ...patch } });
  const ready = (k: ProviderKey) => {
    const c = providers[k];
    return !!c && (kindOf(k) === "custom" ? !!c.baseUrl?.trim() : !!c.apiKey?.trim());
  };
  const table = useMemo(() => routeTable(routing, providers, ready, { provider: active, model }), [routing, providers, active, model]); // eslint-disable-line react-hooks/exhaustive-deps
  const connected = Object.keys(providers).some(ready);

  return (
    <div className="space-y-5 p-6">
      <div>
        <div className="text-[13.5px] font-medium">3-tier model routing</div>
        <p className="mt-1 text-[12px] leading-relaxed text-faint">
          Three models share the work. The most capable one plans, a balanced one builds from its blueprint, and the fastest one does the quick steps. The expensive model only does the part that needs it, so the same work uses far less of your quota.
        </p>
      </div>

      <Row title="Route by tier" desc="Off: the model picked in the message box does everything, as before. A SparkBuddy with its own model keeps it.">
        <Toggle checked={routing.enabled} onChange={(v) => set({ enabled: v })} label="Route by tier" />
      </Row>

      <Row
        title="Auto-Optimize (Save ~50% Quota)"
        desc={connected ? "Picks the best planner, builder and fast model from the providers you've connected, and picks again when you connect another." : "Connect a provider in Providers first."}
      >
        <Toggle checked={routing.auto} onChange={(v) => set({ auto: v, ...(v ? {} : { planner: table.planner, coder: table.coder, tool: table.tool }), enabled: v ? true : routing.enabled })} label="Auto-Optimize" />
      </Row>

      <div className={cx("space-y-2.5 transition-opacity", !routing.enabled && "opacity-55")}>
        {TIERS.map((tier, i) => (
          <TierCard
            key={tier}
            tier={tier}
            n={i + 1}
            slot={routing.auto ? table[tier] : routing[tier].model ? routing[tier] : table[tier]}
            fallback={!routing.auto && !routing[tier].model}
            auto={routing.auto}
            onChange={(v) => set({ [tier]: v, auto: false })}
            providerName={shortOf(table[tier].provider, providers[table[tier].provider])}
            price={formatPrice(priceOf(providers[table[tier].provider], table[tier].model))}
          />
        ))}
      </div>

      <Row title="Planner writes a blueprint first" desc="Before a Code or Cowork task of more than a sentence, the planner writes a short plan for the builder to follow. Off: the builder plans for itself.">
        <Toggle checked={routing.plannerPass} onChange={(v) => set({ plannerPass: v })} label="Planner blueprint" />
      </Row>

      <p className="text-[11.5px] leading-relaxed text-faint">
        Where each tier is used. Planner: the blueprint at the start of a task. Coder / Builder: the agent in Chat, Code and Cowork, sites, 3D scenes, documents and slides. Tool & fast action: subagent research and searches, Ghosthand's mouse and keyboard steps, the Spark Docs quick actions (grammar, rewrite, translate) and SpeedMail summaries.
      </p>
    </div>
  );
}

function TierCard({ tier, n, slot, fallback, auto, onChange, providerName, price }: { tier: Tier; n: number; slot: RouteSlot; fallback: boolean; auto: boolean; onChange: (v: RouteSlot) => void; providerName: string; price: string }) {
  const info = TIER_INFO[tier];
  return (
    <div className="flex items-center gap-3.5 rounded-xl border border-line bg-raised/40 p-3.5">
      <div className={cx("grid size-9 flex-none place-items-center rounded-full bg-gradient-to-br text-[13px] font-bold text-white shadow-sm", TIER_TINT[tier])}>{n}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-[13.5px] font-medium">{info.title}</span>
          <span className="text-[11px] text-faint">{info.example}</span>
        </div>
        <div className="mt-0.5 text-[11.5px] leading-snug text-faint">{info.blurb}</div>
        <div className="mt-1 text-[11px] text-dim">
          {slot.model ? `${providerName} · ${formatModelDisplayName(slot.model)}${price ? ` · ${price}` : ""}` : "No model yet"}
          {auto ? " · picked by Auto-Optimize" : fallback ? " · same as the builder until you pick one" : ""}
        </div>
      </div>
      <ModelSlotPill label={`${info.title} model`} value={slot} onChange={onChange} below wide />
    </div>
  );
}
