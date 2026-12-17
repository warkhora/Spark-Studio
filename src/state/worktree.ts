/* Fork to Worktree, on the page: the conversation is copied into a new one that works in its own
   Git worktree (made by electron/worktree.cjs); Merge brings the work back, Discard throws it away. */

import { desktop } from "@/core/platform";
import type { Session } from "@/core/types";
import { getSyncRoot } from "@/core/workspace/disk";
import { nativePath } from "@/core/workspace/native";
import { useStore } from "./store";

const uid = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const worktreeSupported = () => !!desktop?.worktree;

/** why the active conversation can't fork, or null */
export function whyNoFork(): string | null {
  const st = useStore.getState();
  const s = st.sessions.find((x) => x.id === st.activeId);
  if (!desktop?.worktree) return "Fork to Worktree works in the Spark Studio desktop app.";
  if (!s || s.buddy || s.partner) return "This conversation can't be forked.";
  if (s.worktree?.status === "open") return "This conversation already works in a worktree.";
  if (!(st.disk.connected && st.disk.owner === s.id && nativePath(getSyncRoot()))) return "Connect the project's folder (a Git repository) to this conversation first.";
  return null;
}

export async function forkToWorktree(): Promise<void> {
  const st = useStore.getState();
  const why = whyNoFork();
  if (why) return st.toast(why, "error");
  if (st.running) return st.toast("Stop the running task first.", "error");
  const src = st.sessions.find((x) => x.id === st.activeId)!;
  const root = nativePath(getSyncRoot())!;
  st.toast("Making a worktree…", "info");
  const r = await desktop!.worktree!.create(root, src.title);
  if (!r.ok) return st.toast(`Couldn't fork: ${r.error}`, "error");
  const w = r.data;
  const now = Date.now();
  const fork: Session = {
    ...src,
    id: uid(),
    title: `${src.title} ⑂ ${w.branch.replace(/^spark\//, "")}`.slice(0, 80),
    createdAt: now,
    updatedAt: now,
    terminal: undefined,
    pendingAsk: undefined,
    partner: undefined,
    goal: src.goal ? { ...src.goal, status: "idle", pass: 0, verdicts: [] } : undefined,
    worktree: { dir: w.dir, branch: w.branch, base: w.base, root: w.root, from: src.id, status: "open" },
    // the agent learns where it works now with its next prompt
    inbox: [
      `[This conversation was forked into its own Git worktree: branch ${w.branch}, folder ${w.dir}. The main checkout (${w.base}) isn't touched until the user merges. Work here as usual.]`,
    ],
  };
  useStore.setState((s) => ({ sessions: [fork, ...s.sessions] }));
  useStore.getState().selectSession(fork.id);
  await useStore.getState().connectPath(w.dir);
  useStore.getState().toast(
    `Forked into a worktree on ${w.branch}. The main folder stays as it is until you merge.${w.dirty ? " Uncommitted changes in the main folder aren't in the fork." : ""}`,
    "success"
  );
}

export async function worktreeStatus(dir: string): Promise<{ changes: number; ahead: number; missing: boolean } | null> {
  const r = await desktop?.worktree?.status(dir).catch(() => null);
  return r && r.ok ? r.data : null;
}

/** merge: commit the fork's work and merge it into the branch it came from; discard: delete it */
export async function finishWorktree(sid: string, how: "merge" | "discard"): Promise<boolean> {
  const st = useStore.getState();
  const s = st.sessions.find((x) => x.id === sid);
  const w = s?.worktree;
  if (!s || !w || w.status !== "open" || !desktop?.worktree) return false;
  if (st.running === sid) {
    st.toast("Stop the running task first.", "error");
    return false;
  }
  // every write has reached the folder
  for (let i = 0; i < 50 && useStore.getState().disk.syncing > 0; i++) await sleep(200);
  const owned = st.disk.connected && st.disk.owner === sid;
  // the conversation keeps a copy of the files; the folder is about to go
  if (owned) {
    if (st.activeId !== sid) st.selectSession(sid);
    await useStore.getState().disconnectFolder();
  }
  const r = how === "merge" ? await desktop.worktree.merge(w.dir, s.title.replace(/\s*⑂.*$/, "")) : await desktop.worktree.discard(w.dir);
  if (!r.ok) {
    if (owned) await useStore.getState().connectPath(w.dir);
    useStore.getState().toast(`${how === "merge" ? "Couldn't merge" : "Couldn't discard"}: ${r.error}`, "error");
    return false;
  }
  useStore.setState((x) => ({ sessions: x.sessions.map((y) => (y.id === sid && y.worktree ? { ...y, worktree: { ...y.worktree, status: how === "merge" ? "merged" : "discarded" } } : y)) }));
  useStore
    .getState()
    .toast(how === "merge" ? ("merged" in r.data && r.data.merged ? `Merged ${w.branch} into ${w.base}; the worktree is gone.` : `There was nothing new to merge; the worktree is gone.`) : `Discarded ${w.branch}: its folder and branch are deleted.`, "success");
  return true;
}
