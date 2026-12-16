/* Spark Docs: a block editor with a "/" menu, tracked suggestions, comments, an outline,
   version history and AI quick actions on any selection. */

import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { blockText, replaceIn } from "@/core/cowork/markdown";
import { countWords, inlineHtml, newId, textOf, type DocBlock, type DocData, type Suggestion } from "@/core/cowork/types";
import { change, openFile, patchMeta, redo, saveVersion, setFocus, undo, useCowork, canUndo, canRedo } from "@/state/cowork";
import { desktop } from "@/core/platform";
import { useStore } from "@/state/store";
import { IconChevronDown, IconDownload, IconRedo, IconSpark, IconUndo } from "../../icons";
import { cx, useDismiss } from "../../primitives";
import { Menu } from "../Menu";
import { Block, Ctx, TEXTY, type DocCtx } from "./Block";
import { caretOffset, deleteBack, placeCaret, selectionBlock, textBeforeCaret, toggleInline } from "./caret";
import { Comments, History, jumpTo, Outline } from "./DocPanels";
import { blockOf, KINDS, matchKinds, type BlockKind } from "./slash";
import { geometry, paginate } from "./paginate";

import { GlassDropdown } from "../../pickers";
type Panel = "comments" | "history" | null;
const UI_KEY = "spark.v7.cowork.docui";
const savedUi = (() => {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") as { outline?: boolean; panel?: Panel };
  } catch {
    return {};
  }
})();

const QUICK: { id: string; label: string; prompt: string }[] = [
  { id: "rewrite", label: "Rewrite", prompt: "Rewrite this passage so it reads more clearly and naturally. Keep its meaning and length." },
  { id: "expand", label: "Expand", prompt: "Expand this passage with more detail and a concrete example, about twice as long. Keep its voice." },
  { id: "summarize", label: "Summarize", prompt: "Summarize this passage in one or two sentences." },
  { id: "grammar", label: "Fix grammar", prompt: "Fix spelling, grammar and punctuation only. Change nothing else." },
  { id: "concise", label: "Make concise", prompt: "Make this passage shorter and tighter without losing anything important." },
  { id: "formal", label: "More formal", prompt: "Rewrite this passage in a more formal, professional tone." },
  { id: "friendly", label: "More friendly", prompt: "Rewrite this passage in a warmer, friendlier tone." },
];
const LANGS = ["English", "Spanish", "French", "German", "Norwegian", "Swedish", "Italian", "Portuguese", "Dutch", "Polish", "Japanese", "Chinese", "Korean", "Arabic", "Hindi", "Ukrainian"];

export default function DocEditor({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "doc") return null;
  return <DocInner id={id} d={f.data} title={f.title} />;
}

function DocInner({ id, d, title }: { id: string; d: DocData; title: string }) {
  const toast = useStore((s) => s.toast);
  const dataRef = useRef(d);
  dataRef.current = d;
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ id: string; at: number | "start" | "end" } | null>(null);
  const [outline, setOutline] = useState(savedUi.outline ?? true);
  const [panel, setPanel] = useState<Panel>(savedUi.panel ?? null);
  const [draft, setDraft] = useState<{ block: string; quote?: string } | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [slash, setSlash] = useState<{ block: string; start: number; query: string; index: number; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ block: string; x: number; y: number } | null>(null);
  const [bubble, setBubble] = useState<{ block: string; text: string; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState<{ label: string; ac: AbortController } | null>(null);
  const [drag, setDragState] = useState<{ from: string | null; over: string | null }>({ from: null, over: null });
  const [current, setCurrent] = useState<string | null>(null);
  const [, tick] = useState(0);
  const cursor = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));

  useEffect(() => localStorage.setItem(UI_KEY, JSON.stringify({ outline, panel })), [outline, panel]);
  // the partner's marker fades after a few seconds
  useEffect(() => {
    if (!cursor) return;
    const t = setTimeout(() => tick((n) => n + 1), 8100 - (Date.now() - cursor.at));
    return () => clearTimeout(t);
  }, [cursor]);

  const edit = useCallback((fn: (x: DocData) => DocData, opts?: Parameters<typeof change>[2]) => change<DocData>(id, fn, opts), [id]);

  /* ---------------- suggestions ---------------- */

  const live = useMemo(() => {
    const byId = new Map(d.blocks.map((b) => [b.id, b]));
    return d.suggestions.filter((s) => {
      const b = byId.get(s.block);
      return !!b && (!s.find || blockText(b).includes(s.find));
    });
  }, [d.blocks, d.suggestions]);
  const ordered = useMemo(() => {
    const order = new Map(d.blocks.map((b, i) => [b.id, i]));
    return [...live].sort((a, b) => (order.get(a.block) ?? 0) - (order.get(b.block) ?? 0) || a.at - b.at);
  }, [live, d.blocks]);

  const accept = useCallback(
    (s: Suggestion) =>
      edit(
        (x) => {
          const i = x.blocks.findIndex((b) => b.id === s.block);
          const suggestions = x.suggestions.filter((y) => y.id !== s.id);
          if (i < 0) return { ...x, suggestions };
          const b = x.blocks[i];
          const nb = !s.find ? { ...b, ...(b.type === "code" ? { text: s.replace } : { html: inlineHtml(s.replace) }) } : replaceIn(b, s.find, s.replace);
          if (!nb) return { ...x, suggestions };
          const gone = !s.replace && !blockText(nb).trim() && TEXTY.includes(b.type);
          const blocks = gone ? x.blocks.filter((_, j) => j !== i) : x.blocks.map((y, j) => (j === i ? nb : y));
          return { ...x, blocks, suggestions };
        },
        { label: `Accepted: ${s.replace ? `“${s.replace.slice(0, 40)}”` : "a deletion"}`, target: s.block }
      ),
    [edit]
  );
  const dismiss = useCallback((s: Suggestion) => edit((x) => ({ ...x, suggestions: x.suggestions.filter((y) => y.id !== s.id) })), [edit]);

  /* ---------------- blocks ---------------- */

  const numbers = useMemo(() => {
    const m = new Map<string, number>();
    const counters: number[] = [];
    for (const b of d.blocks) {
      if (b.type !== "number") {
        if (b.type !== "bullet" && b.type !== "todo") counters.length = 0;
        continue;
      }
      const lv = b.indent ?? 0;
      counters.length = lv + 1;
      counters[lv] = (counters[lv] ?? 0) + 1;
      m.set(b.id, counters[lv]);
    }
    return m;
  }, [d.blocks]);

  const focus = useCallback((bid: string, at: number | "start" | "end") => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-edit="${CSS.escape(bid)}"]`);
    if (el) {
      if (el instanceof HTMLTextAreaElement) el.focus();
      else placeCaret(el, at);
    } else pendingFocus.current = { id: bid, at };
  }, []);

  const ctx: DocCtx = useMemo(
    () => ({
      file: id,
      update: (bid, patch, typing) =>
        edit((x) => {
          // a block that's gone (or a patch that changes nothing) makes no undo step
          const old = x.blocks.find((b) => b.id === bid);
          if (!old || Object.entries(patch).every(([k, v]) => old[k as keyof DocBlock] === v)) return x;
          return { ...x, blocks: x.blocks.map((b) => (b.id === bid ? { ...b, ...patch } : b)) };
        }, typing ? { coalesce: `t:${bid}` } : undefined),
      replace: (bid, blocks, at) => {
        if (at) pendingFocus.current = at;
        edit((x) => {
          const i = x.blocks.findIndex((b) => b.id === bid);
          if (i < 0) return x;
          return { ...x, blocks: [...x.blocks.slice(0, i), ...blocks, ...x.blocks.slice(i + 1)] };
        });
        if (at) requestAnimationFrame(() => pendingFocus.current && focus(pendingFocus.current.id, pendingFocus.current.at));
      },
      insertAfter: (bid, blocks, at) => {
        edit((x) => {
          const i = bid ? x.blocks.findIndex((b) => b.id === bid) : x.blocks.length - 1;
          return { ...x, blocks: [...x.blocks.slice(0, i + 1), ...blocks, ...x.blocks.slice(i + 1)] };
        });
        if (at && blocks[0]) {
          pendingFocus.current = { id: blocks[0].id, at };
          requestAnimationFrame(() => pendingFocus.current && focus(pendingFocus.current.id, pendingFocus.current.at));
        }
      },
      remove: (bid, focusPrev) => {
        const i = dataRef.current.blocks.findIndex((b) => b.id === bid);
        const prev = dataRef.current.blocks[i - 1];
        edit((x) => ({ ...x, blocks: x.blocks.filter((b) => b.id !== bid), suggestions: x.suggestions.filter((s) => s.block !== bid) }));
        if (focusPrev && prev) requestAnimationFrame(() => focus(prev.id, "end"));
      },
      focus,
      neighbour: (bid, dir) => {
        const bs = dataRef.current.blocks;
        const i = bs.findIndex((b) => b.id === bid);
        return bs[i + dir];
      },
      slash: {
        open: (bid, el) => {
          const sel = window.getSelection();
          const r = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : el.getBoundingClientRect();
          const start = caretOffset(el) - 1;
          if (start < 0 || textBeforeCaret(el).slice(-1) !== "/") return;
          setSlash({ block: bid, start, query: "", index: 0, x: r.left, y: r.bottom + 6 });
        },
        key: (e: RKeyboardEvent) => slashKey.current(e),
        input: (el) => slashInput.current(el),
        close: () => setSlash(null),
      },
      suggestionsOf: (bid) => ordered.filter((s) => s.block === bid),
      accept,
      dismiss,
      activeSuggestion: ordered[0]?.id ?? null,
      commentCount: (bid) => d.comments.filter((c) => c.block === bid && !c.resolved).length,
      openComments: (bid) => {
        setPanel("comments");
        setOnly(bid);
      },
      menu: (bid, r) => setMenu({ block: bid, x: r.right + 6, y: r.top }),
      pendingFocus,
      numberOf: (bid) => numbers.get(bid) ?? 1,
      drag: {
        from: drag.from,
        over: drag.over,
        set: (from, over) => setDragState({ from, over }),
        drop: () => {
          const { from, over } = drag;
          setDragState({ from: null, over: null });
          if (!from || !over || from === over) return;
          edit(
            (x) => {
              const moving = x.blocks.find((b) => b.id === from);
              if (!moving) return x;
              const rest = x.blocks.filter((b) => b.id !== from);
              const at = rest.findIndex((b) => b.id === over);
              const fromI = x.blocks.findIndex((b) => b.id === from);
              const overI = x.blocks.findIndex((b) => b.id === over);
              const i = overI > fromI ? at + 1 : at;
              return { ...x, blocks: [...rest.slice(0, i), moving, ...rest.slice(i)] };
            },
            { label: "Moved a block", target: from }
          );
        },
      },
    }),
    [id, edit, focus, ordered, accept, dismiss, d.comments, numbers, drag]
  );

  /* ---------------- the "/" menu ---------------- */

  const items = slash ? matchKinds(slash.query) : [];
  const pick = (k: BlockKind) => {
    if (!slash) return;
    const s = slash;
    setSlash(null);
    const el = scroller.current?.querySelector<HTMLElement>(`[data-edit="${CSS.escape(s.block)}"]`);
    if (el) deleteBack(s.query.length + 1);
    const html = el ? el.innerHTML : "";
    const b = dataRef.current.blocks.find((x) => x.id === s.block);
    if (!b) return;
    const empty = !textOf(html).trim();
    if (empty) {
      const nb = blockOf(k, { ...b, html: "" });
      ctx.replace(b.id, [nb], { id: nb.id, at: "start" });
    } else {
      ctx.update(b.id, { html });
      ctx.insertAfter(b.id, [blockOf(k)], "start");
    }
  };
  const slashKey = useRef<(e: RKeyboardEvent) => boolean>(() => false);
  slashKey.current = (e) => {
    if (!slash) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(1, items.length);
      setSlash({ ...slash, index: (slash.index + (e.key === "ArrowDown" ? 1 : -1) + n) % n });
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      if (!items.length) {
        setSlash(null);
        return false;
      }
      e.preventDefault();
      pick(items[Math.min(slash.index, items.length - 1)]);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setSlash(null);
      return true;
    }
    return false;
  };
  const slashInput = useRef<(el: HTMLElement) => void>(() => undefined);
  slashInput.current = (el) => {
    if (!slash || el.dataset.edit !== slash.block) return;
    const before = textBeforeCaret(el);
    if (before.length <= slash.start || before[slash.start] !== "/") return setSlash(null);
    const q = before.slice(slash.start + 1);
    if (q.length > 24 || /\s{2}|\n/.test(q)) return setSlash(null);
    setSlash({ ...slash, query: q, index: 0 });
  };

  /* ---------------- selection: the quick-action bubble and the AI's focus ---------------- */

  useEffect(() => {
    let t = 0;
    const on = () => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        const s = selectionBlock();
        const inside = s && scroller.current?.contains(s.el);
        if (inside) {
          setBubble({ block: s.id, text: s.text.trim(), x: s.rect.left + s.rect.width / 2, y: s.rect.top });
          setFocus({ file: id, target: `block ${s.id}`, selection: s.text.trim() });
        } else {
          setBubble((b) => (b && !document.activeElement?.closest(".cw-bubble") ? null : b));
          const sel = window.getSelection();
          const host = sel?.anchorNode ? (sel.anchorNode.nodeType === 1 ? (sel.anchorNode as HTMLElement) : sel.anchorNode.parentElement)?.closest<HTMLElement>("[data-block]") : null;
          if (host && scroller.current?.contains(host)) {
            setCurrent(host.dataset.block!);
            setFocus({ file: id, target: `block ${host.dataset.block}` });
          }
        }
      }, 120);
    };
    document.addEventListener("selectionchange", on);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", on);
    };
  }, [id]);
  useEffect(() => () => setFocus(null), []);

  const quick = async (q: { id: string; label: string; prompt: string }, target = bubble) => {
    if (!target || busy) return;
    const b = dataRef.current.blocks.find((x) => x.id === target.block);
    if (!b) return;
    const text = target.text;
    const whole = blockText(b);
    const find = whole.includes(text) ? text : whole.replace(/\s+/g, " ").includes(text.replace(/\s+/g, " ")) ? "" : null;
    if (find === null) return toast("Select text inside one block for quick actions.", "error");
    const ac = new AbortController();
    setBusy({ label: q.label, ac });
    setBubble(null);
    try {
      const system =
        "You edit one passage of a user's document. Reply with only the new passage: no quotes around it, no preamble, no notes or explanations. Keep the original's language unless asked to translate. Plain text; use **bold** or *italic* only where the original had emphasis.";
      let out = (await useStore.getState().quickAsk(system, `${q.prompt}\n\nPassage:\n${text}`, ac.signal)).trim();
      out = out.replace(/^["“'`]+|["”'`]+$/g, "").trim();
      if (!out) throw new Error("The model sent back nothing.");
      if (out === text) {
        toast("Spark found nothing to change.", "info");
        return;
      }
      edit((x) => ({ ...x, suggestions: [...x.suggestions, { id: newId(), block: b.id, find: find || "", replace: out, note: q.label, by: "spark", at: Date.now() }] }), { label: `Spark: ${q.label.toLowerCase()} (suggested)`, by: "spark", target: b.id });
    } catch (e) {
      if (!ac.signal.aborted) toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const askPartner = (prompt: string) => {
    useCowork.setState({ drawer: true });
    void useStore.getState().send(prompt, []);
  };

  /* ---------------- keys for the whole document ---------------- */

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && (k === "z" || k === "y")) {
      e.preventDefault();
      const redoing = k === "y" || e.shiftKey;
      if (redoing ? redo(id) : undo(id)) setSlash(null);
      return;
    }
    if (mod && k === "s") {
      e.preventDefault();
      void saveVersion(id, "Saved by you").then(
        () => toast("Version saved.", "success"),
        () => toast("The version couldn't be saved. Your document is unchanged.", "error")
      );
      return;
    }
    if (mod && e.altKey && k === "m") {
      e.preventDefault();
      const s = selectionBlock();
      if (s) {
        setDraft({ block: s.id, quote: s.text.trim() });
        setPanel("comments");
      }
    }
    const editing = (e.target as HTMLElement).closest("[contenteditable],input,textarea,select");
    if (!editing && ordered[0] && (e.key === "Tab" || e.key === "Escape")) {
      e.preventDefault();
      if (e.key === "Tab") accept(ordered[0]);
      else dismiss(ordered[0]);
    }
  };

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("cowork:")) {
      e.preventDefault();
      const target = href.slice(7).replace(/^\/\//, "");
      if (useCowork.getState().files[target]) openFile(target);
      else toast("That file isn't here any more.", "error");
    } else if ((e.ctrlKey || e.metaKey || !(e.target as HTMLElement).closest("[contenteditable]")) && /^https?:/.test(href)) {
      e.preventDefault();
      if (desktop) void desktop.openExternal(href);
      else window.open(href, "_blank", "noopener,noreferrer");
    }
  };

  // A4 sheets: the scroller's width sets the sheet size, the flow's layout sets the page count
  const paper = useStore((s) => s.settings.docPaper);
  const flow = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(900);
  const [pages, setPages] = useState(1);
  const geo = useMemo(() => geometry(avail), [avail]);
  const relayout = useCallback(() => {
    if (!flow.current) return;
    const n = paginate(flow.current, geo);
    setPages((p) => (p === n ? p : n));
  }, [geo]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    setAvail(el.clientWidth);
    const ro = new ResizeObserver(() => setAvail(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(relayout); // every render: blocks, title, header changes
  const relayoutRef = useRef(relayout);
  relayoutRef.current = relayout;
  useEffect(() => {
    const el = flow.current;
    if (!el) return;
    let raf = 0;
    // layout changes no render announces: images loading, fonts arriving, embeds sizing up
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => relayoutRef.current());
    });
    ro.observe(el);
    return () => (cancelAnimationFrame(raf), ro.disconnect());
  }, []);

  const counts = useMemo(() => countWords(d.blocks.map(blockText).join("\n")), [d.blocks]);
  const selCount = bubble ? countWords(bubble.text).words : 0;
  const openComments = d.comments.filter((c) => !c.resolved).length;
  const cur = current ? d.blocks.find((b) => b.id === current) : undefined;

  return (
    <Ctx.Provider value={ctx}>
      <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
        <Toolbar
          id={id}
          d={d}
          cur={cur}
          outline={outline}
          setOutline={setOutline}
          panel={panel}
          setPanel={(p) => (setPanel(p), setOnly(null))}
          openComments={openComments}
          onComment={() => {
            const s = selectionBlock();
            setDraft(s ? { block: s.id, quote: s.text.trim() } : cur ? { block: cur.id } : null);
            setPanel("comments");
          }}
          onAsk={askPartner}
          title={title}
        />
        {ordered.length > 0 && (
          <div className="cw-reviewbar">
            <IconSpark size={13} className="text-spark" />
            <span>
              {ordered.length} suggested change{ordered.length === 1 ? "" : "s"}
            </span>
            <button onClick={() => jumpTo(ordered[0].block)}>Go to next</button>
            <button onClick={() => ordered.forEach((s) => accept(s))}>Accept all</button>
            <button onClick={() => edit((x) => ({ ...x, suggestions: [] }), { label: "Dismissed all suggestions" })}>Dismiss all</button>
            <span className="ml-auto text-faint">
              <kbd className="cw-kbd">Tab</kbd> accept · <kbd className="cw-kbd">Esc</kbd> dismiss
            </span>
          </div>
        )}
        <div className="flex min-h-0 flex-1">
          {outline && <Outline d={d} scroller={scroller} />}
          <div ref={scroller} data-paper={paper} className="cw-doc-scroll min-w-0 flex-1 overflow-y-auto" onClick={onClick} onScroll={() => (setBubble(null), setMenu(null), setSlash(null))}>
            <div className="cw-sheets" style={{ width: geo.width, height: pages * (geo.height + geo.gap) - geo.gap }}>
              {Array.from({ length: pages }, (_, i) => (
                <div key={i} className="cw-sheet" style={{ top: i * (geo.height + geo.gap), height: geo.height }} aria-hidden="true">
                  {d.header && (
                    <div className="cw-sheet-header" style={{ height: geo.top, padding: `0 ${geo.side}px` }}>
                      {d.header}
                    </div>
                  )}
                  {(d.footer || d.pageNumbers) && (
                    <div className="cw-sheet-footer" style={{ height: geo.bottom, padding: `0 ${geo.side}px` }}>
                      <span>{d.footer}</span>
                      {d.pageNumbers && (
                        <span>
                          {i + 1} / {pages}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <div ref={flow} className="cw-flow" style={{ padding: `${geo.top}px ${geo.side}px 0` }}>
              <input
                value={title}
                onChange={(e) => patchMeta(id, { title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "ArrowDown") {
                    e.preventDefault();
                    if (d.blocks[0]) focus(d.blocks[0].id, "start");
                    else ctx.insertAfter(null, [{ id: newId(), type: "p", html: "" }], "start");
                  }
                }}
                placeholder="Untitled"
                className="cw-title"
                aria-label="Title"
              />
              {d.blocks.map((b) => (
                <Block key={b.id} b={b} cursor={cursor?.target === b.id ? cursor.label : null} />
              ))}
              <div
                className="cw-page-end"
                onClick={() => {
                  const last = d.blocks[d.blocks.length - 1];
                  if (last && TEXTY.includes(last.type) && !textOf(last.html)) focus(last.id, "end");
                  else ctx.insertAfter(null, [{ id: newId(), type: "p", html: "" }], "start");
                }}
              >
                {d.blocks.length === 0 && <span className="text-faint">Click to start writing, or type / for blocks.</span>}
              </div>
              </div>
            </div>
          </div>
          {panel && (
            <aside className="cw-side-panel">
              {panel === "comments" ? <Comments id={id} d={d} draft={draft} onDraftDone={() => setDraft(null)} only={only} /> : <History id={id} d={d} onClose={() => setPanel(null)} />}
              {panel === "comments" && only && (
                <button className="cw-btn mx-3 mb-3" onClick={() => setOnly(null)}>
                  Show all comments
                </button>
              )}
            </aside>
          )}
        </div>
        <div className="cw-status">
          <span>{counts.words.toLocaleString()} words</span>
          <span>{counts.chars.toLocaleString()} characters</span>
          <span>{counts.minutes} min read</span>
          {selCount > 0 && <span className="text-fg">{selCount} selected</span>}
          {busy && (
            <span className="flex items-center gap-1.5 text-spark">
              <span className="cw-live size-1.5 rounded-full bg-spark" /> Spark: {busy.label.toLowerCase()}…
              <button className="underline" onClick={() => busy.ac.abort()}>
                Stop
              </button>
            </span>
          )}
          <span className="ml-auto">{d.blocks.length} blocks</span>
        </div>

        {slash && items.length > 0 && (
          <div className="cw-float cw-slash" style={{ left: Math.min(slash.x, window.innerWidth - 300), top: Math.min(slash.y, window.innerHeight - 340) }} role="listbox" onMouseDown={(e) => e.preventDefault()}>
            <div className="cw-float-title">{slash.query ? `Blocks matching “${slash.query}”` : "Add a block"}</div>
            {items.map((k, i) => (
              <button key={k.id} role="option" aria-selected={i === slash.index} className={cx("cw-slash-item", i === slash.index && "cw-slash-on")} onMouseEnter={() => setSlash({ ...slash, index: i })} onClick={() => pick(k)}>
                <span className="cw-slash-icon">{kindGlyph(k.id)}</span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] text-fg">{k.label}</span>
                  <span className="block truncate text-[11px] text-faint">{k.hint}</span>
                </span>
              </button>
            ))}
          </div>
        )}

        {bubble && !slash && (
          <Bubble
            x={bubble.x}
            y={bubble.y}
            busy={!!busy}
            onQuick={(q) => void quick(q)}
            onTranslate={(lang) => void quick({ id: "translate", label: `Translate to ${lang}`, prompt: `Translate this passage into ${lang}. Keep its tone and formatting.` })}
            onComment={() => {
              setDraft({ block: bubble.block, quote: bubble.text });
              setPanel("comments");
              setBubble(null);
            }}
            onAsk={() => {
              askPartner(`About this passage in “${title}” (block ${bubble.block}): “${bubble.text.slice(0, 1200)}”\n\n`);
              setBubble(null);
            }}
          />
        )}

        {menu && <BlockMenu at={menu} onClose={() => setMenu(null)} ctx={ctx} d={d} edit={edit} askPartner={askPartner} title={title} onComment={(b) => (setDraft({ block: b }), setPanel("comments"))} />}
      </div>
    </Ctx.Provider>
  );
}

function kindGlyph(id: string): string {
  return (
    {
      p: "¶",
      h1: "H1",
      h2: "H2",
      h3: "H3",
      bullet: "•",
      number: "1.",
      todo: "☑",
      quote: "❝",
      info: "i",
      tip: "✦",
      warning: "!",
      toggle: "▸",
      code: "</>",
      table: "▦",
      columns: "▥",
      columns3: "▥",
      image: "▨",
      embed: "◔",
      divider: "—",
      pagebreak: "⤓",
    } as Record<string, string>
  )[id] ?? "·";
}

/* ---------------- the toolbar ---------------- */

const STYLES: [string, string][] = [
  ["p", "Text"],
  ["h1", "Heading 1"],
  ["h2", "Heading 2"],
  ["h3", "Heading 3"],
  ["bullet", "Bulleted list"],
  ["number", "Numbered list"],
  ["todo", "Checklist"],
  ["quote", "Quote"],
  ["info", "Callout"],
];

function Toolbar(p: { id: string; d: DocData; cur?: DocBlock; outline: boolean; setOutline: (v: boolean) => void; panel: Panel; setPanel: (p: Panel) => void; openComments: number; onComment: () => void; onAsk: (prompt: string) => void; title: string }) {
  const { id, d, cur } = p;
  const ctx = useCtx();
  useCowork((s) => s.files[id]?.updatedAt); // keeps undo/redo buttons current
  const styleOf = cur ? (cur.type === "callout" ? "info" : cur.type) : "p";
  const fmt = (tag: Parameters<typeof toggleInline>[0]) => (e: React.MouseEvent) => {
    e.preventDefault();
    toggleInline(tag);
  };
  const toast = useStore((s) => s.toast);
  const doExport = async (fmtName: string) => {
    const f = useCowork.getState().files[id];
    if (!f) return;
    try {
      const io = await import("../io");
      await io.exportFile(f, fmtName);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, "error");
    }
  };
  return (
    <div className="cw-toolbar" role="toolbar" aria-label="Document" onMouseDown={(e) => (e.target as HTMLElement).closest("button") && e.preventDefault()}>
      <button className="cw-tool" onClick={() => undo(id)} disabled={!canUndo(id)} title="Undo (Ctrl+Z)" aria-label="Undo">
        <IconUndo size={14} />
      </button>
      <button className="cw-tool" onClick={() => redo(id)} disabled={!canRedo(id)} title="Redo (Ctrl+Y)" aria-label="Redo">
        <IconRedo size={14} />
      </button>
      <span className="cw-sep" />
      <GlassDropdown
        className="cw-select w-[130px]"
        value={TEXTY.includes(cur?.type ?? "p") ? styleOf : ""}
        disabled={!cur || !TEXTY.includes(cur.type)}
        onChange={(e) => {
          if (!cur) return;
          const k = KINDS.find((x) => x.id === e.target.value);
          if (k) ctx.replace(cur.id, [blockOf(k, cur)], { id: cur.id, at: "end" });
        }}
        aria-label="Block style"
      >
        {!TEXTY.includes(cur?.type ?? "p") && <option value="">—</option>}
        {STYLES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </GlassDropdown>
      <span className="cw-sep" />
      <button className="cw-tool font-bold" onMouseDown={fmt("b")} title="Bold (Ctrl+B)" aria-label="Bold">
        B
      </button>
      <button className="cw-tool italic" onMouseDown={fmt("i")} title="Italic (Ctrl+I)" aria-label="Italic">
        I
      </button>
      <button className="cw-tool underline" onMouseDown={fmt("u")} title="Underline (Ctrl+U)" aria-label="Underline">
        U
      </button>
      <button className="cw-tool line-through" onMouseDown={fmt("s")} title="Strikethrough" aria-label="Strikethrough">
        S
      </button>
      <button className="cw-tool font-mono text-[11px]" onMouseDown={fmt("code")} title="Inline code (Ctrl+E)" aria-label="Inline code">
        {"<>"}
      </button>
      <button className="cw-tool" onMouseDown={fmt("mark")} title="Highlight" aria-label="Highlight">
        <span className="cw-mark-swatch">A</span>
      </button>
      <button
        className="cw-tool"
        onMouseDown={(e) => {
          e.preventDefault();
          const url = window.prompt("Link to (https://… or cowork:<file id>)");
          if (url && /^(https?:|mailto:|cowork:)/i.test(url.trim())) document.execCommand("createLink", false, url.trim());
        }}
        title="Link (Ctrl+K)"
        aria-label="Link"
      >
        ↗
      </button>
      <span className="cw-sep" />
      <Menu label="Insert">
        {(close) =>
          KINDS.filter((k) => !k.turn || k.id === "toggle" || k.id === "info").map((k) => (
            <button
              key={k.id}
              className="cw-menu-item"
              onClick={() => {
                close();
                ctx.insertAfter(cur?.id ?? null, [blockOf(k)], "start");
              }}
            >
              <span className="w-6 text-center text-faint">{kindGlyph(k.id)}</span>
              {k.label}
            </button>
          ))
        }
      </Menu>
      <button className="cw-tool px-2 text-[12.5px]" onClick={p.onComment} title="Comment on the selection (Ctrl+Alt+M)">
        Comment
      </button>
      <Menu
        label={
          <>
            <IconSpark size={13} className="text-spark" /> Spark
          </>
        }
      >
        {(close) =>
          [
            ["Review spelling & grammar", `Do a spelling and grammar pass on “${p.title}” (id ${id}) as tracked changes, then tell me in a sentence what you found.`],
            ["Leave review comments", `Read “${p.title}” (id ${id}) and leave margin comments where the argument is weak, unclear or missing evidence. Don't change the text.`],
            ["Suggest a better structure", `Read “${p.title}” (id ${id}) and suggest a clearer outline. Insert it as a callout at the top.`],
            ["Summarize at the top", `Add a short TL;DR callout at the top of “${p.title}” (id ${id}).`],
            ["Turn into a presentation", `Make a Spark Slides deck from the document “${p.title}” (id ${id}), with speaker notes and smooth transitions.`],
          ].map(([label, prompt]) => (
            <button
              key={label}
              className="cw-menu-item"
              onClick={() => {
                close();
                p.onAsk(prompt);
              }}
            >
              {label}
            </button>
          ))
        }
      </Menu>
      <span className="flex-1" />
      <button className={cx("cw-tool px-2 text-[12.5px]", p.outline && "cw-tool-on")} onClick={() => p.setOutline(!p.outline)} title="Contents">
        Contents
      </button>
      <button className={cx("cw-tool px-2 text-[12.5px]", p.panel === "comments" && "cw-tool-on")} onClick={() => p.setPanel(p.panel === "comments" ? null : "comments")} title="Comments">
        Comments{p.openComments ? ` ${p.openComments}` : ""}
      </button>
      <button className={cx("cw-tool px-2 text-[12.5px]", p.panel === "history" && "cw-tool-on")} onClick={() => p.setPanel(p.panel === "history" ? null : "history")} title="Version history">
        History
      </button>
      <PaperToggle />
      <Menu label="Page" align="right">
        {() => <PageSetup id={id} d={d} />}
      </Menu>
      <Menu
        label={
          <>
            <IconDownload size={13} /> Export
          </>
        }
        align="right"
      >
        {(close) =>
          [
            ["pdf", "PDF document (.pdf)"],
            ["docx", "Word document (.docx)"],
            ["md", "Markdown (.md)"],
          ].map(([k, l]) => (
            <button
              key={k}
              className="cw-menu-item"
              onClick={() => {
                close();
                void doExport(k);
              }}
            >
              {l}
            </button>
          ))
        }
      </Menu>
    </div>
  );
}

const useCtx = () => useContext(Ctx);

/** the document's own paper, independent of the app theme (also in Settings → Appearance) */
function PaperToggle() {
  const paper = useStore((s) => s.settings.docPaper);
  const update = useStore((s) => s.updateSettings);
  const next = paper === "dark" ? "light" : "dark";
  return (
    <button className="cw-tool cw-paper-toggle px-2 text-[12.5px]" onClick={() => update({ docPaper: next })} title={`Paper: ${paper}. Switch to ${next} paper`} aria-label={`Switch to ${next} paper`}>
      {paper === "dark" ? (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      ) : (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      )}
      {paper === "dark" ? "Dark paper" : "Light paper"}
    </button>
  );
}

function PageSetup({ id, d }: { id: string; d: DocData }) {
  const set = (patch: Partial<DocData>) => change<DocData>(id, (x) => ({ ...x, ...patch }), { coalesce: "page" });
  return (
    <div className="w-64 space-y-2.5 p-2" onMouseDown={(e) => e.stopPropagation()}>
      <label className="block text-[11.5px] text-faint">
        Header
        <input value={d.header ?? ""} onChange={(e) => set({ header: e.target.value || undefined })} placeholder="Shown at the top of every page" className="cw-input mt-1 w-full" />
      </label>
      <label className="block text-[11.5px] text-faint">
        Footer
        <input value={d.footer ?? ""} onChange={(e) => set({ footer: e.target.value || undefined })} placeholder="Shown at the bottom" className="cw-input mt-1 w-full" />
      </label>
      <label className="flex items-center gap-2 text-[12.5px]">
        <input type="checkbox" checked={!!d.pageNumbers} onChange={(e) => set({ pageNumbers: e.target.checked || undefined })} />
        Page numbers
      </label>
      <p className="text-[11px] leading-relaxed text-faint">Pages are A4 with three-line top and bottom margins, and text flows onto the next sheet by itself. Insert a page break from the / menu. Headers, footers and page numbers show on every sheet and in PDF and Word exports.</p>
    </div>
  );
}

/* ---------------- the bubble over a selection ---------------- */

function Bubble({ x, y, busy, onQuick, onTranslate, onComment, onAsk }: { x: number; y: number; busy: boolean; onQuick: (q: (typeof QUICK)[number]) => void; onTranslate: (lang: string) => void; onComment: () => void; onAsk: () => void }) {
  const [more, setMore] = useState<"" | "spark" | "lang">("");
  const left = Math.max(12, Math.min(x - 190, window.innerWidth - 400));
  const top = y < 120 ? y + 34 : y - 46;
  const fmt = (tag: Parameters<typeof toggleInline>[0]) => (e: React.MouseEvent) => {
    e.preventDefault();
    toggleInline(tag);
  };
  return (
    <div className="cw-float cw-bubble" style={{ left, top }} onMouseDown={(e) => e.preventDefault()} role="toolbar" aria-label="Selection">
      <div className="flex items-center gap-0.5">
        <button className="cw-tool font-bold" onMouseDown={fmt("b")} aria-label="Bold">
          B
        </button>
        <button className="cw-tool italic" onMouseDown={fmt("i")} aria-label="Italic">
          I
        </button>
        <button className="cw-tool underline" onMouseDown={fmt("u")} aria-label="Underline">
          U
        </button>
        <button className="cw-tool" onMouseDown={fmt("mark")} aria-label="Highlight">
          <span className="cw-mark-swatch">A</span>
        </button>
        <span className="cw-sep" />
        <button className="cw-tool px-2 text-[12px]" onClick={onComment}>
          Comment
        </button>
        <span className="cw-sep" />
        {QUICK.slice(0, 4).map((q) => (
          <button key={q.id} className="cw-tool px-2 text-[12px]" disabled={busy} onClick={() => onQuick(q)}>
            {q.label}
          </button>
        ))}
        <button className={cx("cw-tool px-2 text-[12px]", more === "lang" && "cw-tool-on")} disabled={busy} onClick={() => setMore(more === "lang" ? "" : "lang")}>
          Translate
        </button>
        <button className={cx("cw-tool px-1.5", more === "spark" && "cw-tool-on")} onClick={() => setMore(more === "spark" ? "" : "spark")} aria-label="More">
          <IconChevronDown size={12} />
        </button>
      </div>
      {more === "lang" && (
        <div className="mt-1 grid grid-cols-4 gap-0.5 border-t border-line pt-1">
          {LANGS.map((l) => (
            <button key={l} className="cw-menu-item !h-7 text-[12px]" onClick={() => onTranslate(l)}>
              {l}
            </button>
          ))}
        </div>
      )}
      {more === "spark" && (
        <div className="mt-1 flex flex-wrap gap-0.5 border-t border-line pt-1">
          {QUICK.slice(4).map((q) => (
            <button key={q.id} className="cw-tool px-2 text-[12px]" disabled={busy} onClick={() => onQuick(q)}>
              {q.label}
            </button>
          ))}
          <button className="cw-tool px-2 text-[12px]" onClick={onAsk}>
            Ask Spark about this…
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------------- a block's own menu ---------------- */

function BlockMenu({ at, onClose, ctx, d, edit, askPartner, title, onComment }: { at: { block: string; x: number; y: number }; onClose: () => void; ctx: DocCtx; d: DocData; edit: (fn: (x: DocData) => DocData, o?: Parameters<typeof change>[2]) => unknown; askPartner: (p: string) => void; title: string; onComment: (block: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(true, ref, onClose);
  const b = d.blocks.find((x) => x.id === at.block);
  if (!b) return null;
  const i = d.blocks.indexOf(b);
  const move = (dir: -1 | 1) =>
    edit(
      (x) => {
        const bs = [...x.blocks];
        const j = i + dir;
        if (j < 0 || j >= bs.length) return x;
        [bs[i], bs[j]] = [bs[j], bs[i]];
        return { ...x, blocks: bs };
      },
      { label: "Moved a block", target: b.id }
    );
  const item = "cw-menu-item";
  return (
    <div ref={ref} className="cw-float w-56 p-1.5" style={{ left: Math.min(at.x, window.innerWidth - 240), top: Math.min(at.y, window.innerHeight - 380) }} role="menu">
      {TEXTY.includes(b.type) && (
        <>
          <div className="cw-float-title">Turn into</div>
          <div className="grid grid-cols-3 gap-0.5 pb-1">
            {KINDS.filter((k) => k.turn).map((k) => (
              <button
                key={k.id}
                className="cw-tool h-7 text-[11.5px]"
                title={k.label}
                onClick={() => {
                  ctx.replace(b.id, [blockOf(k, b)], { id: b.id, at: "end" });
                  onClose();
                }}
              >
                {kindGlyph(k.id)}
              </button>
            ))}
          </div>
          <div className="my-1 h-px bg-line" />
        </>
      )}
      <button className={item} onClick={() => (ctx.insertAfter(b.id, [{ ...structuredClone(b), id: newId() }]), onClose())}>
        Duplicate
      </button>
      <button className={item} disabled={i === 0} onClick={() => (move(-1), onClose())}>
        Move up
      </button>
      <button className={item} disabled={i === d.blocks.length - 1} onClick={() => (move(1), onClose())}>
        Move down
      </button>
      <button className={item} onClick={() => (onComment(b.id), onClose())}>
        Comment
      </button>
      <button
        className={item}
        onClick={() => {
          askPartner(`Improve block ${b.id} of “${title}” as a tracked suggestion: `);
          onClose();
        }}
      >
        <IconSpark size={12} className="text-spark" /> Ask Spark to improve
      </button>
      <div className="my-1 h-px bg-line" />
      <button className={cx(item, "hover:!text-bad")} onClick={() => (ctx.remove(b.id), onClose())}>
        Delete
      </button>
    </div>
  );
}
