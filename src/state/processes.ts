/* Running processes: dev servers and watchers started by the user or by the agent.
   They live in the Local Bridge (built into the desktop app); this is the view of them. */

import { create } from "zustand";
import { procList, procLogs, procRemove, procStart, procStop, type ProcInfo, type ProcLine } from "@/core/connectors/bridge";
import { useStore } from "./store";
import { useTerminal } from "./terminal";

const MAX_LINES = 1500;

interface ProcessState {
  open: boolean;
  list: ProcInfo[];
  selected: string | null;
  logs: ProcLine[];
  setOpen(open: boolean): void;
  select(id: string | null): void;
  refresh(): Promise<void>;
  start(command: string, cwd: string | null): Promise<void>;
  stop(id: string): Promise<void>;
  remove(id: string): Promise<void>;
}

const cfg = () => useStore.getState().settings.connectors.bridge;
const online = () => useStore.getState().bridge.state === "online";
const failed = (e: unknown) => useStore.getState().toast((e as Error).message, "error");

export const useProcesses = create<ProcessState>()((set, get) => {
  /** log lines already read of the selected process */
  let next = 0;
  let busy = false;
  return {
    open: false,
    list: [],
    selected: null,
    logs: [],
    setOpen: (open) => {
      set({ open });
      if (open) void get().refresh();
    },
    select: (id) => {
      if (id === get().selected) return;
      next = 0;
      set({ selected: id, logs: [] });
      void get().refresh();
    },
    refresh: async () => {
      if (!online()) return set({ list: [] });
      if (busy) return;
      busy = true;
      try {
        const list = await procList(cfg());
        const before = get().list;
        // unchanged: don't re-render
        if (JSON.stringify(before) !== JSON.stringify(list)) set({ list });
        let id = get().selected;
        if (!id || !list.some((p) => p.id === id)) {
          id = list[0]?.id ?? null;
          next = 0;
          set({ selected: id, logs: [] });
        }
        if (!get().open || !id) return;
        const r = await procLogs(cfg(), id, next);
        if (get().selected !== id || !r.lines.length) return;
        next = r.next;
        set({ logs: [...get().logs, ...r.lines].slice(-MAX_LINES) });
      } catch {
        /* the bridge went away; the next tick tries again */
      } finally {
        busy = false;
      }
    },
    start: async (command, cwd) => {
      try {
        const p = await procStart(cfg(), { command, cwd: cwd ?? undefined });
        next = 0;
        set({ selected: p.id, logs: [], open: true });
        useTerminal.getState().setTab("processes");
        await get().refresh();
      } catch (e) {
        failed(e);
      }
    },
    stop: async (id) => {
      await procStop(cfg(), id).catch(failed);
      await get().refresh();
    },
    remove: async (id) => {
      await procRemove(cfg(), id).catch(failed);
      await get().refresh();
    },
  };
});

/** dev servers that are up */
export const serversOf = (list: ProcInfo[]) => list.filter((p) => p.status === "running" && p.url);
