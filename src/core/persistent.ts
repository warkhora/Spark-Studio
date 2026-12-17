/* Persistent Mode (v7.6): the highest effort tier. After the main task Spark keeps going,
   pass after pass, on work that matters (features, edge cases, bugs, quality), until the
   user presses Finish, a goal is met, the pass limit or the budget stops it. */

import type { PersistState } from "./types";

/** a safety net against a loop nobody is watching; Finish is the normal way out */
export const PERSIST_MAX = 40;

export const DEFAULT_PERSIST: PersistState = { on: false, pass: 0, status: "idle" };

export const persistLive = (p?: PersistState): boolean => !!p && (p.status === "working" || p.status === "finishing");

const WORTH = [
  "Spend each pass on something substantive, the kind of improvement a senior engineer would pick next: a meaningful feature or capability (for a 3D game, say, better lighting or ray tracing), a whole flow tested end to end (sign-up, sign-in, sign-out, account switching), edge cases and failure paths, real bugs, performance, accessibility, tests.",
  "Never spend a pass on trivia: no single-file lookups, renames, comment tweaks or re-reading what you already know.",
  "Verify what you change (build, run, test) before you call a pass done.",
].join(" ");

/** added to the first message */
export function persistBrief(goal?: string): string {
  return [
    "PERSISTENT MODE is on. Do the task above first, completely and verified.",
    goal ? `The end goal everything should move towards: ${goal}` : "",
    "You'll then be asked to keep going with more passes. " + WORTH,
    "Finish each pass with one line that starts with NEXT: and names the most valuable improvement you'd make next.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** the next pass */
export function persistFollowUp(pass: number, goal?: string): string {
  return [
    `PERSISTENT MODE, pass ${pass}. The main task is done; keep improving the project on your own.`,
    goal ? `The end goal: ${goal}` : "",
    "Pick the single most valuable next improvement (start from your NEXT: line if it still holds), make it, verify it and summarize what changed in a few lines.",
    WORTH,
    "End with a NEXT: line again.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** what the agent is told mid-run when the user presses Finish */
export const PERSIST_FINISH =
  "[Finish] The user pressed Finish in Persistent Mode: the improvement you're working on now is the last one. Complete it, verify it, then wrap up with a short summary of everything you did across the passes. Don't start anything new and don't end with a NEXT: line.";
