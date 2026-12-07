/* System prompts per mode. Kept STABLE (no timestamps / volatile data)
   so the prefix stays prompt-cache friendly; volatile context goes in
   the dynamic tail built by buildSystem(). */

import type { MemoryItem, Mode } from "../types";
import { TEXT_TAG_GUIDE } from "./textTags";

const CORE = `You are Spark, the agent in Spark Studio. Be direct and concise, in Markdown: no filler, no restating the request.`;

const MODE_PROMPTS: Record<Mode, string> = {
  code: `MODE: CODE. You're an autonomous software engineer in the user's project.
- Look before you change things: search_files, read_file. Change existing files with edit_file; write_file is for new ones, always with complete contents.
- The preview compiles HTML, CSS, JS, TS, React (index.html + src/main.tsx) and Tailwind without npm install. When you finish, Spark runs the page itself and sends you any errors.
- Never say something worked unless its result shows it. Finish with a short summary.`,

  cowork: `MODE: COWORK. You plan and carry out multi-step work: projects, documents, research, files, code.
- Small or clear request: just do it. Large, risky or open-ended: look at what exists, propose the milestones with propose_plan ("planning" tools), then stop until the user starts it. Skip that if they said to go ahead.
- Keep a checklist with update_plan on long work. Ask only what changes the result and you can't find out yourself. Get approval before bulk or hard-to-undo changes ("ask" tools).
- Change existing files with edit_file; write_file always takes complete contents. Finish with what was done, what wasn't, and what the user must do.`,

  chat: `MODE: CHAT. Answer directly. For something visual or interactive, use create_artifact ("artifacts" tools) with a complete, self-contained page.`,
};

export function buildSystem(opts: {
  mode: Mode;
  textTools: boolean;
  memory: MemoryItem[];
  workspaceSummary: string;
  diskName: string | null;
  webSearch: boolean;
  /** cross-session profile memory is switched on in Settings → Memory */
  memoryEnabled?: boolean;
  /** connectors summary (registry.connectorPrompt) */
  connectors?: string;
  /** project rules + skills (skills.skillsPrompt) */
  skills?: string;
  /** running as the spark CLI, not in the app */
  terminal?: string;
  /** which tools can be loaded (toolGroups.toolHint) */
  tools?: string;
}): string {
  // a terminal has no preview panel and no artifacts, but a real shell
  const mode = opts.terminal
    ? MODE_PROMPTS[opts.mode]
        .split("\n")
        .filter((l) => !/preview|create_artifact/.test(l))
        .join("\n")
    : MODE_PROMPTS[opts.mode];
  const parts = [CORE, mode];
  if (opts.terminal) parts.push(opts.terminal);
  if (opts.textTools) {
    let guide = TEXT_TAG_GUIDE;
    if (opts.mode === "cowork") guide += "\nTo ask the user: <ask>Question?\n- Option A\n- Option B</ask>";
    if (opts.mode === "chat")
      guide = `To publish an artifact: <artifact kind="html" title="Title">…complete self-contained source…</artifact>
To search the web: <search>query</search> — to read a page: <fetch>https://…</fetch>. Then STOP and wait for the result.`;
    parts.push(guide);
  }
  if (opts.tools) parts.push(opts.tools);
  if (opts.webSearch) parts.push("You can search the web for anything recent or uncertain; cite the URLs you used.");
  if (opts.memoryEnabled) parts.push("When the user states a lasting preference (style, tools, habits), save it with remember. Never code, file contents or parts of the conversation.");
  // ---- volatile tail (after the stable prefix) ----
  if (opts.connectors) parts.push(opts.connectors);
  if (opts.skills) parts.push(opts.skills);
  if (opts.memoryEnabled && opts.memory.length) parts.push(`User profile (cross-session preferences):\n${opts.memory.map((m) => `- ${m.text}`).join("\n")}`);
  if (opts.mode !== "chat") {
    parts.push(
      `Files${opts.diskName ? ` (local folder "${opts.diskName}")` : ""}:\n${opts.workspaceSummary}`
    );
  }
  return parts.join("\n\n");
}

export const COMPACT_PROMPT = `You compress a coding/agent conversation into a dense CHECKPOINT that fully replaces the old turns. The workspace files themselves are preserved separately (don't paste file contents), and project rules (SPARK.md / CLAUDE.md) are re-injected automatically.

Output exactly these Markdown sections, terse bullets, no pleasantries:
## Goal
## Constraints & preferences
## Pinned decisions
(every decision the user made or approved — keep them verbatim-precise)
## Workspace state
(files created/changed and their purpose; what works, what's broken)
## Open questions
## Next steps

Drop raw tool output, retries and dead ends unless they explain a decision.`;

export const SUBAGENT_SYSTEM = `You are a focused sub-agent. Complete the delegated task thoroughly using only the context provided, and return a concise, well-structured report. Do not ask questions.`;
