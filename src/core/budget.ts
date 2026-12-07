/* ============================================================
   The user's own budget (Settings → Usage & Budget).

   Nothing here asks a provider for a balance: the user types an amount, and
   Spark counts what its requests cost from the token prices.

   Up to three limits can apply at once:
     budget   the whole amount
     week     Dynamic Usage Pacing: what may be spent in any 7 days
     window   Dynamic Usage Pacing: a day's share of that, in any 5 hours

   The last 1% of a limit (at least a cent) is kept back, so work can end between
   two steps instead of in the middle of an answer: 99% spent shows as 100%.
   ============================================================ */

import type { Price } from "./pricing";

export interface BudgetSettings {
  /** USD; null = no budget */
  amount: number | null;
  pacing: {
    on: boolean;
    /** USD for 7 days; null = the budget's amount */
    weekly: number | null;
    /** length of the short window */
    hours: number;
    /** USD for one short window; null = a seventh of the week */
    perWindow: number | null;
  };
  handoff: {
    on: boolean;
    /** % left at which an expensive model wraps up */
    below: number;
    /** a model is expensive above these prices (USD per million tokens) */
    maxIn: number;
    maxOut: number;
    /** who takes over; null = the best cheap model that's set up */
    to: { provider: string; model: string } | null;
  };
}

export const DEFAULT_BUDGET: BudgetSettings = {
  amount: null,
  pacing: { on: false, weekly: null, hours: 5, perWindow: null },
  handoff: { on: true, below: 10, maxIn: 2, maxOut: 4, to: null },
};

const usd = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null);
const within = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

export function normalizeBudget(raw: unknown): BudgetSettings {
  const b = (raw && typeof raw === "object" ? raw : {}) as Partial<BudgetSettings>;
  const p = b.pacing ?? DEFAULT_BUDGET.pacing;
  const h = b.handoff ?? DEFAULT_BUDGET.handoff;
  return {
    amount: usd(b.amount),
    pacing: { on: p.on === true, weekly: usd(p.weekly), hours: within(p.hours, 1, 24, 5), perWindow: usd(p.perWindow) },
    handoff: {
      on: h.on !== false,
      below: within(h.below, 1, 50, 10),
      maxIn: within(h.maxIn, 0, 1000, 2),
      maxOut: within(h.maxOut, 0, 1000, 4),
      to: h.to && typeof h.to.provider === "string" && typeof h.to.model === "string" && h.to.model ? { provider: h.to.provider, model: h.to.model } : null,
    },
  };
}

/* ---------------- what was spent ---------------- */

export interface Spend {
  /** since the budget was set or started over */
  total: number;
  since: number;
  /** [when, USD], the last 8 days */
  log: [number, number][];
  /** the highest notice given for each limit */
  told: Partial<Record<LimitId, 75 | 100>>;
}

export const NO_SPEND: Spend = { total: 0, since: 0, log: [], told: {} };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function normalizeSpend(raw: unknown): Spend {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Spend>;
  return {
    total: typeof s.total === "number" && s.total >= 0 ? s.total : 0,
    since: typeof s.since === "number" ? s.since : 0,
    log: Array.isArray(s.log) ? s.log.filter((e): e is [number, number] => Array.isArray(e) && typeof e[0] === "number" && typeof e[1] === "number") : [],
    told: s.told && typeof s.told === "object" ? s.told : {},
  };
}

export function addSpend(s: Spend, cost: number, now: number): Spend {
  if (!(cost > 0)) return s;
  const log = s.log.filter(([t]) => t > now - 8 * DAY);
  const last = log[log.length - 1];
  // a minute's requests are one entry
  if (last && now - last[0] < 60_000) log[log.length - 1] = [last[0], last[1] + cost];
  else log.push([now, cost]);
  return { ...s, total: s.total + cost, log };
}

const spentIn = (s: Spend, ms: number, now: number) => s.log.reduce((n, [t, c]) => (t > now - ms ? n + c : n), 0);

/* ---------------- where that leaves the user ---------------- */

export type LimitId = "budget" | "week" | "window";

export interface Limit {
  id: LimitId;
  label: string;
  /** USD */
  limit: number;
  used: number;
  left: number;
  /** 0–100, with the last 1% already counted as used */
  percent: number;
  full: boolean;
  /** when part of a window's spend stops counting */
  eases: number | null;
}

export interface BudgetStatus {
  limits: Limit[];
  /** the one that will be reached first */
  tight: Limit | null;
  level: "ok" | "warn" | "high";
  full: boolean;
}

const limitOf = (id: LimitId, label: string, limit: number, used: number, eases: number | null): Limit => {
  const usable = Math.max(0, limit - Math.max(limit * 0.01, 0.01));
  const percent = usable > 0 ? Math.min(100, (used / usable) * 100) : 100;
  const full = used >= usable - 1e-9;
  return { id, label, limit, used, left: Math.max(0, usable - used), percent: full ? 100 : Math.min(percent, 99.9), full, eases };
};

/** `live` = what the request in flight has cost so far */
export function budgetStatus(b: BudgetSettings, spend: Spend, now: number, live = 0): BudgetStatus {
  const limits: Limit[] = [];
  if (b.amount != null) limits.push(limitOf("budget", "Budget", b.amount, spend.total + live, null));
  const weekly = b.pacing.weekly ?? b.amount;
  if (b.pacing.on && weekly != null) {
    const eases = (ms: number) => {
      const first = spend.log.find(([t]) => t > now - ms);
      return first ? first[0] + ms : null;
    };
    const span = b.pacing.hours * HOUR;
    limits.push(limitOf("window", `${b.pacing.hours} hours`, b.pacing.perWindow ?? weekly / 7, spentIn(spend, span, now) + live, eases(span)));
    limits.push(limitOf("week", "7 days", weekly, spentIn(spend, 7 * DAY, now) + live, eases(7 * DAY)));
  }
  const tight = limits.reduce<Limit | null>((a, l) => (!a || l.percent > a.percent || (l.percent === a.percent && l.left < a.left) ? l : a), null);
  return { limits, tight, level: !tight || tight.percent < 75 ? "ok" : tight.percent <= 90 ? "warn" : "high", full: !!tight?.full };
}

/** spent past the limit itself, not just into the part that's kept back */
export const overspent = (s: BudgetStatus): boolean => s.limits.some((l) => l.used >= l.limit);

/** worth handing over: strictly above either price */
export const isExpensive = (p: Price | null, b: BudgetSettings): boolean => !!p && (p.in > b.handoff.maxIn || p.out > b.handoff.maxOut);

/** may take over: known to cost no more than that */
export const isAffordable = (p: Price | null, b: BudgetSettings): boolean => !!p && p.in <= b.handoff.maxIn && p.out <= b.handoff.maxOut;

/** time for an expensive model to wrap up? */
export const runningLow = (s: BudgetStatus, b: BudgetSettings): boolean => !!s.tight && 100 - s.tight.percent < b.handoff.below;

/* ---------------- handing over ---------------- */

export interface Handoff {
  done: string[];
  files: string[];
  remaining: string[];
  notes?: string;
}

export const lowNote = (limit: Limit, next: string | null, money: (n: number) => string): string =>
  [
    `Usage is critically low: ${money(limit.left)} is left (${(100 - limit.percent).toFixed(0)}% of the user's ${limit.id === "budget" ? "budget" : `${limit.label} limit`}).`,
    "Wrap up now: finish the one small step you're in and leave every file in a working state. Start nothing new.",
    next
      ? `If the task is then finished, say so and stop. If it isn't, call hand_off with what's done, the files you changed and what remains: ${next}, a cheaper model, takes over right away.`
      : "Then stop and tell the user what is done and what remains.",
  ].join(" ");

export function handoffMessage(h: Handoff, request: string, from: string): string {
  const list = (title: string, items: string[]) => (items.length ? `${title}:\n${items.map((x) => `- ${x}`).join("\n")}` : "");
  return [
    `[Handoff — not written by the user] ${from} was working on this task and stopped because the user's usage is nearly spent. You take over. Carry on from here without starting over, and be economical.`,
    request && `The user's request:\n${request}`,
    list("Done", h.done),
    list("Files changed", h.files),
    list("Remaining", h.remaining),
    h.notes && `Notes:\n${h.notes}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
