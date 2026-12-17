/* Goal mode: the agent keeps working on a request until a check passes.
   After each pass the fast (Tool/Check) model reads what the pass did and says
   whether the goal is met; if not, Spark starts the next pass with what's missing. */

import type { ChatMsg, GoalState } from "./types";

export const GOAL_PASSES = [3, 5, 8, 12] as const;
export const DEFAULT_GOAL: GoalState = { on: false, check: "", max: 5, pass: 0, status: "idle", verdicts: [] };

export const goalLive = (g?: GoalState) => !!g && (g.status === "working" || g.status === "checking");

/** what the agent is told with the request (and every later pass) */
export function goalBrief(g: GoalState, pass: number): string {
  return [
    `GOAL MODE: pass ${pass} of at most ${g.max}.`,
    `The goal is met when: ${g.check.trim()}`,
    "Work towards it, then verify it yourself before you stop: run the command, build or test it names when you can (run_command), or go through the checklist item by item.",
    "End your answer with one line that starts with GOAL CHECK: and says exactly what you checked and what it showed. Never claim a check you didn't run.",
  ].join("\n");
}

/** the next pass, when the check didn't pass */
export function goalFollowUp(g: GoalState, pass: number, missing: string): string {
  return `${goalBrief(g, pass)}\n\nThe goal isn't met yet. What's still missing: ${missing.trim() || "the check didn't pass"}\nCarry on from where you are; don't start over.`;
}

export const GOAL_JUDGE = [
  "You check whether an AI agent met a goal. You get the goal and what the agent did in its last pass: its tool calls, their results and its final answer.",
  "Judge only from the evidence. A command, build or test counts only if its result shows that it passed. The agent saying it's done isn't proof.",
  'Answer with JSON only, nothing else: {"met": true|false, "missing": "what is still missing or failing, one or two sentences; empty when met"}',
].join("\n");

/** the last pass: from the user's turn that started it to the end */
export function goalEvidence(history: ChatMsg[], max = 14_000): string {
  let start = history.length - 1;
  while (start > 0 && history[start].role !== "user") start--;
  const lines: string[] = [];
  for (const m of history.slice(start + 1)) {
    if (m.role === "assistant") {
      if (m.content.trim()) lines.push(`[agent] ${m.content.trim().slice(0, 3000)}`);
      for (const c of m.toolCalls ?? []) lines.push(`[called ${c.name}] ${JSON.stringify(c.args).slice(0, 400)}`);
    } else if (m.role === "tool") lines.push(`[result of ${m.name}${m.isError ? ", failed" : ""}] ${m.content.slice(0, 1200)}`);
  }
  const text = lines.join("\n");
  // the end matters most: the checks and the final answer
  return text.length > max ? `…${text.slice(-max)}` : text;
}

export function readVerdict(text: string): { met: boolean; missing: string } | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]) as { met?: unknown; missing?: unknown };
    if (typeof v.met !== "boolean") return null;
    return { met: v.met, missing: typeof v.missing === "string" ? v.missing.slice(0, 400) : "" };
  } catch {
    return null;
  }
}

export function normalizeGoal(g: unknown): GoalState | undefined {
  if (!g || typeof g !== "object") return undefined;
  const v = g as Partial<GoalState>;
  const max = GOAL_PASSES.includes(v.max as (typeof GOAL_PASSES)[number]) ? v.max! : DEFAULT_GOAL.max;
  // a check that was running when Spark closed waits for the next run
  const status = v.status === "checking" ? "working" : (v.status ?? "idle");
  return {
    on: v.on === true,
    check: typeof v.check === "string" ? v.check.slice(0, 600) : "",
    max,
    objective: typeof v.objective === "string" ? v.objective.slice(0, 600) : undefined,
    pass: typeof v.pass === "number" ? v.pass : 0,
    status,
    verdicts: Array.isArray(v.verdicts) ? v.verdicts.slice(-12) : [],
  };
}
