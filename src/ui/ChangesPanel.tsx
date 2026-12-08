/* The Changes tab: what Spark did to the files in this conversation, and the way back. */

import { useEffect, useMemo, useState } from "react";
import { changesSince, type FileChange } from "@/core/workspace/checkpoints";
import { countChanges, diffLines, hunks, type DiffLine } from "@/core/workspace/diff";
import { loadCheckpoints, useCheckpoints } from "@/state/checkpoints";
import { useStore } from "@/state/store";
import { IconChevron, IconFile, IconUndo } from "./icons";
import { Button, ConfirmDialog, cx } from "./primitives";

export interface Changed extends FileChange {
  path: string;
  lines: DiffLine[];
  added: number;
  removed: number;
}

/** the files as they are now against how they were before the conversation (or one message of it) */
export function useChanges(sid: string, since?: string): Changed[] {
  const list = useCheckpoints((s) => s.lists[sid]);
  const files = useStore((s) => s.files);
  useEffect(() => void loadCheckpoints(sid), [sid]);
  return useMemo(() => {
    const all = list ? changesSince(list, since) : {};
    return Object.entries(all)
      .map(([path, c]) => {
        // the user may have edited it too
        const after = since ? c.after : (files[path]?.content ?? (c.after === null ? null : c.after));
        const lines = diffLines(c.before, after);
        return { path, before: c.before, after, lines, ...countChanges(lines) };
      })
      .filter((c) => c.before !== c.after)
      .sort((a, b) => a.path.localeCompare(b.path));
  }, [list, files, since]);
}

export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="flex-none tabular-nums">
      {added > 0 && <span className="text-ok">+{added}</span>}
      {added > 0 && removed > 0 && " "}
      {removed > 0 && <span className="text-bad">−{removed}</span>}
    </span>
  );
}

export function ChangesPanel() {
  const sid = useStore((s) => s.activeId);
  const busy = useStore((s) => s.running === s.activeId);
  const revert = useStore((s) => s.revertFiles);
  const changes = useChanges(sid);
  const [ask, setAsk] = useState<string[] | null>(null);

  if (!changes.length)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div className="max-w-[300px]">
          <IconFile size={22} className="mx-auto mb-3 text-dim" />
          <div className="text-[13px] text-muted">No changes yet</div>
          <p className="mt-1 text-[12px] leading-relaxed text-faint">The files Spark edits in this conversation show up here, line by line, and you can put any of them back.</p>
        </div>
      </div>
    );
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 flex-none items-center gap-3 border-b border-line px-4 text-[12.5px] text-muted">
        <span>
          {changes.length} file{changes.length === 1 ? "" : "s"}
        </span>
        <Counts added={changes.reduce((n, c) => n + c.added, 0)} removed={changes.reduce((n, c) => n + c.removed, 0)} />
        <Button size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={() => setAsk(changes.map((c) => c.path))}>
          Undo all
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {changes.map((c) => (
          <FileDiff key={c.path} c={c} open={changes.length <= 4} busy={busy} onUndo={() => setAsk([c.path])} />
        ))}
      </div>
      <ConfirmDialog
        open={!!ask}
        title={ask?.length === 1 ? `Undo the changes to ${ask[0]}?` : "Undo all changes?"}
        body={`${ask?.length === 1 ? "The file goes" : `${ask?.length ?? 0} files go`} back to how ${ask?.length === 1 ? "it was" : "they were"} before this conversation. Edits of your own since then are lost too.`}
        confirmLabel="Undo"
        onCancel={() => setAsk(null)}
        onConfirm={() => {
          if (ask) void revert(ask);
          setAsk(null);
        }}
      />
    </div>
  );
}

const MAX_LINES = 600;

function FileDiff({ c, open: start, busy, onUndo }: { c: Changed; open: boolean; busy: boolean; onUndo: () => void }) {
  const [open, setOpen] = useState(start);
  const parts = useMemo(() => (open ? hunks(c.lines) : []), [open, c.lines]);
  const what = c.before === null ? "new" : c.after === null ? "deleted" : "";
  let left = MAX_LINES;
  return (
    <section className="border-b border-line">
      <div className="group sticky top-0 z-[1] flex h-9 items-center gap-2 bg-surface px-3 text-[12.5px]">
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <IconChevron size={12} className={cx("flex-none text-dim transition-transform", open && "rotate-90")} />
          <span className={cx("truncate font-mono text-[12px]", c.after === null && "line-through decoration-faint")} title={c.path}>
            {c.path}
          </span>
          {what && <span className="flex-none text-[11px] text-faint">{what}</span>}
          <Counts added={c.added} removed={c.removed} />
        </button>
        {c.after !== null && (
          <button onClick={() => useStore.getState().setOpenFile(c.path)} className="flex-none text-[12px] text-faint opacity-0 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100">
            Open
          </button>
        )}
        <button disabled={busy} onClick={onUndo} className="flex-none text-[12px] text-faint opacity-0 hover:text-fg focus-visible:opacity-100 disabled:invisible group-hover:opacity-100">
          Undo
        </button>
      </div>
      {open && (
        <div className="diff overflow-x-auto pb-2 font-mono text-[11.5px] leading-[1.65]">
          <div className="min-w-fit">
            {parts.map((h, i) => {
              const shown = h.slice(0, Math.max(0, left));
              left -= h.length;
              if (!shown.length) return null;
              return (
                <div key={i} className={cx(i > 0 && "mt-1 border-t border-dashed border-line pt-1")}>
                  {shown.map((l, j) => (
                    <div key={j} data-kind={l.kind} className="diff-line flex">
                      <span className="w-11 flex-none select-none pr-3 text-right text-dim">{l.now ?? l.old}</span>
                      <span className="w-4 flex-none select-none">{l.kind}</span>
                      <span className="whitespace-pre pr-4">{l.text || " "}</span>
                    </div>
                  ))}
                </div>
              );
            })}
            {left < 0 && <div className="px-4 pt-1 text-faint">… {-left} more lines</div>}
          </div>
        </div>
      )}
    </section>
  );
}

/** under an answer: what it changed */
export function ChangesLine({ sid, prompt }: { sid: string; prompt: string }) {
  const changes = useChanges(sid, prompt);
  const openPanel = useStore((s) => s.openPanel);
  const rewind = useStore((s) => s.rewind);
  const busy = useStore((s) => !!s.running);
  if (!changes.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
      <span>
        {changes.length} file{changes.length === 1 ? "" : "s"} changed
      </span>
      <Counts added={changes.reduce((n, c) => n + c.added, 0)} removed={changes.reduce((n, c) => n + c.removed, 0)} />
      <button onClick={() => openPanel("changes")} className="underline decoration-line-strong underline-offset-4 hover:text-fg">
        Review
      </button>
      <button disabled={busy} onClick={() => void rewind(prompt, "files")} className="flex items-center gap-1 underline decoration-line-strong underline-offset-4 hover:text-fg disabled:opacity-40">
        <IconUndo size={11} /> Undo
      </button>
    </div>
  );
}
