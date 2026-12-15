/* The panels beside a document: its outline, comments, and version history. */

import { useEffect, useMemo, useState } from "react";
import { toMarkdown } from "@/core/cowork/markdown";
import { diffLines } from "@/core/cowork/revert";
import { newId, textOf, type DocComment, type DocData } from "@/core/cowork/types";
import { change, restoreVersion, saveVersion, useCowork, versionsOf, type Version } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconCheck, IconRefresh, IconTrash, IconX } from "../../icons";
import { cx } from "../../primitives";
import { timeAgo } from "../kind";

export function jumpTo(block: string) {
  const el = document.querySelector<HTMLElement>(`[data-block="${CSS.escape(block)}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("cw-flash");
  void el.offsetWidth;
  el.classList.add("cw-flash");
}

/* ---------------- outline ---------------- */

export function Outline({ d, scroller }: { d: DocData; scroller: React.RefObject<HTMLDivElement | null> }) {
  const heads = d.blocks.filter((b) => b.type === "h1" || b.type === "h2" || b.type === "h3");
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const on = () => {
      const top = el.getBoundingClientRect().top + 80;
      let cur: string | null = null;
      for (const h of heads) {
        const n = el.querySelector<HTMLElement>(`[data-block="${CSS.escape(h.id)}"]`);
        if (n && n.getBoundingClientRect().top <= top) cur = h.id;
      }
      setAt(cur);
    };
    on();
    el.addEventListener("scroll", on, { passive: true });
    return () => el.removeEventListener("scroll", on);
  }, [heads, scroller]);
  return (
    <nav className="cw-outline" aria-label="Table of contents">
      <div className="cw-panel-title">Contents</div>
      {heads.length === 0 ? (
        <p className="px-3 text-[12px] leading-relaxed text-faint">Headings you add show up here.</p>
      ) : (
        heads.map((h) => (
          <button key={h.id} onClick={() => jumpTo(h.id)} className={cx("cw-outline-item", `cw-outline-${h.type}`, at === h.id && "cw-outline-on")}>
            {textOf(h.html) || "Untitled"}
          </button>
        ))
      )}
    </nav>
  );
}

/* ---------------- comments ---------------- */

export function Comments({ id, d, draft, onDraftDone, only }: { id: string; d: DocData; draft: { block: string; quote?: string } | null; onDraftDone: () => void; only: string | null }) {
  const [showResolved, setShowResolved] = useState(false);
  const [text, setText] = useState("");
  const edit = (fn: (c: DocComment[]) => DocComment[], label?: string, target?: string) => change<DocData>(id, (x) => ({ ...x, comments: fn(x.comments) }), { label, target });
  const order = new Map(d.blocks.map((b, i) => [b.id, i]));
  const list = d.comments
    .filter((c) => (showResolved ? true : !c.resolved) && (!only || c.block === only))
    .sort((a, b) => (order.get(a.block) ?? 1e9) - (order.get(b.block) ?? 1e9) || a.at - b.at);
  const resolvedCount = d.comments.filter((c) => c.resolved).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-3 pb-2">
        <div className="cw-panel-title flex-1 !p-0">Comments</div>
        {resolvedCount > 0 && (
          <label className="flex items-center gap-1.5 text-[11.5px] text-faint">
            <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} />
            Resolved ({resolvedCount})
          </label>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4">
        {draft && (
          <form
            className="cw-comment cw-comment-new"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              edit((c) => [...c, { id: newId(), block: draft.block, quote: draft.quote, text: text.trim(), by: "you", at: Date.now() }], "Added a comment", draft.block);
              setText("");
              onDraftDone();
            }}
          >
            {draft.quote && <div className="cw-comment-quote">“{draft.quote.slice(0, 160)}”</div>}
            <textarea
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit();
                if (e.key === "Escape") onDraftDone();
              }}
              rows={3}
              placeholder="Write a comment"
              className="cw-textarea"
            />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button type="button" onClick={onDraftDone} className="cw-btn">
                Cancel
              </button>
              <button type="submit" className="cw-btn cw-btn-primary" disabled={!text.trim()}>
                Comment
              </button>
            </div>
          </form>
        )}
        {list.length === 0 && !draft && <p className="py-6 text-center text-[12px] leading-relaxed text-faint">Select text and press the comment button, or ask Spark to review the document.</p>}
        {list.map((c) => (
          <CommentCard key={c.id} c={c} edit={edit} />
        ))}
      </div>
    </div>
  );
}

function CommentCard({ c, edit }: { c: DocComment; edit: (fn: (c: DocComment[]) => DocComment[], label?: string, target?: string) => void }) {
  const [reply, setReply] = useState("");
  return (
    <div className={cx("cw-comment", c.resolved && "opacity-60")} onClick={() => jumpTo(c.block)}>
      <div className="flex items-center gap-2">
        <span className={cx("grid size-5 place-items-center rounded-full text-[10px] font-semibold", c.by === "spark" ? "cw-partner-mark" : "bg-hover text-muted")}>{c.by === "spark" ? "S" : "Y"}</span>
        <span className="text-[12px] font-medium">{c.by === "spark" ? "Spark" : "You"}</span>
        <span className="text-[11px] text-faint">{timeAgo(c.at)}</span>
        <span className="ml-auto flex gap-0.5" onClick={(e) => e.stopPropagation()}>
          <button className="cw-mini" title={c.resolved ? "Reopen" : "Resolve"} aria-label={c.resolved ? "Reopen" : "Resolve"} onClick={() => edit((l) => l.map((x) => (x.id === c.id ? { ...x, resolved: !x.resolved } : x)), c.resolved ? "Reopened a comment" : "Resolved a comment", c.block)}>
            {c.resolved ? <IconRefresh size={11} /> : <IconCheck size={11} />}
          </button>
          <button className="cw-mini" title="Delete" aria-label="Delete comment" onClick={() => edit((l) => l.filter((x) => x.id !== c.id), "Deleted a comment", c.block)}>
            <IconTrash size={11} />
          </button>
        </span>
      </div>
      {c.quote && <div className="cw-comment-quote">“{c.quote.slice(0, 160)}”</div>}
      <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed">{c.text}</p>
      {c.replies?.map((r, i) => (
        <div key={i} className="mt-2 border-l-2 border-line pl-2">
          <div className="text-[11px] text-faint">
            {r.by === "spark" ? "Spark" : "You"} · {timeAgo(r.at)}
          </div>
          <p className="whitespace-pre-wrap text-[12.5px] leading-relaxed">{r.text}</p>
        </div>
      ))}
      {!c.resolved && (
        <form
          className="mt-2"
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            if (!reply.trim()) return;
            edit((l) => l.map((x) => (x.id === c.id ? { ...x, replies: [...(x.replies ?? []), { by: "you", text: reply.trim(), at: Date.now() }] } : x)));
            setReply("");
          }}
        >
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply" className="cw-input w-full" />
        </form>
      )}
    </div>
  );
}

/* ---------------- version history ---------------- */

export function History({ id, d, onClose }: { id: string; d: DocData; onClose: () => void }) {
  const [list, setList] = useState<Version[] | null>(null);
  const [pick, setPick] = useState<Version | null>(null);
  const [name, setName] = useState("");
  const toast = useStore((s) => s.toast);
  const title = useCowork((s) => s.files[id]?.title ?? "");
  const load = () => void versionsOf(id).then(setList);
  useEffect(load, [id]);
  const diff = useMemo(() => {
    if (!pick) return null;
    const a = toMarkdown((pick.data as DocData).blocks).split("\n");
    const b = toMarkdown(d.blocks).split("\n");
    return diffLines(a, b);
  }, [pick, d.blocks]);
  const changed = diff?.filter((x) => x.op !== "same").length ?? 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center px-3 pb-2">
        <div className="cw-panel-title flex-1 !p-0">Version history</div>
        <button onClick={onClose} className="cw-mini" aria-label="Close">
          <IconX size={11} />
        </button>
      </div>
      <form
        className="flex gap-1.5 px-3 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          void saveVersion(id, name.trim() || undefined).then(() => {
            setName("");
            toast("Version saved.", "success");
            load();
          });
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this version (optional)" className="cw-input min-w-0 flex-1" />
        <button className="cw-btn cw-btn-primary" type="submit">
          Save
        </button>
      </form>
      {pick && diff ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-3 pb-2 text-[12px]">
            <button className="cw-btn" onClick={() => setPick(null)}>
              ← All versions
            </button>
            <span className="truncate text-faint">{changed ? `${changed} line${changed === 1 ? "" : "s"} differ from now` : "Same as now"}</span>
          </div>
          <div className="cw-diff min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {diff.map((x, i) =>
              x.op === "same" && !x.text.trim() ? null : (
                <div key={i} className={cx("cw-diff-line", x.op === "add" && "cw-diff-add", x.op === "del" && "cw-diff-del")}>
                  <span className="cw-diff-sign">{x.op === "add" ? "+" : x.op === "del" ? "−" : " "}</span>
                  {x.text || " "}
                </div>
              )
            )}
          </div>
          <div className="border-t border-line p-3">
            <p className="pb-2 text-[11.5px] text-faint">
              <span className="text-bad">−</span> only in the version · <span className="text-ok">+</span> only in the document now. Restoring saves the current one first.
            </p>
            <button
              className="cw-btn cw-btn-primary w-full"
              onClick={() => {
                restoreVersion(pick);
                toast(`Restored “${title}” to ${new Date(pick.at).toLocaleString()}.`, "success");
                setPick(null);
                setTimeout(load, 300);
              }}
            >
              Restore this version
            </button>
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list === null && <p className="px-2 text-[12px] text-faint">Loading…</p>}
          {list?.length === 0 && <p className="px-2 py-4 text-[12px] leading-relaxed text-faint">No versions yet. One is kept automatically every 10 minutes while you work, and you can save one any time (Ctrl+S).</p>}
          {list?.map((v) => (
            <button key={v.key} onClick={() => setPick(v)} className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-hover">
              <div className="text-[12.5px]">{v.name ?? (v.auto ? "Automatic snapshot" : "Saved version")}</div>
              <div className="text-[11px] text-faint">
                {new Date(v.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {timeAgo(v.at)}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
