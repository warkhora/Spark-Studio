/* ============================================================
   The user's own budget (Settings → Usage & Budget).

   Nothing here asks a provider for a balance: the user picks a monthly amount of
   API credit ($0, the Free tier, up to $100,000), and Spark counts what its
   requests cost from the token prices, to $0.0001.

   Three windows come out of that amount, each resetting on its own:
     month    the calendar month
     week     the monthly amount ÷ 4.33, for 7 days at a time
     window   a seventh of the week, for 12 hours at a time

   These are soft caps. At 100% of the week or the 12 hours Spark finishes the
   step it's on and pauses; "Continue anyway" lifts the cap until that window
   resets, and the bar then shows how far past the target it went (118% used).
   ============================================================ */

import type { Price } from "./pricing";

export interface BudgetSettings {
  /** USD of API credit a month; 0 = the Free tier (only free models), null = no budget */
  monthly: number | null;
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

export const MAX_MONTHLY = 100_000;
export const WEEKS_A_MONTH = 4.33;
export const BUDGET_PRESETS = [0, 5, 20, 100, 200];

export const DEFAULT_BUDGET: BudgetSettings = {
  monthly: null,
  handoff: { on: true, below: 10, maxIn: 2, maxOut: 4, to: null },
};

const within = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const monthlyOf = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(MAX_MONTHLY, Math.round(v * 100) / 100) : null);

export function normalizeBudget(raw: unknown): BudgetSettings {
  const b = (raw && typeof raw === "object" ? raw : {}) as Partial<BudgetSettings> & { amount?: unknown; pacing?: { weekly?: unknown; on?: unknown } };
  const h = b.handoff ?? DEFAULT_BUDGET.handoff;
  // before 7.1 there was one amount, and an optional weekly one
  const legacy = b.monthly === undefined ? (monthlyOf(b.amount) ?? (b.pacing?.on === true && typeof b.pacing.weekly === "number" ? monthlyOf(b.pacing.weekly * WEEKS_A_MONTH) : null)) : null;
  return {
    monthly: b.monthly === undefined ? legacy : monthlyOf(b.monthly),
    handoff: {
      on: h.on !== false,
      below: within(h.below, 1, 50, 10),
      maxIn: within(h.maxIn, 0, 1000, 2),
      maxOut: within(h.maxOut, 0, 1000, 4),
      to: h.to && typeof h.to.provider === "string" && typeof h.to.model === "string" && h.to.model ? { provider: h.to.provider, model: h.to.model } : null,
    },
  };
}

export const weeklyOf = (monthly: number) => monthly / WEEKS_A_MONTH;
export const windowOf = (monthly: number) => weeklyOf(monthly) / 7;

/* ---------------- what was spent ---------------- */

export type LimitId = "month" | "week" | "window";

export interface Spend {
  /** since the budget was set or started over */
  total: number;
  since: number;
  /** where the 12-hour and weekly windows are counted from */
  anchor: number;
  /** this calendar month ("2026-12") and what it has cost */
  month: { key: string; total: number };
  /** [when, USD], the last 8 days */
  log: [number, number][];
  /** the highest notice given for each window, by the window's start */
  told: Partial<Record<LimitId, { start: number; at: 75 | 100 }>>;
  /** "Continue anyway": the window (by its start) whose cap is lifted */
  over: Partial<Record<LimitId, number>>;
}

export const NO_SPEND: Spend = { total: 0, since: 0, anchor: 0, month: { key: "", total: 0 }, log: [], told: {}, over: {} };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const WINDOW_MS = 12 * HOUR;
export const WEEK_MS = 7 * DAY;

export const monthKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthStart = (t: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
};
const nextMonth = (t: number) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function normalizeSpend(raw: unknown): Spend {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<Spend> & { told?: unknown; over?: unknown };
  const log = Array.isArray(s.log) ? s.log.filter((e): e is [number, number] => Array.isArray(e) && typeof e[0] === "number" && typeof e[1] === "number") : [];
  const since = num(s.since);
  const told: Spend["told"] = {};
  const over: Spend["over"] = {};
  for (const id of ["month", "week", "window"] as LimitId[]) {
    const t = (s.told as Record<string, unknown> | undefined)?.[id] as { start?: unknown; at?: unknown } | undefined;
    if (t && typeof t === "object" && typeof t.start === "number" && (t.at === 75 || t.at === 100)) told[id] = { start: t.start, at: t.at };
    const o = (s.over as Record<string, unknown> | undefined)?.[id];
    if (typeof o === "number") over[id] = o;
  }
  const month = s.month && typeof s.month === "object" && typeof s.month.key === "string" ? { key: s.month.key, total: Math.max(0, num(s.month.total)) } : { key: monthKey(Date.now()), total: log.reduce((n, [t, c]) => (t >= monthStart(Date.now()) ? n + c : n), 0) };
  return { total: Math.max(0, num(s.total)), since, anchor: num(s.anchor) || since || log[0]?.[0] || 0, month, log, told, over };
}

export function addSpend(s: Spend, cost: number, now: number): Spend {
  if (!(cost > 0)) return s;
  const log = s.log.filter(([t]) => t > now - 8 * DAY);
  const last = log[log.length - 1];
  // a minute's requests are one entry
  if (last && now - last[0] < 60_000) log[log.length - 1] = [last[0], last[1] + cost];
  else log.push([now, cost]);
  const key = monthKey(now);
  return { ...s, anchor: s.anchor || now, total: s.total + cost, month: { key, total: (s.month.key === key ? s.month.total : 0) + cost }, log };
}

const spentSince = (s: Spend, from: number) => s.log.reduce((n, [t, c]) => (t >= from ? n + c : n), 0);

/** where the window that holds `now` starts, counting whole spans from the anchor */
export function windowStart(anchor: number, span: number, now: number): number {
  const a = anchor || now;
  if (now < a) return a;
  return a + Math.floor((now - a) / span) * span;
}

/* ---------------- pacing ---------------- */

/** where use "should" be by now, 0–100: the marker on the bar */
export function paceMarker(id: LimitId, start: number, now: number): number | null {
  const e = Math.max(0, now - start);
  if (id === "window") {
    // half in the first six hours, then steadily to all of it at the reset
    if (e < 6 * HOUR) return 50;
    return Math.min(100, 50 + ((e - 6 * HOUR) / (6 * HOUR)) * 50);
  }
  if (id === "week") return (Math.min(7, Math.floor(e / DAY) + 1) * 100) / 7;
  return null;
}

/** "Friday afternoon", "this evening", "tomorrow morning" */
export function partOfDay(t: number, now: number): string {
  const d = new Date(t);
  const h = d.getHours();
  const part = h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
  const day0 = new Date(now);
  day0.setHours(0, 0, 0, 0);
  const days = Math.floor((t - day0.getTime()) / DAY);
  if (days <= 0) return part === "night" && h >= 21 ? "tonight" : `this ${part}`;
  if (days === 1) return `tomorrow ${part}`;
  return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${part}`;
}

export type PaceState = "headroom" | "on-track" | "ahead" | "runs-out" | "reached" | "over";

export interface Pace {
  state: PaceState;
  text: string;
  /** when the window is used up at the current burn rate */
  runsOut: number | null;
}

/* ---------------- where that leaves the user ---------------- */

export interface Limit {
  id: LimitId;
  label: string;
  /** USD */
  limit: number;
  used: number;
  left: number;
  /** 0 and up: past 100 once "Continue anyway" let it go further */
  percent: number;
  /** at or past the target */
  reached: boolean;
  /** "Continue anyway" was chosen for this window */
  overridden: boolean;
  /** reached and still in force: Spark pauses */
  full: boolean;
  start: number;
  /** when it starts again from zero */
  resets: number;
  /** the pacing marker, 0–100; null for the month */
  marker: number | null;
  pace: Pace;
}

export interface BudgetStatus {
  /** the monthly amount (0 = Free); null = no budget */
  monthly: number | null;
  /** 12 hours, week, month (only those that apply) */
  limits: Limit[];
  /** the one closest to its target */
  tight: Limit | null;
  level: "ok" | "warn" | "high";
  /** a cap is in force: Spark pauses before its next step */
  full: boolean;
  /** the headline above the bars */
  pace: Pace | null;
}

function paceOf(id: LimitId, limit: number, used: number, start: number, resets: number, marker: number | null, reached: boolean, overridden: boolean, now: number): Pace {
  if (overridden && reached) return { state: "over", text: "Past the target. Continuing because you chose to", runsOut: null };
  if (reached) return { state: "reached", text: id === "month" ? "This month's budget is used" : `The ${id === "week" ? "weekly" : "12-hour"} target is reached`, runsOut: now };
  const percent = limit > 0 ? (used / limit) * 100 : 0;
  const goal = marker ?? ((now - start) / Math.max(1, resets - start)) * 100;
  if (percent < goal / 2) return { state: "headroom", text: "Plenty of headroom", runsOut: null };
  if (percent <= goal) return { state: "on-track", text: "On track", runsOut: null };
  const elapsed = Math.max(60_000, now - start);
  const rate = used / elapsed;
  const runsOut = rate > 0 ? start + limit / rate : null;
  if (runsOut != null && runsOut < resets) return { state: "runs-out", text: `At this pace, runs out ${partOfDay(runsOut, now)}`, runsOut };
  return { state: "ahead", text: "Ahead of pace, but it lasts until the reset", runsOut: null };
}

function limitOf(id: LimitId, label: string, limit: number, used: number, start: number, resets: number, over: Spend["over"], now: number): Limit {
  // the Free tier has nothing to spend: any cost at all is past it
  const reached = limit > 0 ? used >= limit - 1e-9 : true;
  const overridden = over[id] === start;
  const percent = limit > 0 ? (used / limit) * 100 : used > 0 ? 100 : 0;
  const marker = paceMarker(id, start, now);
  return {
    id,
    label,
    limit,
    used,
    left: Math.max(0, limit - used),
    percent,
    reached,
    overridden,
    full: reached && !overridden,
    start,
    resets,
    marker,
    pace: paceOf(id, limit, used, start, resets, marker, reached, overridden, now),
  };
}

const RANK: Record<PaceState, number> = { headroom: 0, "on-track": 1, ahead: 2, over: 3, "runs-out": 4, reached: 5 };

/** `live` = what the request in flight has cost so far */
export function budgetStatus(b: BudgetSettings, spend: Spend, now: number, live = 0): BudgetStatus {
  if (b.monthly == null) return { monthly: null, limits: [], tight: null, level: "ok", full: false, pace: null };
  const m = b.monthly;
  const wStart = windowStart(spend.anchor, WINDOW_MS, now);
  const kStart = windowStart(spend.anchor, WEEK_MS, now);
  const mStart = monthStart(now);
  const monthUsed = (spend.month.key === monthKey(now) ? spend.month.total : 0) + live;
  const limits = [
    limitOf("window", "12-hour", windowOf(m), spentSince(spend, wStart) + live, wStart, wStart + WINDOW_MS, spend.over, now),
    limitOf("week", "Weekly", weeklyOf(m), spentSince(spend, kStart) + live, kStart, kStart + WEEK_MS, spend.over, now),
    limitOf("month", "Monthly", m, monthUsed, mStart, nextMonth(now), spend.over, now),
  ];
  const tight = limits.reduce<Limit | null>((a, l) => (!a || l.percent > a.percent || (l.percent === a.percent && l.left < a.left) ? l : a), null);
  const shown = limits.filter((l) => l.id !== "month");
  const head = shown.reduce<Limit | null>((a, l) => (!a || RANK[l.pace.state] > RANK[a.pace.state] || (RANK[l.pace.state] === RANK[a.pace.state] && (l.pace.runsOut ?? Infinity) < (a.pace.runsOut ?? Infinity)) ? l : a), null);
  const month = limits[2];
  const pace = month.reached && RANK[month.pace.state] >= RANK[head?.pace.state ?? "headroom"] ? month.pace : (head?.pace ?? null);
  const worst = Math.max(...limits.map((l) => (l.overridden ? 0 : l.percent)));
  return { monthly: m, limits, tight, level: worst < 75 ? "ok" : worst < 100 ? "warn" : "high", full: limits.some((l) => l.full), pace };
}

/** "Fri 14:00", or "Fri 25 Dec, 14:00" when it's more than a day away */
export const when = (t: number) =>
  new Date(t).toLocaleString([], t - Date.now() > 24 * 3_600_000 ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });

export const quotaName = (l: Limit) => (l.id === "month" ? "monthly budget" : l.id === "week" ? "weekly quota" : "12-hour quota");
export const quotaTitle = (l: Limit) => (l.id === "month" ? "Monthly budget reached" : l.id === "week" ? "Weekly quota reached" : "12-hour quota reached");

/** far past a target that's still in force: stop even in the middle of an answer */
export const overspent = (s: BudgetStatus): boolean => s.limits.some((l) => l.full && l.limit > 0 && l.used >= l.limit * 1.25);

/** worth handing over: strictly above either price */
export const isExpensive = (p: Price | null, b: BudgetSettings): boolean => !!p && (p.in > b.handoff.maxIn || p.out > b.handoff.maxOut);

/** may take over: known to cost no more than that */
export const isAffordable = (p: Price | null, b: BudgetSettings): boolean => !!p && p.in <= b.handoff.maxIn && p.out <= b.handoff.maxOut;

/** time for an expensive model to wrap up? */
export const runningLow = (s: BudgetStatus, b: BudgetSettings): boolean => s.limits.some((l) => !l.overridden && l.limit > 0 && 100 - l.percent < b.handoff.below);

/* ---------------- handing over ---------------- */

export interface Handoff {
  done: string[];
  files: string[];
  remaining: string[];
  notes?: string;
}

export const lowNote = (limit: Limit, next: string | null, money: (n: number) => string): string =>
  [
    `Usage is critically low: ${money(limit.left)} is left (${Math.max(0, 100 - limit.percent).toFixed(0)}% of the user's ${limit.id === "month" ? "monthly budget" : `${limit.label} quota`}).`,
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
