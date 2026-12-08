import { useMemo, useState } from "react";
import { formatUsd } from "@/core/pricing";
import { labelOf, formatModelDisplayName } from "@/core/providers";
import type { LedgerEntry, Mode } from "@/core/types";
import { useStore } from "@/state/store";
import { IconDownload } from "./icons";
import { Button, formatDuration, formatTokens, Modal, Segmented } from "./primitives";

type Range = "today" | "7d" | "30d" | "all";
const RANGE_MS: Record<Range, number> = { today: 0, "7d": 7 * 864e5, "30d": 30 * 864e5, all: Infinity };

export function UsageModal() {
  const open = useStore((s) => s.modal === "usage");
  const setModal = useStore((s) => s.setModal);
  const ledger = useStore((s) => s.ledger);
  const providers = useStore((s) => s.settings.providers);
  const [range, setRange] = useState<Range>("7d");

  const rows = useMemo(() => {
    const now = Date.now();
    const since = range === "today" ? new Date().setHours(0, 0, 0, 0) : now - RANGE_MS[range];
    return ledger.filter((e) => e.at >= since);
  }, [ledger, range]);

  const stats = useMemo(() => {
    const priced = rows.filter((r) => r.cost != null);
    const spend = priced.reduce((n, r) => n + (r.cost ?? 0), 0);
    const activeMs = priced.reduce((n, r) => n + r.activeMs, 0);
    const savings = rows.reduce((n, r) => n + (r.savings ?? 0), 0);
    const tokens = rows.reduce((n, r) => n + r.usage.input + r.usage.cacheRead + r.usage.cacheWrite + r.usage.output, 0);
    const cached = rows.reduce((n, r) => n + r.usage.cacheRead, 0);
    const promptTotal = rows.reduce((n, r) => n + r.usage.input + r.usage.cacheRead + r.usage.cacheWrite, 0);
    return {
      anyPriced: priced.length > 0,
      spend,
      burn: activeMs > 0 ? spend / (activeMs / 60000) : null,
      savings,
      tokens,
      hitRate: promptTotal ? cached / promptTotal : 0,
      unpriced: rows.length - priced.length,
      activeMs: rows.reduce((n, r) => n + r.activeMs, 0),
    };
  }, [rows]);

  const byMode = useMemo(() => group(rows, (r) => r.mode), [rows]);
  const byModel = useMemo(() => group(rows, (r) => r.model), [rows]);

  return (
    <Modal open={open} onClose={() => setModal(null)} title="API usage & cost" subtitle="Computed locally from provider-reported tokens and the bundled price table." width="max-w-5xl">
      <div className="p-6">
        <div className="mb-5 flex items-center justify-between gap-3">
          <Segmented<Range>
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              { value: "today", label: "Today" },
              { value: "7d", label: "7 days" },
              { value: "30d", label: "30 days" },
              { value: "all", label: "All" },
            ]}
          />
          <Button size="sm" variant="ghost" disabled={!rows.length} onClick={() => exportCsv(rows)}>
            <IconDownload size={13} /> CSV
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line md:grid-cols-4">
          <Kpi label="Total spend" value={stats.anyPriced ? formatUsd(stats.spend) : "N/A"} sub={stats.unpriced ? `${stats.unpriced} task(s) unpriced (N/A)` : `${rows.length} tasks`} />
          <Kpi label="Burn rate" value={stats.burn == null ? "—" : `${formatUsd(stats.burn)}/min`} sub={`${formatDuration(stats.activeMs)} of active AI work`} />
          <Kpi label="Cache savings" value={stats.anyPriced ? formatUsd(stats.savings) : "N/A"} sub={`${Math.round(stats.hitRate * 100)}% of prompt tokens cached`} />
          <Kpi label="Tokens" value={formatTokens(stats.tokens)} sub="in + out, all tasks" />
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <Breakdown title="By mode" rows={byMode} label={(k) => modeLabel(k as Mode)} />
          <Breakdown title="By model" rows={byModel} label={(k) => formatModelDisplayName(k)} />
        </div>

        <h3 className="mb-2 mt-7 text-[12px] font-medium uppercase tracking-wider text-dim">Task ledger</h3>
        {rows.length === 0 ? (
          <div className="rounded-xl border border-line py-10 text-center text-[12.5px] text-faint">No tasks in this range yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px] tabular-nums">
              <thead>
                <tr className="border-b border-line text-left text-[11.5px] text-faint">
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="py-2 pr-3 font-medium">Task</th>
                  <th className="py-2 pr-3 font-medium">Mode</th>
                  <th className="py-2 pr-3 font-medium">Model</th>
                  <th className="py-2 pr-3 text-right font-medium">In</th>
                  <th className="py-2 pr-3 text-right font-medium">Out</th>
                  <th className="py-2 pr-3 text-right font-medium">Cached</th>
                  <th className="py-2 pr-3 text-right font-medium">Time</th>
                  <th className="py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 300).map((r) => (
                  <tr key={r.id} className="border-b border-line/60 text-muted hover:bg-hover/40">
                    <td className="py-2 pr-3 whitespace-nowrap text-faint">{new Date(r.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                    <td className="max-w-[220px] truncate py-2 pr-3 text-fg">{r.title}</td>
                    <td className="py-2 pr-3">{modeLabel(r.mode)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap" title={`${labelOf(r.provider, providers[r.provider])} · ${r.model}`}>
                      {formatModelDisplayName(r.model)}
                    </td>
                    <td className="py-2 pr-3 text-right">{formatTokens(r.usage.input + r.usage.cacheRead + r.usage.cacheWrite)}</td>
                    <td className="py-2 pr-3 text-right">{formatTokens(r.usage.output)}</td>
                    <td className="py-2 pr-3 text-right">{formatTokens(r.usage.cacheRead)}</td>
                    <td className="py-2 pr-3 text-right">{formatDuration(r.activeMs)}</td>
                    <td className="py-2 text-right text-fg">{formatUsd(r.cost, { free: r.cost === 0 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-surface px-4 py-3.5">
      <div className="text-[11.5px] text-faint">{label}</div>
      <div className="mt-1 text-[20px] font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-dim">{sub}</div>
    </div>
  );
}

interface Group {
  key: string;
  cost: number;
  unpriced: number;
  tokens: number;
  count: number;
}

function group(rows: LedgerEntry[], keyOf: (r: LedgerEntry) => string): Group[] {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const k = keyOf(r);
    const g = m.get(k) ?? { key: k, cost: 0, unpriced: 0, tokens: 0, count: 0 };
    if (r.cost == null) g.unpriced++;
    else g.cost += r.cost;
    g.tokens += r.usage.input + r.usage.cacheRead + r.usage.cacheWrite + r.usage.output;
    g.count++;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
}

function Breakdown({ title, rows, label }: { title: string; rows: Group[]; label: (k: string) => string }) {
  const max = Math.max(...rows.map((r) => r.cost), 0);
  const maxTok = Math.max(...rows.map((r) => r.tokens), 1);
  return (
    <div>
      <h3 className="mb-3 text-[12px] font-medium uppercase tracking-wider text-dim">{title}</h3>
      {rows.length === 0 ? (
        <div className="text-[12.5px] text-faint">—</div>
      ) : (
        <ul className="space-y-2.5">
          {rows.slice(0, 8).map((r) => {
            const pct = max > 0 ? (r.cost / max) * 100 : (r.tokens / maxTok) * 100;
            return (
              <li key={r.key}>
                <div className="mb-1 flex items-baseline justify-between gap-3 text-[12.5px]">
                  <span className="truncate text-muted">{label(r.key)}</span>
                  <span className="flex-none tabular-nums text-fg">
                    {r.cost > 0 || !r.unpriced ? formatUsd(r.cost) : "N/A"}
                    <span className="ml-2 text-dim">{r.count}×</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-tint/5">
                  <div className="h-full rounded-full bg-muted transition-all" style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const modeLabel = (m: Mode) => ({ code: "Code", cowork: "Cowork", chat: "Chat" })[m] ?? m;

function exportCsv(rows: LedgerEntry[]) {
  const head = ["time", "task", "mode", "provider", "model", "input", "output", "cache_read", "cache_write", "active_ms", "cost_usd"];
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [new Date(r.at).toISOString(), r.title, r.mode, r.provider, r.model, r.usage.input, r.usage.output, r.usage.cacheRead, r.usage.cacheWrite, Math.round(r.activeMs), r.cost ?? "N/A"].map(esc).join(",")
  );
  const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "spark-usage.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
