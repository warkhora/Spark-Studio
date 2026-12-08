/* Everything ever spent: one row for each place it was used in and model. Unlike the usage ledger,
   it only ever grows, and it isn't cleared with it.

   Each computer counts for itself; the account's total is the sum of its computers. Two computers
   writing to one total would overwrite each other. */

import { asMode, type LedgerEntry, type Mode, type Usage } from "./types";

export interface LifetimeRow {
  /** "code", "chat", "cowork", or "buddy:<session id>" */
  where: string;
  model: string;
  /** USD */
  cost: number;
  /** prompt tokens, cached ones included */
  in: number;
  out: number;
  requests: number;
  /** of them, those without a known price */
  unpriced: number;
}

export interface Lifetime {
  since: number;
  rows: LifetimeRow[];
  /** what each SparkBuddy is called; they outlive the SparkBuddy */
  names: Record<string, { name: string; icon: string }>;
}

export const noLifetime = (since = Date.now()): Lifetime => ({ since, rows: [], names: {} });

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

export function normalizeLifetime(raw: unknown): Lifetime {
  const l = (raw && typeof raw === "object" ? raw : {}) as Partial<Lifetime>;
  const names: Lifetime["names"] = {};
  for (const [id, n] of Object.entries(l.names ?? {})) if (typeof n?.name === "string") names[id] = { name: n.name, icon: typeof n.icon === "string" ? n.icon : "" };
  return {
    since: num(l.since) || Date.now(),
    rows: (Array.isArray(l.rows) ? l.rows : [])
      .filter((r) => r && typeof r.where === "string" && typeof r.model === "string")
      .map((r) => ({ where: r.where, model: r.model, cost: num(r.cost), in: num(r.in), out: num(r.out), requests: num(r.requests), unpriced: num(r.unpriced) })),
    names,
  };
}

export const buddyPlace = (sessionId: string) => `buddy:${sessionId}`;

export function addUse(l: Lifetime, use: { where: string; model: string; usage: Usage; cost: number | null; requests?: number; name?: { name: string; icon: string } }): Lifetime {
  const { where, model, usage: u, cost, requests = 1 } = use;
  const more = { where, model, cost: num(cost), in: u.input + u.cacheRead + u.cacheWrite, out: u.output, requests, unpriced: cost == null ? requests : 0 };
  return addAll({ ...l, names: use.name && where.startsWith("buddy:") ? { ...l.names, [where.slice(6)]: use.name } : l.names }, [more]);
}

function addAll(l: Lifetime, more: LifetimeRow[]): Lifetime {
  const rows = new Map(l.rows.map((r) => [`${r.where}\n${r.model}`, r]));
  for (const m of more) {
    const k = `${m.where}\n${m.model}`;
    const r = rows.get(k);
    rows.set(k, r ? { ...r, cost: r.cost + m.cost, in: r.in + m.in, out: r.out + m.out, requests: r.requests + m.requests, unpriced: r.unpriced + m.unpriced } : m);
  }
  return { ...l, rows: [...rows.values()] };
}

export const merge = (list: Lifetime[]): Lifetime => list.reduce((a, b) => addAll({ since: Math.min(a.since, b.since), rows: a.rows, names: { ...a.names, ...b.names } }, b.rows), { since: list[0]?.since ?? Date.now(), rows: [], names: {} } as Lifetime);

/** the first time: what the usage ledger remembers */
export function fromLedger(ledger: LedgerEntry[], buddyOf: (sessionId: string) => { name: string; icon: string } | undefined): Lifetime {
  let l = noLifetime(ledger.reduce((t, e) => Math.min(t, e.at), Date.now()));
  for (const e of ledger) {
    const name = buddyOf(e.sessionId);
    l = addUse(l, { where: name ? buddyPlace(e.sessionId) : asMode(e.mode), model: e.model, usage: e.usage, cost: e.cost, requests: Math.max(1, e.steps), name });
  }
  return l;
}

/* ---------------- what to show ---------------- */

export interface Share {
  id: string;
  cost: number;
  in: number;
  out: number;
  requests: number;
  unpriced: number;
}

export interface LifetimeSummary extends Share {
  since: number;
  /** most used first: by money, then by requests */
  models: Share[];
  /** "code", "chat", "cowork" and "buddy" */
  modes: Share[];
  buddies: (Share & { name: string; icon: string })[];
}

function group(rows: LifetimeRow[], idOf: (r: LifetimeRow) => string): Share[] {
  const m = new Map<string, Share>();
  for (const r of rows) {
    const id = idOf(r);
    const g = m.get(id) ?? { id, cost: 0, in: 0, out: 0, requests: 0, unpriced: 0 };
    m.set(id, { id, cost: g.cost + r.cost, in: g.in + r.in, out: g.out + r.out, requests: g.requests + r.requests, unpriced: g.unpriced + r.unpriced });
  }
  return [...m.values()].sort((a, b) => b.cost - a.cost || b.requests - a.requests);
}

export function summarize(l: Lifetime): LifetimeSummary {
  const total = group(l.rows, () => "all")[0] ?? { id: "all", cost: 0, in: 0, out: 0, requests: 0, unpriced: 0 };
  const isBuddy = (r: LifetimeRow) => r.where.startsWith("buddy:");
  return {
    ...total,
    since: l.since,
    models: group(l.rows, (r) => r.model),
    modes: group(l.rows, (r) => (isBuddy(r) ? "buddy" : asMode(r.where as Mode, "chat"))),
    buddies: group(l.rows.filter(isBuddy), (r) => r.where.slice(6)).map((s) => ({ ...s, name: l.names[s.id]?.name || "SparkBuddy", icon: l.names[s.id]?.icon ?? "" })),
  };
}

export const totalCost = (l: Lifetime) => l.rows.reduce((n, r) => n + r.cost, 0);
export const totalRequests = (l: Lifetime) => l.rows.reduce((n, r) => n + r.requests, 0);
