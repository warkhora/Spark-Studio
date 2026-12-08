import { formatUsd } from "@/core/pricing";
import { formatModelDisplayName, shortOf } from "@/core/providers";
import { selectModel, useSessionDisk, useStore } from "@/state/store";
import { IconFolder } from "./icons";
import { TerminalButton } from "./terminal/TerminalPanel";
import { cx, formatDuration, formatTokens } from "./primitives";

/** Bottom telemetry bar — samples the live meter on a worker tick. */
export function Hud() {
  const hud = useStore((s) => s.hud);
  const hidden = useStore((s) => s.hidden);
  const provider = useStore((s) => s.settings.provider);
  const cfg = useStore((s) => s.settings.providers[s.settings.provider]);
  const model = useStore(selectModel);
  const disk = useSessionDisk();
  const setModal = useStore((s) => s.setModal);
  const connected = !!(cfg?.apiKey || (provider.startsWith("custom:") && cfg?.baseUrl));
  const active = hud.active;
  const hasData = active || hud.input + hud.output > 0;

  const cost = !hud.priced ? "N/A" : hud.free ? "Free" : formatUsd(hud.cost ?? null);

  return (
    <footer className="flex h-8 flex-none items-center gap-4 border-t border-line bg-surface px-3 text-[11.5px] text-faint tabular-nums overflow-hidden whitespace-nowrap">
      <button onClick={() => setModal("settings", "providers")} className="flex items-center gap-1.5 hover:text-muted">
        <span className={cx("size-1.5 rounded-full", connected ? "bg-ok" : "bg-dim")} />
        <span>{shortOf(provider, cfg)}</span>
        <span className="text-dim">/</span>
        <span className="text-muted">{model ? formatModelDisplayName(model) : "no model"}</span>
      </button>

      {hasData && (
        <>
          <Sep />
          <Metric label="In" value={formatTokens(hud.input + hud.cached)} />
          <Metric label="Out" value={formatTokens(hud.output)} />
          <span title="Prompt-cache hits this task, and what they saved vs. full input price">
            <Metric label="Cached" value={formatTokens(hud.cached)} />
            {hud.cached > 0 && hud.savings != null && hud.savings > 0 && <span className="text-ok/80"> −{formatUsd(hud.savings)}</span>}
          </span>
          <Metric label="t/s" value={hud.tps != null ? hud.tps.toFixed(hud.tps < 10 ? 1 : 0) : "—"} />
          <button onClick={() => setModal("usage")} className="hover:text-muted" title={hud.priced ? "Task cost" : "No verified price for this model"}>
            <Metric label="Cost" value={cost} />
          </button>
          <Metric label="Time" value={formatDuration(hud.elapsedMs)} />
        </>
      )}

      <div className="flex-1" />

      {active && (
        <span className="flex items-center gap-1.5 text-muted">
          <span className="size-1.5 rounded-full bg-spark pulse-dot" />
          {hidden ? "Working in background…" : hud.label || "Working…"}
        </span>
      )}

      <TerminalButton />

      {disk.connected && (
        <span className="flex items-center gap-1.5">
          <IconFolder size={12} />
          {disk.name}
          {disk.syncing > 0 ? <span className="text-muted">· syncing {disk.syncing}</span> : <span className="text-ok/80">· synced</span>}
        </span>
      )}
    </footer>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <span className="text-dim">{label}</span> <span className="text-muted">{value}</span>
    </span>
  );
}

const Sep = () => <span className="h-3 w-px bg-line-strong" />;
