/* Mission Control: every conversation's work in one list, for the Mission Control panel
   and the phone (Mobile Remote). Read straight from the store; nothing is kept here
   but whether the panel is open. */

import { create } from "zustand";
import { goalLive } from "@/core/goal";
import { persistLive } from "@/core/persistent";
import type { Block, Session, UiMessage } from "@/core/types";
import { useGhost } from "./ghost";
import { useQueue } from "./queue";
import { useSandbox } from "./sandbox";
import type { Store } from "./store";

export type TaskState = "needs" | "working" | "queued" | "paused" | "done" | "idle";
export type TaskKind = "chat" | "code" | "cowork" | "buddy" | "3d" | "ghosthand";

export interface Prompt {
  sid: string;
  mid: string;
  blockId: string;
  kind: "permission" | "approval" | "question";
  title: string;
  detail: string;
  /** Ghosthand asks to work this computer */
  ghost: boolean;
}

export interface TaskRow {
  sid: string;
  title: string;
  kind: TaskKind;
  state: TaskState;
  /** a few words on where it is */
  label: string;
  /** the last assistant message */
  mid?: string;
  at: number;
  prompts: Prompt[];
  queued: number;
  agents: { name: string; status: string; activity: string }[];
  goal?: string;
  /** Persistent Mode is looping: "working" (Finish shows) or "finishing" */
  persist?: "working" | "finishing";
  worktree?: string;
  /** the last thing it said, short */
  snippet: string;
}

export const useMission = create<{ open: boolean; remote: boolean }>(() => ({ open: false, remote: false }));
/** remote: open on the Mobile Remote pairing */
export const openMission = (open = true, remote = false) => useMission.setState({ open, remote: open && remote });

const lastAssistant = (s: Session): UiMessage | undefined => {
  for (let i = s.messages.length - 1; i >= 0; i--) if (s.messages[i].role === "assistant") return s.messages[i];
  return undefined;
};

function snippetOf(m: UiMessage | undefined): string {
  const t = [...(m?.blocks ?? [])].reverse().find((b): b is Extract<Block, { type: "text" }> => b.type === "text" && !!b.text.trim());
  return (t?.text ?? "").replace(/[*`#>_]+/g, "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function promptsOf(sid: string, m: UiMessage | undefined, live: boolean, ghost: boolean): Prompt[] {
  if (!m) return [];
  const out: Prompt[] = [];
  for (const b of m.blocks ?? []) {
    // permission and approval cards only wait for an answer while their run does
    if (b.type === "permission" && !b.decision && live) out.push({ sid, mid: m.id, blockId: b.id, kind: "permission", title: b.action, detail: b.target, ghost });
    else if (b.type === "approval" && !b.decision && live) out.push({ sid, mid: m.id, blockId: b.id, kind: "approval", title: b.action, detail: b.detail, ghost });
    else if (b.type === "question" && !b.answer && m.status === "awaiting") out.push({ sid, mid: m.id, blockId: b.id, kind: "question", title: b.title, detail: b.description ?? "", ghost: false });
    else if (b.type === "ask" && !b.answers && m.status === "awaiting") out.push({ sid, mid: m.id, blockId: b.id, kind: "question", title: b.questions[0]?.question ?? "A question", detail: "", ghost: false });
  }
  return out;
}

const DAY = 86_400_000;

export function missionRows(st: Pick<Store, "sessions" | "running">): TaskRow[] {
  const armed = useGhost.getState().armed;
  const queue = useQueue.getState().items;
  const modes = useSandbox.getState().modes;
  const rows: TaskRow[] = [];
  for (const s of st.sessions) {
    if (s.partner && !s.messages.length) continue;
    const m = lastAssistant(s);
    const running = st.running === s.id;
    const ghost = armed === s.id;
    const prompts = promptsOf(s.id, m, running, ghost);
    const queued = queue[s.id]?.length ?? 0;
    const agentsBlock = running ? [...(m?.blocks ?? [])].reverse().find((b): b is Extract<Block, { type: "agents" }> => b.type === "agents") : undefined;
    const agents = (agentsBlock?.agents ?? []).map((a) => ({ name: a.name, status: a.status, activity: a.activity }));
    const persisting = s.persist && persistLive(s.persist) ? s.persist : undefined;
    const goal =
      s.goal && goalLive(s.goal)
        ? `Goal pass ${s.goal.pass} of ${s.goal.max}`
        : persisting
          ? persisting.status === "finishing"
            ? `Persistent, finishing pass ${persisting.pass}`
            : `Persistent pass ${persisting.pass}`
          : undefined;
    let state: TaskState;
    let label: string;
    if (prompts.length) {
      state = "needs";
      label = prompts[0].kind === "question" ? "Has a question for you" : prompts[0].ghost ? "Ghosthand asks to go ahead" : "Waiting for your OK";
    } else if (running) {
      state = "working";
      label = agents.some((a) => a.status === "running") ? `Working with ${agents.filter((a) => a.status === "running").length} subagents` : goal ?? "Working";
    } else if (goal) {
      state = "working";
      label = s.goal?.status === "checking" ? "Checking the goal" : `${goal}, waiting its turn`;
    } else if (queued) {
      state = "queued";
      label = `${queued} message${queued > 1 ? "s" : ""} waiting`;
    } else if (m?.status === "paused" || m?.status === "awaiting") {
      state = "paused";
      label = m.status === "awaiting" ? "Waiting for your answer" : "Paused, can resume";
    } else if (s.buddy?.paused) {
      state = "paused";
      label = "SparkBuddy paused";
    } else if (m && Date.now() - s.updatedAt < DAY && (m.status === "done" || m.status === "error" || m.status === "stopped")) {
      state = "done";
      label = m.status === "error" ? "Ended with an error" : m.status === "stopped" ? "Stopped" : s.goal?.status === "met" ? "Goal met" : s.persist?.status === "finished" && s.persist.pass > 1 ? `Finished after ${s.persist.pass} persistent passes` : "Finished";
    } else {
      state = "idle";
      label = s.buddy && s.buddy.schedule !== "manual" ? `Runs every ${s.buddy.schedule}` : "Idle";
    }
    const kind: TaskKind = ghost ? "ghosthand" : s.buddy ? "buddy" : modes[s.id] === "3d" ? "3d" : s.mode;
    rows.push({
      sid: s.id,
      title: s.buddy?.name ?? s.title,
      kind,
      state,
      label,
      mid: m?.id,
      at: s.updatedAt,
      prompts,
      queued,
      agents,
      goal,
      persist: persisting ? (persisting.status === "finishing" ? "finishing" : "working") : undefined,
      worktree: s.worktree?.status === "open" ? s.worktree.branch : undefined,
      snippet: snippetOf(m),
    });
  }
  const order: TaskState[] = ["needs", "working", "queued", "paused", "done", "idle"];
  return rows.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.at - a.at);
}

export const KIND_LABEL: Record<TaskKind, string> = { chat: "Chat", code: "Code", cowork: "Cowork", buddy: "SparkBuddy", "3d": "3D Sandbox", ghosthand: "Ghosthand" };
export const STATE_LABEL: Record<TaskState, string> = { needs: "Needs you", working: "Working", queued: "Queued", paused: "Paused", done: "Done today", idle: "Idle" };
