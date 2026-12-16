/* One block of a Spark Doc, and how typing in it behaves. */

import { useShallow } from "zustand/react/shallow";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from "react";
import { diffWords } from "@/core/cowork/revert";
import { cleanHtml, escapeHtml, inlineHtml, newId, textOf, type BlockType, type DocBlock, type Embed, type Suggestion } from "@/core/cowork/types";
import { fromMarkdown } from "@/core/cowork/markdown";
import { useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconChevron, IconImage, IconPlus, IconTrash } from "../../icons";
import { cx } from "../../primitives";
import { EmbedView } from "../Embed";
import { safeHtml } from "../safe";
import { caretAtEnd, caretAtStart, caretOffset, caretOnEdgeLine, placeCaret, shrinkImage, splitAtCaret, textBeforeCaret } from "./caret";
import { highlight, LANGS } from "./highlight";

import { GlassDropdown } from "../../pickers";
export const TEXTY: BlockType[] = ["p", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "callout"];
const LISTY: BlockType[] = ["bullet", "number", "todo"];

export interface DocCtx {
  file: string;
  update(id: string, patch: Partial<DocBlock>, typing?: boolean): void;
  /** this block becomes these (the first keeps its id) */
  replace(id: string, blocks: DocBlock[], focus?: { id: string; at: number | "start" | "end" }): void;
  insertAfter(id: string | null, blocks: DocBlock[], focus?: "start" | "end"): void;
  remove(id: string, focusPrev?: boolean): void;
  focus(id: string, at: number | "start" | "end"): void;
  neighbour(id: string, dir: -1 | 1): DocBlock | undefined;
  slash: { open(id: string, el: HTMLElement): void; key(e: RKeyboardEvent): boolean; input(el: HTMLElement): void; close(): void };
  suggestionsOf(id: string): Suggestion[];
  accept(s: Suggestion): void;
  dismiss(s: Suggestion): void;
  activeSuggestion: string | null;
  commentCount(id: string): number;
  openComments(id: string): void;
  menu(id: string, at: DOMRect): void;
  pendingFocus: { current: { id: string; at: number | "start" | "end" } | null };
  numberOf(id: string): number;
  drag: { from: string | null; over: string | null; set(from: string | null, over: string | null): void; drop(): void };
}

export const Ctx = createContext<DocCtx>(null as unknown as DocCtx);

/* ---------------- a contentEditable that keeps the caret ---------------- */

function Editable({ html, onHtml, className, placeholder, block, onKeyDown, onPasteBlocks, tag = "div" }: { html: string; onHtml: (h: string) => void; className?: string; placeholder?: string; block: string; onKeyDown?: (e: RKeyboardEvent<HTMLElement>, el: HTMLElement) => void; onPasteBlocks?: (b: DocBlock[], el: HTMLElement) => void; tag?: "div" | "span" }) {
  const ref = useRef<HTMLElement>(null);
  const sent = useRef<string | null>(null);
  const ctx = useContext(Ctx);
  useLayoutEffect(() => {
    const el = ref.current!;
    if (html !== sent.current && el.innerHTML !== html) el.innerHTML = html;
    sent.current = html;
  }, [html]);
  useEffect(() => {
    const p = ctx.pendingFocus.current;
    if (p && p.id === block && ref.current && ref.current.dataset.first === "1") {
      ctx.pendingFocus.current = null;
      placeCaret(ref.current, p.at);
    }
  });
  const Tag = tag;
  return (
    <Tag
      ref={ref as never}
      data-first="1"
      data-edit={block}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      data-placeholder={placeholder}
      className={cx("cw-editable outline-none", className)}
      onInput={() => {
        const h = cleanHtml(ref.current!.innerHTML);
        sent.current = h;
        onHtml(h);
        ctx.slash.input(ref.current!);
      }}
      onKeyDown={(e) => onKeyDown?.(e, ref.current!)}
      onPaste={(e) => {
        const img = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
        if (img && onPasteBlocks) {
          e.preventDefault();
          void shrinkImage(img)
            .then((src) => ref.current && onPasteBlocks([{ id: newId(), type: "image", src, alt: img.name }], ref.current))
            .catch(() => useStore.getState().toast("That image couldn't be read. Try a PNG or JPEG.", "error"));
          return;
        }
        const text = e.clipboardData.getData("text/plain");
        if (!text) return;
        e.preventDefault();
        const blocks = /\n\s*\n|^#{1,3} |^\s*[-*] |^\s*\d+\. |^\|/m.test(text) && onPasteBlocks ? fromMarkdown(text) : null;
        if (blocks && blocks.length > 1) onPasteBlocks!(blocks, ref.current!);
        else document.execCommand("insertHTML", false, inlineHtml(text).replace(/<br>/g, " "));
      }}
    />
  );
}

/* ---------------- the block ---------------- */

export const Block = memo(function Block({ b, cursor }: { b: DocBlock; cursor?: string | null }) {
  const ctx = useContext(Ctx);
  const sugg = ctx.suggestionsOf(b.id);
  const [review, setReview] = useState(true);
  const comments = ctx.commentCount(b.id);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cursor && host.current) {
      const r = host.current.getBoundingClientRect();
      if (r.top < 60 || r.bottom > window.innerHeight - 40) host.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [cursor]);
  useEffect(() => setReview(true), [sugg.length]);

  const keys = (e: RKeyboardEvent<HTMLElement>, el: HTMLElement) => textKeys(e, el, b, ctx);
  const pasted = (blocks: DocBlock[], el: HTMLElement) => {
    const parts = splitAtCaret(el);
    const keep: DocBlock = { ...b, html: parts?.before ?? b.html };
    const tail: DocBlock[] = parts?.after ? [{ id: newId(), type: "p", html: parts.after }] : [];
    ctx.replace(b.id, [keep, ...blocks, ...tail], { id: blocks[blocks.length - 1].id, at: "end" });
  };

  let body: ReactNode;
  const showDiff = sugg.length > 0 && review && TEXTY.includes(b.type);
  if (showDiff) body = <DiffBody b={b} sugg={sugg} onEdit={() => setReview(false)} />;
  else
    switch (b.type) {
      case "h1":
      case "h2":
      case "h3":
        body = <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} onPasteBlocks={pasted} className={`cw-${b.type}`} placeholder={`Heading ${b.type[1]}`} />;
        break;
      case "bullet":
      case "number":
      case "todo":
        body = (
          <div className="flex items-start gap-2" style={{ paddingLeft: (b.indent ?? 0) * 26 }}>
            {b.type === "todo" ? (
              <input type="checkbox" checked={!!b.checked} onChange={(e) => ctx.update(b.id, { checked: e.target.checked })} className="cw-check mt-[0.42em] flex-none" aria-label="Done" />
            ) : (
              <span className="cw-marker w-5 flex-none select-none text-right text-faint">{b.type === "number" ? `${ctx.numberOf(b.id)}.` : ["•", "◦", "▪"][(b.indent ?? 0) % 3]}</span>
            )}
            <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} onPasteBlocks={pasted} className={cx("min-w-0 flex-1", b.type === "todo" && b.checked && "cw-done")} placeholder="List item" />
          </div>
        );
        break;
      case "quote":
        body = <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} onPasteBlocks={pasted} className="cw-quote" placeholder="Quote" />;
        break;
      case "callout":
        body = (
          <div className={cx("cw-callout flex gap-2.5", `cw-callout-${b.tone ?? "info"}`)}>
            <button className="cw-callout-icon flex-none select-none" onClick={() => ctx.update(b.id, { tone: b.tone === "info" || !b.tone ? "tip" : b.tone === "tip" ? "warning" : "info" })} title="Change the kind (info, tip, warning)" contentEditable={false}>
              {b.tone === "warning" ? "!" : b.tone === "tip" ? "✦" : "i"}
            </button>
            <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} onPasteBlocks={pasted} className="min-w-0 flex-1" placeholder="Callout" />
          </div>
        );
        break;
      case "code":
        body = <CodeBlock b={b} />;
        break;
      case "toggle":
        body = (
          <div className="cw-toggle">
            <div className="flex items-start gap-1.5">
              <button onClick={() => ctx.update(b.id, { open: !b.open })} className={cx("mt-[0.3em] grid size-5 flex-none place-items-center rounded text-faint transition-transform hover:bg-hover", b.open && "rotate-90")} aria-label={b.open ? "Collapse" : "Expand"} aria-expanded={!!b.open}>
                <IconChevron size={12} />
              </button>
              <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} className="min-w-0 flex-1 font-medium" placeholder="Toggle" />
            </div>
            {b.open && <EditableField block={`${b.id}:body`} html={b.body ?? ""} onHtml={(h) => ctx.update(b.id, { body: h }, true)} className="ml-6.5 mt-1 text-muted" placeholder="Hidden until opened" />}
          </div>
        );
        break;
      case "columns":
        body = (
          <div className="cw-columns group/cols relative grid gap-5" style={{ gridTemplateColumns: `repeat(${b.cols?.length ?? 2}, minmax(0, 1fr))` }}>
            {(b.cols ?? ["", ""]).map((c, i) => (
              <EditableField key={i} block={`${b.id}:${i}`} html={c} onHtml={(h) => ctx.update(b.id, { cols: (b.cols ?? ["", ""]).map((x, j) => (j === i ? h : x)) }, true)} className="cw-column" placeholder={`Column ${i + 1}`} />
            ))}
            <div className="absolute -right-8 top-0 hidden flex-col gap-1 group-hover/cols:flex">
              {(b.cols?.length ?? 2) < 4 && (
                <button className="cw-mini" title="Add a column" onClick={() => ctx.update(b.id, { cols: [...(b.cols ?? ["", ""]), ""] })}>
                  <IconPlus size={11} />
                </button>
              )}
              {(b.cols?.length ?? 2) > 2 && (
                <button className="cw-mini" title="Remove the last column" onClick={() => ctx.update(b.id, { cols: (b.cols ?? []).slice(0, -1) })}>
                  −
                </button>
              )}
            </div>
          </div>
        );
        break;
      case "table":
        body = <TableBlock b={b} />;
        break;
      case "image":
        body = <ImageBlock b={b} />;
        break;
      case "divider":
        body = <hr className="cw-hr" />;
        break;
      case "pagebreak":
        body = (
          <div className="cw-pagebreak" role="separator" aria-label="Page break">
            <span>Page break</span>
          </div>
        );
        break;
      case "embed":
        body = <EmbedBlock b={b} />;
        break;
      default:
        body = <Editable block={b.id} html={b.html ?? ""} onHtml={(h) => ctx.update(b.id, { html: h }, true)} onKeyDown={keys} onPasteBlocks={pasted} className="cw-p" placeholder="Type / for blocks, or just write" />;
    }

  const dragging = ctx.drag.over === b.id && ctx.drag.from !== b.id;
  return (
    <div
      ref={host}
      data-block={b.id}
      className={cx("cw-block group/block relative", `cw-b-${b.type}`, dragging && "cw-drop", cursor && "cw-spark-here")}
      onDragOver={(e) => {
        if (!ctx.drag.from) return;
        e.preventDefault();
        if (ctx.drag.over !== b.id) ctx.drag.set(ctx.drag.from, b.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        ctx.drag.drop();
      }}
    >
      <div className="cw-gutter" contentEditable={false}>
        <button className="cw-handle" title="Add a block below" aria-label="Add a block below" onClick={() => ctx.insertAfter(b.id, [{ id: newId(), type: "p", html: "" }], "start")}>
          <IconPlus size={13} />
        </button>
        <button
          className="cw-handle cursor-grab"
          title="Drag to move, click for options"
          aria-label="Block options"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", b.id);
            ctx.drag.set(b.id, null);
          }}
          onDragEnd={() => ctx.drag.set(null, null)}
          onClick={(e) => ctx.menu(b.id, e.currentTarget.getBoundingClientRect())}
        >
          <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true">
            {[2, 7, 12].flatMap((y) => [<circle key={`a${y}`} cx="2.5" cy={y} r="1.3" />, <circle key={`b${y}`} cx="7.5" cy={y} r="1.3" />])}
          </svg>
        </button>
      </div>
      {body}
      {comments > 0 && (
        <button className="cw-comment-badge" onClick={() => ctx.openComments(b.id)} title={`${comments} comment${comments === 1 ? "" : "s"}`} contentEditable={false}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          {comments}
        </button>
      )}
      {cursor && <span className="cw-spark-cursor">Spark · {cursor}</span>}
    </div>
  );
});

/** a contentEditable without block behaviour (columns, toggle bodies, table cells) */
function EditableField({ block, html, onHtml, className, placeholder }: { block: string; html: string; onHtml: (h: string) => void; className?: string; placeholder?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const sent = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (html !== sent.current && ref.current!.innerHTML !== html) ref.current!.innerHTML = html;
    sent.current = html;
  }, [html]);
  return (
    <div
      ref={ref}
      data-edit={block}
      contentEditable
      suppressContentEditableWarning
      data-placeholder={placeholder}
      className={cx("cw-editable outline-none", className)}
      onInput={() => {
        const h = cleanHtml(ref.current!.innerHTML);
        sent.current = h;
        onHtml(h);
      }}
      onPaste={(e) => {
        const t = e.clipboardData.getData("text/plain");
        if (!t) return;
        e.preventDefault();
        document.execCommand("insertHTML", false, inlineHtml(t));
      }}
    />
  );
}

/* ---------------- typing ---------------- */

function textKeys(e: RKeyboardEvent<HTMLElement>, el: HTMLElement, b: DocBlock, ctx: DocCtx) {
  if (ctx.slash.key(e)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const url = window.prompt("Link to (https://… or a Spark file link)");
    if (url && /^(https?:|mailto:|cowork:)/i.test(url.trim())) document.execCommand("createLink", false, url.trim());
    return;
  }
  if (mod && e.key.toLowerCase() === "e") {
    e.preventDefault();
    import("./caret").then((c) => c.toggleInline("code"));
    return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
    e.preventDefault();
    const parts = splitAtCaret(el);
    if (!parts) return;
    const empty = !textOf(b.html).trim() && !parts.after;
    if (LISTY.includes(b.type) && empty) {
      // an empty list item ends the list (or steps out a level)
      if ((b.indent ?? 0) > 0) ctx.update(b.id, { indent: (b.indent ?? 1) - 1 });
      else ctx.update(b.id, { type: "p", indent: undefined, checked: undefined });
      return;
    }
    const nextType: BlockType = LISTY.includes(b.type) ? b.type : "p";
    const next: DocBlock = { id: newId(), type: nextType, html: parts.after, ...(LISTY.includes(b.type) ? { indent: b.indent } : {}), ...(b.type === "todo" ? { checked: false } : {}) };
    ctx.replace(b.id, [{ ...b, html: parts.before }, next], { id: next.id, at: "start" });
    return;
  }
  if (e.key === "Backspace" && caretAtStart(el)) {
    if (b.type !== "p") {
      e.preventDefault();
      if (LISTY.includes(b.type) && (b.indent ?? 0) > 0) ctx.update(b.id, { indent: (b.indent ?? 1) - 1 });
      else ctx.update(b.id, { type: "p", indent: undefined, checked: undefined, tone: undefined });
      return;
    }
    const prev = ctx.neighbour(b.id, -1);
    if (prev && TEXTY.includes(prev.type)) {
      e.preventDefault();
      const at = textOf(prev.html).length;
      ctx.replace(prev.id, [{ ...prev, html: cleanHtml((prev.html ?? "") + (b.html ?? "")) }], { id: prev.id, at });
      ctx.remove(b.id);
      return;
    }
    if (prev && !textOf(b.html)) {
      e.preventDefault();
      ctx.remove(b.id, true);
    }
    return;
  }
  if (e.key === "Delete" && caretAtEnd(el)) {
    const next = ctx.neighbour(b.id, 1);
    if (next && TEXTY.includes(next.type)) {
      e.preventDefault();
      const at = textOf(b.html).length;
      ctx.replace(b.id, [{ ...b, html: cleanHtml((b.html ?? "") + (next.html ?? "")) }], { id: b.id, at });
      ctx.remove(next.id);
    }
    return;
  }
  if (e.key === "Tab") {
    const s = ctx.suggestionsOf(b.id)[0];
    if (s) {
      e.preventDefault();
      ctx.accept(s);
      return;
    }
    if (LISTY.includes(b.type)) {
      e.preventDefault();
      ctx.update(b.id, { indent: Math.max(0, Math.min(4, (b.indent ?? 0) + (e.shiftKey ? -1 : 1))) });
    }
    return;
  }
  if (e.key === "Escape") {
    const s = ctx.suggestionsOf(b.id)[0];
    if (s) {
      e.preventDefault();
      ctx.dismiss(s);
    }
    return;
  }
  if (e.key === "ArrowUp" && !e.shiftKey && caretOnEdgeLine(el, "top")) {
    const prev = ctx.neighbour(b.id, -1);
    if (prev) {
      e.preventDefault();
      ctx.focus(prev.id, "end");
    }
    return;
  }
  if (e.key === "ArrowDown" && !e.shiftKey && caretOnEdgeLine(el, "bottom")) {
    const next = ctx.neighbour(b.id, 1);
    if (next) {
      e.preventDefault();
      ctx.focus(next.id, "start");
    }
    return;
  }
  if (e.key === " " && b.type === "p") {
    // Markdown shortcuts at the start of a paragraph
    const before = textBeforeCaret(el);
    const map: Record<string, Partial<DocBlock>> = { "#": { type: "h1" }, "##": { type: "h2" }, "###": { type: "h3" }, "-": { type: "bullet" }, "*": { type: "bullet" }, "1.": { type: "number" }, "[]": { type: "todo", checked: false }, "[ ]": { type: "todo", checked: false }, ">": { type: "quote" }, "!": { type: "callout", tone: "info" } };
    const hit = map[before];
    if (hit && caretOffset(el) === before.length) {
      e.preventDefault();
      const rest = cleanHtml(el.innerHTML.replace(escapeHtml(before), ""));
      ctx.replace(b.id, [{ ...b, ...hit, html: rest }], { id: b.id, at: "start" });
    }
    return;
  }
  if (e.key === "`" && b.type === "p" && textBeforeCaret(el) === "``") {
    e.preventDefault();
    ctx.replace(b.id, [{ id: b.id, type: "code", text: textOf(b.html).replace(/^``/, ""), lang: "" }]);
    return;
  }
  if (e.key === "-" && b.type === "p" && textBeforeCaret(el) === "--" && !textOf(b.html).replace(/^--/, "")) {
    e.preventDefault();
    const next: DocBlock = { id: newId(), type: "p", html: "" };
    ctx.replace(b.id, [{ id: b.id, type: "divider" }, next], { id: next.id, at: "start" });
    return;
  }
  if (e.key === "/") {
    const before = textBeforeCaret(el);
    if (!before || /\s$/.test(before)) requestAnimationFrame(() => ctx.slash.open(b.id, el));
  }
}

/* ---------------- tracked changes, inline ---------------- */

function DiffBody({ b, sugg, onEdit }: { b: DocBlock; sugg: Suggestion[]; onEdit: () => void }) {
  const ctx = useContext(Ctx);
  const text = textOf(b.html);
  const s = sugg[0];
  const parts = s.find ? diffWords(s.find, s.replace) : diffWords(text, s.replace);
  const at = s.find ? text.indexOf(s.find) : 0;
  const active = ctx.activeSuggestion === s.id;
  const cls = b.type === "h1" || b.type === "h2" || b.type === "h3" ? `cw-${b.type}` : b.type === "quote" ? "cw-quote" : "cw-p";
  return (
    <div className={cx("cw-review", active && "cw-review-on")} onDoubleClick={onEdit}>
      <div className={cls}>
        {s.find && at > 0 && <span>{text.slice(0, at)}</span>}
        {parts.map((p, i) => (p.op === "same" ? <span key={i}>{p.text}</span> : p.op === "del" ? <del key={i}>{p.text}</del> : <ins key={i}>{p.text}</ins>))}
        {s.find && at >= 0 && <span>{text.slice(at + s.find.length)}</span>}
      </div>
      <div className="cw-review-bar" contentEditable={false}>
        <span className="truncate">
          {s.by === "spark" ? "Spark suggests" : "Suggested"}
          {s.note ? `: ${s.note}` : ""}
          {sugg.length > 1 ? ` (1 of ${sugg.length})` : ""}
        </span>
        <button onClick={() => ctx.accept(s)} className="cw-review-yes" title="Accept (Tab)">
          Accept <kbd>Tab</kbd>
        </button>
        <button onClick={() => ctx.dismiss(s)} className="cw-review-no" title="Dismiss (Esc)">
          Dismiss <kbd>Esc</kbd>
        </button>
        <button onClick={onEdit} className="cw-review-no" title="Edit the text yourself">
          Edit
        </button>
      </div>
    </div>
  );
}

/* ---------------- code ---------------- */

function CodeBlock({ b }: { b: DocBlock }) {
  const ctx = useContext(Ctx);
  const ta = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  useLayoutEffect(() => {
    const el = ta.current!;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight}px`;
  }, [b.text]);
  useEffect(() => {
    const p = ctx.pendingFocus.current;
    if (p?.id === b.id) {
      ctx.pendingFocus.current = null;
      ta.current?.focus();
    }
  });
  return (
    <div className="cw-code">
      <div className="cw-code-bar" contentEditable={false}>
        <GlassDropdown value={b.lang ?? ""} onChange={(e) => ctx.update(b.id, { lang: e.target.value || undefined })} aria-label="Language" className="cw-code-lang">
          {LANGS.map((l) => (
            <option key={l} value={l}>
              {l || "plain text"}
            </option>
          ))}
        </GlassDropdown>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(b.text ?? "").then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }).catch(() => undefined);
          }}
          className="cw-code-copy"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="relative">
        <pre className="cw-code-hl" aria-hidden="true" dangerouslySetInnerHTML={{ __html: `${highlight(b.text ?? "", b.lang)}\n` }} />
        <textarea
          ref={ta}
          data-edit={b.id}
          value={b.text ?? ""}
          spellCheck={false}
          onChange={(e) => ctx.update(b.id, { text: e.target.value }, true)}
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const el = e.currentTarget;
              const s = el.selectionStart;
              const v = el.value;
              ctx.update(b.id, { text: `${v.slice(0, s)}  ${v.slice(el.selectionEnd)}` }, true);
              requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
            }
            if (e.key === "Backspace" && !e.currentTarget.value) {
              e.preventDefault();
              ctx.replace(b.id, [{ id: b.id, type: "p", html: "" }], { id: b.id, at: "start" });
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              ctx.insertAfter(b.id, [{ id: newId(), type: "p", html: "" }], "start");
            }
          }}
          className="cw-code-input"
          placeholder="Code"
          aria-label="Code"
        />
      </div>
    </div>
  );
}

/* ---------------- tables ---------------- */

const SHADES = ["", "#6b9cff33", "#3fbf7f33", "#f5a52433", "#e5577c33", "#9b7bff33", "#8882"];

function TableBlock({ b }: { b: DocBlock }) {
  const ctx = useContext(Ctx);
  const rows = b.rows?.length ? b.rows : [["", ""], ["", ""]];
  const [at, setAt] = useState<[number, number] | null>(null);
  const set = (next: string[][], extra: Partial<DocBlock> = {}) => ctx.update(b.id, { rows: next, ...extra });
  const shade = b.shade ?? {};
  return (
    <div className="cw-table-wrap group/table">
      <table className="cw-table">
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => {
                const head = b.header !== false && r === 0;
                return (
                  <td key={c} className={cx(head && "cw-th", at && at[0] === r && at[1] === c && "cw-td-on")} style={{ background: shade[`${r},${c}`] || undefined }} onFocus={() => setAt([r, c])}>
                    <EditableField block={`${b.id}:${r}:${c}`} html={cell} onHtml={(h) => ctx.update(b.id, { rows: rows.map((x, i) => (i === r ? x.map((y, j) => (j === c ? h : y)) : x)) }, true)} placeholder={head ? "Header" : ""} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="cw-table-tools" contentEditable={false}>
        <button onClick={() => set([...rows.slice(0, (at?.[0] ?? rows.length - 1) + 1), rows[0].map(() => ""), ...rows.slice((at?.[0] ?? rows.length - 1) + 1)])}>+ Row</button>
        <button onClick={() => set(rows.map((x) => [...x.slice(0, (at?.[1] ?? x.length - 1) + 1), "", ...x.slice((at?.[1] ?? x.length - 1) + 1)]))}>+ Column</button>
        <button disabled={rows.length < 2} onClick={() => (set(rows.filter((_, i) => i !== (at?.[0] ?? rows.length - 1))), setAt(null))}>
          − Row
        </button>
        <button disabled={rows[0].length < 2} onClick={() => (set(rows.map((x) => x.filter((_, j) => j !== (at?.[1] ?? x.length - 1)))), setAt(null))}>
          − Column
        </button>
        <button onClick={() => ctx.update(b.id, { header: b.header === false })}>{b.header === false ? "Header row" : "No header"}</button>
        {at && (
          <span className="flex items-center gap-1 pl-1">
            {SHADES.map((c) => (
              <button
                key={c || "none"}
                title={c ? "Shade the cell" : "No shading"}
                aria-label={c ? "Shade the cell" : "No shading"}
                className="cw-swatch"
                style={{ background: c || "transparent" }}
                onClick={() => {
                  const next = { ...shade };
                  if (c) next[`${at[0]},${at[1]}`] = c;
                  else delete next[`${at[0]},${at[1]}`];
                  ctx.update(b.id, { shade: next });
                }}
              />
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------------- images ---------------- */

function ImageBlock({ b }: { b: DocBlock }) {
  const ctx = useContext(Ctx);
  const file = useRef<HTMLInputElement>(null);
  const toast = useStore((s) => s.toast);
  const [url, setUrl] = useState("");
  if (!b.src)
    return (
      <div className="cw-image-empty" contentEditable={false}>
        <IconImage size={18} className="text-faint" />
        <button onClick={() => file.current?.click()} className="cw-btn">
          Upload
        </button>
        <form
          className="flex min-w-0 flex-1 gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (/^https:\/\//.test(url.trim())) ctx.update(b.id, { src: url.trim() });
            else toast("Use an https:// address.", "error");
          }}
        >
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="…or paste an image address" className="cw-input min-w-0 flex-1" />
        </form>
        <input
          ref={file}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void shrinkImage(f).then((src) => ctx.update(b.id, { src, alt: b.alt || f.name.replace(/\.\w+$/, "") }), (err) => toast((err as Error).message, "error"));
          }}
        />
      </div>
    );
  return (
    <figure className="cw-figure" contentEditable={false}>
      <img src={b.src} alt={b.alt ?? ""} style={{ width: `${b.width ?? 100}%` }} draggable={false} />
      <div className="cw-figure-tools">
        <input type="range" min={20} max={100} step={5} value={b.width ?? 100} onChange={(e) => ctx.update(b.id, { width: Number(e.target.value) })} aria-label="Width" />
        <input value={b.alt ?? ""} onChange={(e) => ctx.update(b.id, { alt: e.target.value }, true)} placeholder="Caption / description" className="cw-input" />
        <button onClick={() => ctx.update(b.id, { src: "" })} title="Replace" className="cw-mini">
          <IconTrash size={11} />
        </button>
      </div>
      {b.alt && <figcaption>{b.alt}</figcaption>}
    </figure>
  );
}

/* ---------------- a live piece of a sheet ---------------- */

function EmbedBlock({ b }: { b: DocBlock }) {
  const ctx = useContext(Ctx);
  const files = useCowork(useShallow((s) => Object.values(s.files).filter((f) => (f.kind === "sheet" || f.kind === "motion") && !f.trashed)));
  const e = b.embed;
  const file = e ? files.find((f) => f.id === e.file) : undefined;
  const set = (p: Partial<Embed>) => ctx.update(b.id, { embed: { file: "", ...e, ...p } as Embed });
  const charts = file?.kind === "sheet" ? (file.data as import("@/core/cowork/types").BookData).sheets.flatMap((s) => (s.charts ?? []).map((c) => ({ ...c, sheet: s.name }))) : [];
  const motion = file?.kind === "motion" ? (file.data as import("@/core/cowork/types").MotionData) : null;
  return (
    <div className="cw-embed" contentEditable={false}>
      <div className="cw-embed-bar">
        <GlassDropdown value={e?.file ?? ""} onChange={(x) => set({ file: x.target.value, chart: undefined, range: "A1:D6" })} aria-label="Linked file" className="cw-code-lang">
          <option value="">Pick a spreadsheet or animation…</option>
          {(["sheet", "motion"] as const).map((k) =>
            files.some((f) => f.kind === k) ? (
              <optgroup key={k} label={k === "sheet" ? "Spark Sheets" : "Spark Motion"}>
                {files
                  .filter((f) => f.kind === k)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
              </optgroup>
            ) : null
          )}
        </GlassDropdown>
        {file?.kind === "sheet" && (
          <GlassDropdown value={e?.chart ? `c:${e.chart}` : "range"} onChange={(x) => (x.target.value === "range" ? set({ chart: undefined, range: e?.range ?? "A1:D6" }) : set({ chart: x.target.value.slice(2) }))} aria-label="What to show" className="cw-code-lang">
            <option value="range">A table of cells</option>
            {charts.map((c) => (
              <option key={c.id} value={`c:${c.id}`}>
                Chart: {c.title || `${c.type} of ${c.range}`} ({c.sheet})
              </option>
            ))}
          </GlassDropdown>
        )}
        {file?.kind === "sheet" && !e?.chart && <input defaultValue={e?.range ?? "A1:D6"} onBlur={(x) => set({ range: x.target.value.toUpperCase() })} className="cw-input w-24" aria-label="Range" />}
        <span className="ml-auto text-[11px] text-faint">{motion ? "Live Motion frame" : "Live from Spark Sheets"}</span>
      </div>
      {file && e ? (
        <EmbedView embed={e} width={motion ? 680 : e.chart ? 620 : 680} height={motion ? Math.round((680 * motion.h) / Math.max(1, motion.w)) : e.chart ? 300 : 420} colors={{ fg: "var(--color-fg)", muted: "var(--color-faint)", grid: "var(--color-line-strong)" }} />
      ) : (
        <div className="px-3 py-6 text-center text-[12.5px] text-faint">Choose a spreadsheet to show one of its charts or a range of cells, or a Spark Motion animation to play here. It stays in sync.</div>
      )}
    </div>
  );
}

export const renderInline = (html: string | undefined) => ({ __html: safeHtml(html) });
