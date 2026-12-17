/* A conversation forked into its own Git worktree: where it works, and Merge / Discard. */

import { useEffect, useState } from "react";
import { finishWorktree, worktreeStatus } from "@/state/worktree";
import { useActiveSession, useStore } from "@/state/store";
import { IconBranch } from "./icons";
import { Button, ConfirmDialog } from "./primitives";

export function WorktreeNote() {
  const session = useActiveSession();
  const running = useStore((s) => s.running === s.activeId);
  const syncing = useStore((s) => s.disk.syncing);
  const w = session.worktree;
  const [stat, setStat] = useState<{ changes: number; ahead: number; missing: boolean } | null>(null);
  const [ask, setAsk] = useState<"merge" | "discard" | null>(null);
  const [busy, setBusy] = useState(false);
  const open = w?.status === "open";

  useEffect(() => {
    if (!open || !w) return;
    let live = true;
    const read = () => void worktreeStatus(w.dir).then((s) => live && setStat(s));
    read();
    const t = window.setInterval(() => !document.hidden && read(), 8000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [open, w?.dir, running, syncing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!w) return null;
  const from = useStore.getState().sessions.find((x) => x.id === w.from);
  const run = async (how: "merge" | "discard") => {
    setAsk(null);
    setBusy(true);
    await finishWorktree(session.id, how);
    setBusy(false);
  };

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center gap-2 px-3 pb-1.5 text-[12.5px] text-faint">
      <IconBranch size={13} className={open ? "flex-none text-spark" : "flex-none"} />
      <span className="min-w-0 flex-1 truncate" title={w.dir}>
        {open ? (
          <>
            Worktree <span className="text-muted">{w.branch}</span> from {w.base}
            {stat && !stat.missing && ` · ${stat.changes ? `${stat.changes} changed file${stat.changes > 1 ? "s" : ""}` : "no uncommitted changes"}${stat.ahead ? ` · ${stat.ahead} commit${stat.ahead > 1 ? "s" : ""} ahead` : ""}`}
            {stat?.missing && " · its folder is gone"}
          </>
        ) : (
          <>
            Worktree {w.branch} was {w.status}
            {from ? ` · forked from “${from.title}”` : ""}
          </>
        )}
      </span>
      {open && (
        <>
          <Button size="sm" variant="ghost" disabled={running || busy} onClick={() => setAsk("discard")}>
            Discard
          </Button>
          <Button size="sm" disabled={running || busy} onClick={() => setAsk("merge")}>
            {busy ? "Working…" : `Merge into ${w.base.length > 24 ? "main" : w.base}`}
          </Button>
        </>
      )}
      {!open && from && (
        <button onClick={() => useStore.getState().openTarget(from.id)} className="flex-none text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
          Back to the original
        </button>
      )}
      <ConfirmDialog
        open={ask === "merge"}
        title={`Merge ${w.branch} into ${w.base}?`}
        body={`Everything in the worktree is committed on ${w.branch} and merged into ${w.base} in ${w.root}. If the merge has conflicts, nothing changes there. Then the worktree folder and its branch are deleted; this conversation keeps a copy of the files.`}
        confirmLabel="Merge"
        onConfirm={() => void run("merge")}
        onCancel={() => setAsk(null)}
      />
      <ConfirmDialog
        open={ask === "discard"}
        title="Discard this worktree?"
        body={`The folder ${w.dir} and the branch ${w.branch} are deleted, with every change in them. The main folder isn't touched. This can't be undone; this conversation keeps a copy of the files.`}
        confirmLabel="Discard worktree"
        onConfirm={() => void run("discard")}
        onCancel={() => setAsk(null)}
      />
    </div>
  );
}
