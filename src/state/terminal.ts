/* The terminal: commands you and the agent ran, what they printed and which files they changed. */

import { create } from "zustand";
import { plainText } from "@/core/ansi";
import { termInput, termRead, termShells, termStart, termStop, type TermShells } from "@/core/connectors/bridge";
import { getSyncRoot } from "@/core/workspace/disk";
import { nativePath } from "@/core/workspace/native";
import { lineDiff, type Files } from "@/core/workspace/vfs";
import { useStore } from "./store";

export interface FileChange {
  path: string;
  op: "added" | "changed" | "removed";
  plus: number;
  minus: number;
  diff: string;
}

export interface Run {
  id: string;
  sid: string;
  by: "you" | "spark";
  command: string;
  cwd: string;
  status: "running" | "done" | "failed" | "stopped";
  text: string;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  /** the address a server printed */
  url: string | null;
  changes: FileChange[];
  /** still running, but the prompt is free again */
  background?: boolean;
}

interface TerminalState {
  tab: "terminal" | "processes";
  runs: Run[];
  /** where each conversation's terminal is */
  cwd: Record<string, string>;
  shells: TermShells | null;
  shell: string | null;
  history: string[];
  setTab(tab: "terminal" | "processes"): void;
  setShell(id: string): void;
  load(): Promise<void>;
  run(command: string): Promise<void>;
  stop(id: string): void;
  input(id: string, text: string): void;
  patch(id: string, p: Partial<Run>): void;
  clear(sid: string): void;
  /** show a command the agent runs, as it runs */
  follow(sid: string, id: string, command: string, cwd: string): void;
}

const MAX_TEXT = 200_000;
const MAX_RUNS = 80;
const HISTORY = "spark.terminal.history";
const SHELL = "spark.terminal.shell";

const cfg = () => useStore.getState().settings.connectors.bridge;
const uid = () => Math.random().toString(36).slice(2, 10);
const ownsDisk = (sid: string) => {
  const { disk } = useStore.getState();
  return disk.connected && disk.owner === sid;
};
/** this conversation's files, when they are real ones on disk */
const filesNow = (sid: string): Files | null => {
  const st = useStore.getState();
  return ownsDisk(sid) && st.activeId === sid ? st.files : null;
};

const folderOf = (sid: string) => (ownsDisk(sid) ? nativePath(getSyncRoot()) : null);
/** connecting another folder starts over in it */
export const placeKey = (sid: string) => `${sid}|${folderOf(sid) ?? ""}`;

/** where a conversation's terminal is */
export function cwdOf(sid: string): string {
  const folder = folderOf(sid);
  const st = useTerminal.getState();
  return st.cwd[placeKey(sid)] ?? folder ?? useStore.getState().bridge.cwd ?? st.shells?.cwd ?? "";
}

const readHistory = (): string[] => {
  try {
    const h: unknown = JSON.parse(localStorage.getItem(HISTORY) ?? "[]");
    return Array.isArray(h) ? h.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

function changesBetween(before: Files, after: Files): FileChange[] {
  const out: FileChange[] = [];
  for (const path of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const a = before[path]?.content;
    const b = after[path]?.content;
    if (a === b || out.length >= 200) continue;
    const lines = lineDiff(a ?? "", b ?? "", 2, 160)
      .split("\n")
      // a file that wasn't there has no empty first line to take away
      .filter((l) => !(a === undefined && l.startsWith("- ")) && !(b === undefined && l.startsWith("+ ")));
    const diff = lines.join("\n");
    const big = /^… \((\d+) more lines\)$/.exec(lines[lines.length - 1]);
    out.push({
      path,
      op: a === undefined ? "added" : b === undefined ? "removed" : "changed",
      plus: lines.filter((l) => l.startsWith("+ ")).length + (big && b !== undefined && a === undefined ? Number(big[1]) : 0),
      minus: lines.filter((l) => l.startsWith("- ")).length + (big && b === undefined ? Number(big[1]) : 0),
      diff,
    });
  }
  return out;
}

export const useTerminal = create<TerminalState>()((set, get) => {
  const patch = (id: string, p: Partial<Run>) => set((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, ...p } : r)) }));
  const add = (r: Run) => set((s) => ({ runs: [...s.runs, r].slice(-MAX_RUNS) }));

  /** read what it prints until it ends, then see what it changed */
  async function follow(id: string, before: Files | null, tries = 1) {
    let since = 0;
    let missing = 0;
    for (;;) {
      const run = get().runs.find((r) => r.id === id);
      if (!run) return;
      let r;
      try {
        r = await termRead(cfg(), id, since);
      } catch (e) {
        // an agent's command may not have begun yet
        if (++missing < tries) {
          await new Promise((ok) => setTimeout(ok, 120));
          continue;
        }
        return patch(id, { status: "failed", endedAt: Date.now(), text: `${run.text}\n${(e as Error).message}\n` });
      }
      missing = 0;
      since = r.next;
      if (r.text) patch(id, { text: `${get().runs.find((x) => x.id === id)?.text ?? ""}${r.text}`.slice(-MAX_TEXT), url: r.url });
      if (r.status === "running" || r.text) continue;
      patch(id, { status: r.status, exitCode: r.exitCode, endedAt: r.endedAt ?? Date.now(), url: null });
      if (run.by === "you" && r.cwd !== run.cwd) set((s) => ({ cwd: { ...s.cwd, [placeKey(run.sid)]: r.cwd } }));
      break;
    }
    if (!before) return;
    // the folder is watched: give its news a moment to arrive
    await new Promise((ok) => setTimeout(ok, 900));
    const run = get().runs.find((r) => r.id === id);
    const after = run && filesNow(run.sid);
    if (after && after !== before) patch(id, { changes: changesBetween(before, after) });
  }

  return {
    tab: "terminal",
    runs: [],
    cwd: {},
    shells: null,
    shell: localStorage.getItem(SHELL),
    history: readHistory(),
    setTab: (tab) => set({ tab }),
    setShell: (shell) => {
      localStorage.setItem(SHELL, shell);
      set({ shell });
    },
    load: async () => {
      if (get().shells) return;
      try {
        set({ shells: await termShells(cfg()) });
      } catch {
        /* tried again when it opens the next time */
      }
    },
    run: async (raw) => {
      const command = raw.trim();
      if (!command) return;
      const sid = useStore.getState().activeId;
      const history = [...get().history.filter((h) => h !== command), command].slice(-300);
      localStorage.setItem(HISTORY, JSON.stringify(history));
      set({ history });
      if (/^(clear|cls)$/i.test(command)) return get().clear(sid);
      const cwd = cwdOf(sid);
      const run: Run = { id: uid(), sid, by: "you", command, cwd, status: "running", text: "", exitCode: null, startedAt: Date.now(), endedAt: null, url: null, changes: [] };
      const before = filesNow(sid);
      try {
        const r = await termStart(cfg(), { command, cwd, shell: get().shell ?? undefined });
        if (!r.id) {
          set((s) => ({ cwd: { ...s.cwd, [placeKey(sid)]: r.cwd } }));
          return add({ ...run, status: "done", exitCode: 0, endedAt: Date.now() });
        }
        add({ ...run, id: r.id });
        void follow(r.id, before);
      } catch (e) {
        add({ ...run, status: "failed", endedAt: Date.now(), text: (e as Error).message });
      }
    },
    stop: (id) => void termStop(cfg(), id).catch(() => undefined),
    input: (id, text) => {
      // the program doesn't echo what it's given, so the terminal does
      patch(id, { text: `${get().runs.find((r) => r.id === id)?.text ?? ""}${text}` });
      void termInput(cfg(), id, text).catch(() => undefined);
    },
    patch,
    clear: (sid) => set((s) => ({ runs: s.runs.filter((r) => r.sid !== sid || r.status === "running") })),
    follow: (sid, id, command, cwd) => {
      add({ id, sid, by: "spark", command, cwd, status: "running", text: "", exitCode: null, startedAt: Date.now(), endedAt: null, url: null, changes: [] });
      void follow(id, filesNow(sid), 20);
    },
  };
});

/** the last lines, without colors */
export const tailOf = (r: Run, lines = 80) => plainText(r.text).split("\n").slice(-lines).join("\n").slice(-12_000);
