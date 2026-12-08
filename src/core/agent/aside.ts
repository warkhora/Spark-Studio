/* A question on the side (/btw): one request without tools, that knows the conversation so far. */

import type { ChatMsg } from "../types";

const MAX = 30_000;

export const ASIDE_SYSTEM =
  "The user is working with you on something and has a quick question on the side. Answer it directly and briefly, in Markdown. You have no tools here, and you don't carry on with the work. The conversation so far is there so that you know what it's about.";

/** the end of the conversation as plain text, whatever state it's in */
export function asidePrompt(history: ChatMsg[], question: string): string {
  const lines: string[] = [];
  let left = MAX;
  for (let i = history.length - 1; i >= 0 && left > 0; i--) {
    const m = history[i];
    const text = m.role === "tool" ? `[${m.name}] ${m.content.slice(0, 500)}` : `[${m.role}] ${m.content.slice(0, 4000)}${m.role === "assistant" && m.toolCalls?.length ? ` (uses ${m.toolCalls.map((c) => c.name).join(", ")})` : ""}`;
    left -= text.length;
    lines.unshift(text);
  }
  return `${lines.length ? `<conversation>\n${lines.join("\n\n")}\n</conversation>\n\n` : ""}${question}`;
}
