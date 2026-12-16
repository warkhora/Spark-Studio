/* Spark Canvas: an endless board to think on. Sticky notes, cards, shapes, text, frames, images,
   a pen and highlighter, and connectors that route themselves around things. A board, or part of
   it, becomes a Spark Doc outline, a Spark Slides deck, or a build prompt for Code. */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { boardToMarkdown, boardToPrompt, boardToSlides, boundsOf, inside, INK_COLORS, itemLabel, newItem, routeLink, STICKY_COLORS, type Box } from "@/core/cowork/canvas";
import { fromMarkdown } from "@/core/cowork/markdown";
import { slideFrom, THEMES } from "@/core/cowork/slides";
import { newId, type CanvasData, type CanvasItem, type CanvasLink, type DocData } from "@/core/cowork/types";
import { useCompose } from "@/state/compose";
import { canRedo, canUndo, change, createFile, openFile, redo, setFocus, undo, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconDownload, IconRedo, IconUndo } from "../../icons";
import { cx } from "../../primitives";
import { shrinkImage } from "../docs/caret";
import { Menu } from "../Menu";
import { safeHtml } from "../safe";
import { inkOn, penPath, shapePath } from "./svg";

import { GlassDropdown } from "../../pickers";
type Tool = "select" | "hand" | "sticky" | "card" | "shape" | "text" | "frame" | "link" | "pen" | "marker";
const TOOL_KEYS: Record<string, Tool> = { v: "select", h: "hand", s: "sticky", c: "card", r: "shape", t: "text", f: "frame", l: "link", p: "pen", m: "marker" };
const views = new Map<string, { x: number; y: number; zoom: number }>();
let clipboard: { items: CanvasItem[]; links: CanvasLink[] } | null = null;

export default function CanvasEditor({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "canvas") return null;
  return <Board id={id} d={f.data} title={f.title} />;
}

function Board({ id, d, title }: { id: string; d: CanvasData; title: string }) {
  const toast = useStore((s) => s.toast);
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });
  const [view, setViewState] = useState(() => views.get(id) ?? d.view ?? { x: 0, y: 0, zoom: 1 });
  const setView = useCallback((v: { x: number; y: number; zoom: number }) => (views.set(id, v), setViewState(v)), [id]);
  const [tool, setTool] = useState<Tool>("select");
  const [shapeKind, setShapeKind] = useState<NonNullable<CanvasItem["shape"]>>("round");
  const [ink, setInk] = useState(INK_COLORS[1]);
  const [sel, setSel] = useState<string[]>([]);
  const [selLink, setSelLink] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [linking, setLinking] = useState<{ from: string; x: number; y: number } | null>(null);
  const [stroke, setStroke] = useState<number[] | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const cursor = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));
  const imageInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  // a new board, or one opened for the first time here: show everything
  const fitted = useRef(views.has(id));
  useEffect(() => {
    if (fitted.current || size.w < 50) return;
    fitted.current = true;
    if (d.items.length) fit();
    else setView({ x: size.w / 2, y: size.h / 2, zoom: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w]);
  useEffect(() => {
    setFocus({ file: id, target: sel.length ? `items ${sel.join(", ")}${sel.length === 1 ? ` (“${itemLabel(d.items.find((i) => i.id === sel[0]) ?? ({} as CanvasItem)).slice(0, 60)}”)` : ""}` : "the board" });
  }, [id, sel, d.items]);
  useEffect(() => () => setFocus(null), []);
  // follow the partner to what it's changing
  useEffect(() => {
    if (!cursor?.target) return;
    const it = d.items.find((i) => i.id === cursor.target);
    if (!it) return;
    const sx = it.x * view.zoom + view.x;
    const sy = it.y * view.zoom + view.y;
    if (sx < 0 || sy < 0 || sx > size.w - 40 || sy > size.h - 40) setView({ ...view, x: size.w / 2 - (it.x + it.w / 2) * view.zoom, y: size.h / 2 - (it.y + it.h / 2) * view.zoom });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor?.target, cursor?.at]);

  const edit = useCallback((fn: (x: CanvasData) => CanvasData, opts?: Parameters<typeof change>[2]) => change<CanvasData>(id, fn, opts), [id]);
  const editItems = useCallback((ids: string[], fn: (i: CanvasItem) => CanvasItem, opts?: Parameters<typeof change>[2]) => edit((x) => ({ ...x, items: x.items.map((i) => (ids.includes(i.id) ? fn(i) : i)) }), opts), [edit]);
  const byId = useMemo(() => new Map(d.items.map((i) => [i.id, i])), [d.items]);
  const toWorld = useCallback(
    (e: { clientX: number; clientY: number }) => {
      const r = host.current!.getBoundingClientRect();
      return { x: (e.clientX - r.left - view.x) / view.zoom, y: (e.clientY - r.top - view.y) / view.zoom };
    },
    [view]
  );

  /* ---------------- view ---------------- */

  const zoomAt = (z: number, cx = size.w / 2, cy = size.h / 2) => {
    const nz = Math.max(0.1, Math.min(4, z));
    setView({ zoom: nz, x: cx - ((cx - view.x) / view.zoom) * nz, y: cy - ((cy - view.y) / view.zoom) * nz });
  };
  const fit = (only?: CanvasItem[]) => {
    const b = boundsOf(only ?? d.items);
    if (!b) return setView({ x: size.w / 2, y: size.h / 2, zoom: 1 });
    const z = Math.max(0.1, Math.min(1.5, Math.min((size.w - 120) / Math.max(1, b.w), (size.h - 120) / Math.max(1, b.h))));
    setView({ zoom: z, x: size.w / 2 - (b.x + b.w / 2) * z, y: size.h / 2 - (b.y + b.h / 2) * z });
  };
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        const v = views.get(id) ?? view;
        const nz = Math.max(0.1, Math.min(4, v.zoom * Math.exp(-e.deltaY * 0.0022)));
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        setView({ zoom: nz, x: cx - ((cx - v.x) / v.zoom) * nz, y: cy - ((cy - v.y) / v.zoom) * nz });
      } else {
        const v = views.get(id) ?? view;
        setView({ ...v, x: v.x - (e.shiftKey ? e.deltaY : e.deltaX), y: v.y - (e.shiftKey ? 0 : e.deltaY) });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [id, view, setView]);

  /* ---------------- making things ---------------- */

  const addItem = (it: CanvasItem, label: string) => {
    edit((x) => ({ ...x, items: [...x.items, it] }), { label, target: it.id });
    setSel([it.id]);
    setSelLink(null);
    return it;
  };
  const place = (kind: CanvasItem["kind"], at: { x: number; y: number }) => {
    const base = newItem(kind, kind === "shape" ? { shape: shapeKind } : {});
    const it = { ...base, x: Math.round(at.x - base.w / 2), y: Math.round(at.y - base.h / 2) };
    addItem(it, `Added a ${kind === "sticky" ? "sticky note" : kind}`);
    if (kind !== "frame") setEditing(it.id);
    setTool("select");
  };
  /** a note to the right of (or below) one, joined to it: quick mind maps */
  const addNext = (fromId: string, dir: "right" | "down" = "right") => {
    const a = byId.get(fromId);
    if (!a || a.kind === "frame" || a.kind === "pen") return;
    const kids = d.links.filter((l) => l.from === a.id).map((l) => byId.get(l.to)).filter((x): x is CanvasItem => !!x);
    const it = newItem(a.kind === "sticky" ? "sticky" : a.kind === "card" ? "card" : "shape", { shape: a.shape, color: a.color, w: a.w, h: a.h, text: "" });
    if (dir === "right") {
      it.x = a.x + a.w + 120;
      it.y = kids.length ? Math.max(...kids.map((k) => k.y + k.h)) + 40 : a.y;
    } else {
      it.x = a.x;
      it.y = a.y + a.h + 100;
    }
    const link: CanvasLink = { id: newId(), from: a.id, to: it.id, style: "arrow", route: "auto" };
    edit((x) => ({ ...x, items: [...x.items, it], links: [...x.links, link] }), { label: "Added a connected note", target: it.id });
    setSel([it.id]);
    setEditing(it.id);
  };
  const removeSel = () => {
    if (selLink) {
      edit((x) => ({ ...x, links: x.links.filter((l) => l.id !== selLink) }), { label: "Removed a connector" });
      setSelLink(null);
      return;
    }
    if (!sel.length) return;
    const gone = new Set(sel);
    edit((x) => ({ ...x, items: x.items.filter((i) => !gone.has(i.id)), links: x.links.filter((l) => !gone.has(l.from) && !gone.has(l.to)) }), { label: sel.length > 1 ? `Removed ${sel.length} items` : "Removed an item" });
    setSel([]);
  };
  const copy = () => {
    const set = new Set(sel);
    clipboard = { items: d.items.filter((i) => set.has(i.id)), links: d.links.filter((l) => set.has(l.from) && set.has(l.to)) };
  };
  const paste = (dx = 40, dy = 40) => {
    if (!clipboard?.items.length) return;
    const map = new Map(clipboard.items.map((i) => [i.id, newId()]));
    const items = clipboard.items.map((i) => ({ ...structuredClone(i), id: map.get(i.id)!, x: i.x + dx, y: i.y + dy }));
    const links = clipboard.links.map((l) => ({ ...l, id: newId(), from: map.get(l.from)!, to: map.get(l.to)! }));
    edit((x) => ({ ...x, items: [...x.items, ...items], links: [...x.links, ...links] }), { label: `Pasted ${items.length} item${items.length > 1 ? "s" : ""}` });
    setSel(items.map((i) => i.id));
    clipboard = { items, links };
  };
  const onImage = async (file: File, at?: { x: number; y: number }) => {
    try {
      const src = await shrinkImage(file, 1400);
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => undefined);
      const k = img.width && img.height ? img.height / img.width : 0.66;
      const w = 360;
      const c = at ?? { x: (size.w / 2 - view.x) / view.zoom, y: (size.h / 2 - view.y) / view.zoom };
      addItem(newItem("image", { x: Math.round(c.x - w / 2), y: Math.round(c.y - (w * k) / 2), w, h: Math.round(w * k), src }), "Added an image");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  /* ---------------- keys ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT" || t?.isContentEditable) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") (e.preventDefault(), e.shiftKey ? redo(id) : undo(id));
      else if (mod && k === "y") (e.preventDefault(), redo(id));
      else if (mod && k === "a") (e.preventDefault(), setSel(d.items.map((i) => i.id)));
      else if (mod && k === "c") copy();
      else if (mod && k === "x") (copy(), removeSel());
      else if (mod && k === "v" && clipboard) (e.preventDefault(), paste());
      else if (mod && k === "d") (e.preventDefault(), copy(), paste(30, 30));
      else if (mod && (k === "=" || k === "+")) (e.preventDefault(), zoomAt(view.zoom * 1.2));
      else if (mod && k === "-") (e.preventDefault(), zoomAt(view.zoom / 1.2));
      else if (mod && k === "0") (e.preventDefault(), fit());
      else if (e.key === "Delete" || e.key === "Backspace") (e.preventDefault(), removeSel());
      else if (e.key === "Escape") (setSel([]), setSelLink(null), setTool("select"), setLinking(null));
      else if (e.key === "Tab" && sel.length === 1) (e.preventDefault(), addNext(sel[0], e.shiftKey ? "down" : "right"));
      else if (e.key === "Enter" && sel.length === 1) (e.preventDefault(), setEditing(sel[0]));
      else if (e.key === " " && !spaceDown) (e.preventDefault(), setSpaceDown(true));
      else if (e.key.startsWith("Arrow") && sel.length) {
        e.preventDefault();
        const step = e.shiftKey ? 40 : 4;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        editItems(sel, (i) => ({ ...i, x: i.x + dx, y: i.y + dy }), { coalesce: "nudge" });
      } else if (!mod && !e.altKey && TOOL_KEYS[k]) setTool(TOOL_KEYS[k]);
    };
    const onUp = (e: KeyboardEvent) => e.key === " " && setSpaceDown(false);
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.isContentEditable) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        void onImage(file);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("paste", onPaste);
    return () => (window.removeEventListener("keydown", onKey), window.removeEventListener("keyup", onUp), window.removeEventListener("paste", onPaste));
  });

  /* ---------------- pointer ---------------- */

  const drag = useRef<{ kind: "pan" | "move" | "size" | "marquee" | "pen"; sx: number; sy: number; wx: number; wy: number; vx: number; vy: number; start: Map<string, { x: number; y: number; w: number; h: number }>; moved: boolean } | null>(null);

  const onBoardDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e);
    const base = { sx: e.clientX, sy: e.clientY, wx: w.x, wy: w.y, vx: view.x, vy: view.y, start: new Map(), moved: false };
    setEditing(null);
    if (e.button === 1 || tool === "hand" || spaceDown) return (drag.current = { kind: "pan", ...base });
    if (tool === "pen" || tool === "marker") {
      setStroke([w.x, w.y]);
      return (drag.current = { kind: "pen", ...base });
    }
    if (tool === "sticky" || tool === "card" || tool === "shape" || tool === "text" || tool === "frame") return place(tool, w);
    setSelLink(null);
    if (!e.shiftKey) setSel([]);
    drag.current = { kind: "marquee", ...base };
    setMarquee({ x: w.x, y: w.y, w: 0, h: 0 });
  };
  const onItemDown = (e: React.PointerEvent, it: CanvasItem) => {
    if (e.button !== 0 || tool === "hand" || spaceDown || tool === "pen" || tool === "marker") return;
    e.stopPropagation();
    if (editing === it.id) return;
    (host.current as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e);
    if (tool === "link") {
      setLinking({ from: it.id, x: w.x, y: w.y });
      return;
    }
    setSelLink(null);
    let ids = sel.includes(it.id) ? sel : e.shiftKey ? [...sel, it.id] : [it.id];
    if (e.shiftKey && sel.includes(it.id)) ids = sel.filter((x) => x !== it.id);
    setSel(ids);
    // a frame carries what's inside it
    const carry = new Set(ids);
    for (const i of ids) {
      const f = byId.get(i);
      if (f?.kind === "frame") for (const o of d.items) if (o.id !== f.id && inside(o, f)) carry.add(o.id);
    }
    const start = new Map([...carry].map((x) => [x, { ...byId.get(x)! }]));
    drag.current = { kind: "move", sx: e.clientX, sy: e.clientY, wx: w.x, wy: w.y, vx: view.x, vy: view.y, start, moved: false };
  };
  const onSizeDown = (e: React.PointerEvent, it: CanvasItem) => {
    e.stopPropagation();
    (host.current as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e);
    drag.current = { kind: "size", sx: e.clientX, sy: e.clientY, wx: w.x, wy: w.y, vx: view.x, vy: view.y, start: new Map([[it.id, { ...it }]]), moved: false };
  };
  const onDotDown = (e: React.PointerEvent, it: CanvasItem) => {
    e.stopPropagation();
    (host.current as HTMLElement).setPointerCapture(e.pointerId);
    const w = toWorld(e);
    setLinking({ from: it.id, x: w.x, y: w.y });
  };

  const hitItem = (w: { x: number; y: number }, not?: string) => {
    for (let i = d.items.length - 1; i >= 0; i--) {
      const it = d.items[i];
      if (it.id === not || it.kind === "pen") continue;
      if (w.x >= it.x && w.x <= it.x + it.w && w.y >= it.y && w.y <= it.y + it.h && (it.kind !== "frame" || w.y <= it.y + 40)) return it;
    }
    // frames by their whole area, last
    return d.items.find((it) => it.kind === "frame" && it.id !== not && w.x >= it.x && w.x <= it.x + it.w && w.y >= it.y && w.y <= it.y + it.h);
  };

  const onMove = (e: React.PointerEvent) => {
    const g = drag.current;
    const w = toWorld(e);
    if (linking) return setLinking({ ...linking, x: w.x, y: w.y });
    if (!g) return;
    const dx = w.x - g.wx;
    const dy = w.y - g.wy;
    if (Math.abs(e.clientX - g.sx) + Math.abs(e.clientY - g.sy) > 3) g.moved = true;
    if (g.kind === "pan") return setView({ ...view, x: g.vx + (e.clientX - g.sx), y: g.vy + (e.clientY - g.sy) });
    if (g.kind === "pen") return setStroke((s) => (s ? [...s, Math.round(w.x * 10) / 10, Math.round(w.y * 10) / 10] : s));
    if (g.kind === "marquee") {
      const box = { x: Math.min(g.wx, w.x), y: Math.min(g.wy, w.y), w: Math.abs(dx), h: Math.abs(dy) };
      setMarquee(box);
      const hits = d.items.filter((i) => i.x < box.x + box.w && box.x < i.x + i.w && i.y < box.y + box.h && box.y < i.y + i.h && !(i.kind === "frame" && !inside(i, box))).map((i) => i.id);
      setSel(hits);
      return;
    }
    if (!g.moved) return;
    if (g.kind === "move") {
      edit((x) => ({ ...x, items: x.items.map((i) => (g.start.has(i.id) && !i.locked ? { ...i, x: Math.round(g.start.get(i.id)!.x + dx), y: Math.round(g.start.get(i.id)!.y + dy) } : i)) }), { coalesce: "move" });
    } else if (g.kind === "size") {
      const [iid, s0] = [...g.start.entries()][0];
      editItems([iid], (i) => ({ ...i, w: Math.max(40, Math.round(s0.w + dx)), h: Math.max(30, Math.round(s0.h + dy)) }), { coalesce: `size-${iid}` });
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const g = drag.current;
    drag.current = null;
    if (linking) {
      const target = hitItem(toWorld(e), linking.from);
      if (target) {
        const l: CanvasLink = { id: newId(), from: linking.from, to: target.id, style: "arrow", route: "auto" };
        edit((x) => ({ ...x, links: [...x.links, l] }), { label: "Connected two items" });
        setSelLink(l.id);
        setSel([]);
      } else {
        // dropped on the empty board, away from where it started: a new connected note there
        const a = byId.get(linking.from);
        if (a && Math.abs(linking.x - (a.x + a.w / 2)) + Math.abs(linking.y - (a.y + a.h / 2)) > Math.max(a.w, a.h)) {
          const it = newItem(a.kind === "sticky" ? "sticky" : a.kind === "card" ? "card" : "shape", { shape: a.shape, color: a.color, text: "" });
          it.x = Math.round(linking.x - it.w / 2);
          it.y = Math.round(linking.y - it.h / 2);
          edit((x) => ({ ...x, items: [...x.items, it], links: [...x.links, { id: newId(), from: a.id, to: it.id, style: "arrow", route: "auto" }] }), { label: "Added a connected note", target: it.id });
          setSel([it.id]);
          setEditing(it.id);
        }
      }
      setLinking(null);
      if (tool === "link") setTool("select");
      return;
    }
    if (g?.kind === "pen" && stroke && stroke.length >= 2) {
      const xs = stroke.filter((_, i) => i % 2 === 0);
      const ys = stroke.filter((_, i) => i % 2 === 1);
      const x0 = Math.min(...xs);
      const y0 = Math.min(...ys);
      const pts = stroke.map((v, i) => Math.round((v - (i % 2 ? y0 : x0)) * 10) / 10);
      const it = newItem("pen", { x: x0, y: y0, w: Math.max(4, Math.max(...xs) - x0), h: Math.max(4, Math.max(...ys) - y0), points: pts, color: tool === "marker" ? "#facc15" : ink, penW: tool === "marker" ? 18 : 3, highlighter: tool === "marker" });
      edit((x) => ({ ...x, items: [...x.items, it] }), { label: tool === "marker" ? "Highlighted" : "Drew" });
    }
    setStroke(null);
    setMarquee(null);
  };

  /* ---------------- bridges ---------------- */

  const scope = () => {
    if (!sel.length) return { items: d.items, links: d.links };
    const set = new Set(sel);
    // a selected frame brings what's inside it
    for (const i of d.items) if (i.kind === "frame" && set.has(i.id)) for (const o of d.items) if (inside(o, i)) set.add(o.id);
    return { items: d.items.filter((i) => set.has(i.id)), links: d.links.filter((l) => set.has(l.from) && set.has(l.to)) };
  };
  const toDoc = () => {
    const s = scope();
    const { title: t, markdown } = boardToMarkdown(s.items, s.links, title);
    if (!markdown.trim()) return toast("There's no text on the board to turn into an outline yet.", "info");
    const data: DocData = { blocks: fromMarkdown(`# ${t}\n\n${markdown}`), comments: [], suggestions: [] };
    const f = createFile("doc", { title: t, data, open: false });
    toast(`Made a Spark Doc outline from ${sel.length ? "the selection" : "the board"}.`, "success");
    openFile(f.id);
  };
  const toDeck = () => {
    const s = scope();
    const { title: t, slides } = boardToSlides(s.items, s.links, title);
    if (slides.length < 2) return toast("There's not enough text on the board for slides yet.", "info");
    const theme = THEMES[0];
    const f = createFile("slides", { title: t, data: { theme: theme.id, slides: slides.map((x) => slideFrom(x, theme.palette)) }, open: false });
    toast(`Made a ${slides.length}-slide Spark Slides deck.`, "success");
    openFile(f.id);
  };
  const toBuild = (target: "code" | "sandbox") => {
    const s = scope();
    if (!s.items.some((i) => itemLabel(i))) return toast("Add some labelled boxes first.", "info");
    const prompt = boardToPrompt(s.items, s.links, target);
    const st = useStore.getState();
    st.newSession("code");
    st.setView("studio");
    useCompose.getState().replace(prompt);
    toast(target === "code" ? "The diagram is in a new Code conversation. Read it over and press Send." : "The diagram is in a new Code conversation for the 3D sandbox. Read it over and press Send.", "success");
  };
  const download = async (fmt: "png" | "svg") => {
    try {
      const svg = await import("./svg");
      const only = sel.length ? new Set(scope().items.map((i) => i.id)) : undefined;
      const blob = fmt === "svg" ? new Blob([svg.boardSvg(d, only)], { type: "image/svg+xml" }) : await svg.boardPng(d, only);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "board"}.${fmt}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  /* ---------------- render ---------------- */

  const one = sel.length === 1 ? byId.get(sel[0]) : undefined;
  const link = selLink ? d.links.find((l) => l.id === selLink) : undefined;
  const obstacles = d.items.filter((i) => i.kind !== "frame" && i.kind !== "pen");
  const ordered = useMemo(() => [...d.items].sort((a, b) => (a.kind === "frame" ? 0 : 1) - (b.kind === "frame" ? 0 : 1) || (a.z ?? 0) - (b.z ?? 0)), [d.items]);
  const gridSize = (d.bg === "grid" ? 40 : 24) * view.zoom;
  const background =
    d.bg === "none"
      ? undefined
      : d.bg === "grid"
        ? { backgroundImage: "linear-gradient(var(--cw-grid) 1px, transparent 1px), linear-gradient(90deg, var(--cw-grid) 1px, transparent 1px)", backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }
        : { backgroundImage: "radial-gradient(var(--cw-grid) 1.2px, transparent 1.2px)", backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` };
  const colors = one?.kind === "pen" ? INK_COLORS : STICKY_COLORS;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="cw-toolbar" role="toolbar" aria-label="Board">
        <button className="cw-tool" onClick={() => undo(id)} disabled={!canUndo(id)} title="Undo (Ctrl+Z)" aria-label="Undo">
          <IconUndo size={15} />
        </button>
        <button className="cw-tool" onClick={() => redo(id)} disabled={!canRedo(id)} title="Redo (Ctrl+Y)" aria-label="Redo">
          <IconRedo size={15} />
        </button>
        <span className="cw-sep" />
        {(
          [
            ["select", "Select", "V"],
            ["hand", "Pan", "H"],
            ["sticky", "Sticky", "S"],
            ["card", "Card", "C"],
            ["text", "Text", "T"],
            ["frame", "Frame", "F"],
            ["link", "Connector", "L"],
            ["pen", "Pen", "P"],
            ["marker", "Highlighter", "M"],
          ] as [Tool, string, string][]
        ).map(([t, label, key]) => (
          <button key={t} className={cx("cw-tool px-2 text-[12.5px]", tool === t && "cw-tool-on")} onClick={() => setTool(t)} title={`${label} (${key})`} aria-pressed={tool === t}>
            {label}
          </button>
        ))}
        <Menu label={<span className={cx(tool === "shape" && "text-fg")}>Shape</span>}>
          {(close) => (
            <div className="grid grid-cols-4 gap-1 p-1">
              {(["round", "rect", "ellipse", "diamond", "triangle", "hexagon", "cylinder"] as const).map((s) => (
                <button key={s} className={cx("cw-tool size-11", shapeKind === s && tool === "shape" && "cw-tool-on")} title={s} onClick={() => (close(), setShapeKind(s), setTool("shape"))}>
                  <svg width="26" height="20" viewBox="-2 -2 34 26" aria-hidden="true">
                    <path d={shapePath(s, 30, 22)} fill="none" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </Menu>
        <button className="cw-tool px-2 text-[12.5px]" onClick={() => imageInput.current?.click()} title="Image">
          Image
        </button>
        <input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && void onImage(e.target.files[0]), (e.target.value = ""))} />
        {(tool === "pen" || one?.kind === "pen") && (
          <div className="ml-1 flex items-center gap-1">
            {INK_COLORS.map((c) => (
              <button key={c} className={cx("cw-swatch", ink === c && "ring-2 ring-tint/40")} style={{ background: c }} onClick={() => (setInk(c), one?.kind === "pen" && editItems([one.id], (i) => ({ ...i, color: c })))} aria-label={`Ink ${c}`} />
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Menu label="Bridge" align="right">
            {(close) => (
              <>
                <div className="px-2.5 pb-1 pt-1 text-[11px] text-faint">{sel.length ? `The ${sel.length} selected item${sel.length > 1 ? "s" : ""}` : "The whole board"} as…</div>
                <button className="cw-menu-item" onClick={() => (close(), toDoc())}>
                  A Spark Doc outline
                </button>
                <button className="cw-menu-item" onClick={() => (close(), toDeck())}>
                  A Spark Slides deck
                </button>
                <button className="cw-menu-item" onClick={() => (close(), toBuild("code"))}>
                  A build prompt in Code
                </button>
                <button className="cw-menu-item" onClick={() => (close(), toBuild("sandbox"))}>
                  A scene prompt for the 3D sandbox
                </button>
                <div className="my-1 h-px bg-line" />
                <button className="cw-menu-item" onClick={() => (close(), void download("png"))}>
                  <IconDownload size={13} /> Download .png
                </button>
                <button className="cw-menu-item" onClick={() => (close(), void download("svg"))}>
                  <IconDownload size={13} /> Download .svg
                </button>
              </>
            )}
          </Menu>
          <GlassDropdown className="cw-select" value={d.bg ?? "dots"} onChange={(e) => edit((x) => ({ ...x, bg: e.target.value as CanvasData["bg"] }))} aria-label="Background">
            <option value="dots">Dots</option>
            <option value="grid">Grid</option>
            <option value="none">Plain</option>
          </GlassDropdown>
          <button className="cw-tool" onClick={() => zoomAt(view.zoom / 1.2)} title="Zoom out (Ctrl+-)" aria-label="Zoom out">
            −
          </button>
          <button className="cw-tool min-w-[48px] text-[12px] tabular-nums" onClick={() => fit()} title="Fit the board (Ctrl+0)">
            {Math.round(view.zoom * 100)}%
          </button>
          <button className="cw-tool" onClick={() => zoomAt(view.zoom * 1.2)} title="Zoom in (Ctrl+=)" aria-label="Zoom in">
            +
          </button>
        </div>
      </div>

      <div
        ref={host}
        className={cx("cw-board", (tool === "hand" || spaceDown) && "cw-board-pan", (tool === "pen" || tool === "marker") && "cw-board-pen", ["sticky", "card", "shape", "text", "frame"].includes(tool) && "cw-board-place")}
        style={background}
        onPointerDown={onBoardDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onDoubleClick={(e) => {
          if (e.target !== e.currentTarget) return;
          place("sticky", toWorld(e));
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const file = [...e.dataTransfer.files].find((f) => f.type.startsWith("image/"));
          if (file) void onImage(file, toWorld(e));
        }}
      >
        <div className="cw-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          <svg className="cw-links" aria-hidden="true">
            <defs>
              <marker id={`cw-arrow-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" fill="context-stroke" />
              </marker>
            </defs>
            {d.links.map((l) => {
              const a = byId.get(l.from);
              const b = byId.get(l.to);
              if (!a || !b) return null;
              const r = routeLink(a, b, l.route, obstacles.filter((o) => o.id !== a.id && o.id !== b.id));
              const on = selLink === l.id;
              return (
                <g key={l.id}>
                  <path d={r.path} className="cw-link-hit" onPointerDown={(e) => (e.stopPropagation(), setSelLink(l.id), setSel([]))} />
                  <path
                    d={r.path}
                    fill="none"
                    stroke={on ? "var(--color-spark)" : (l.color ?? "#64748b")}
                    strokeWidth={on ? 3 : 2}
                    strokeDasharray={l.style === "dashed" ? "7 6" : undefined}
                    markerEnd={l.style === "line" ? undefined : `url(#cw-arrow-${id})`}
                    markerStart={l.style === "both" ? `url(#cw-arrow-${id})` : undefined}
                    pointerEvents="none"
                  />
                  {l.label && (
                    <text x={r.mid.x} y={r.mid.y - 7} textAnchor="middle" className="cw-link-label">
                      {l.label}
                    </text>
                  )}
                  <title>{`${itemLabel(a).slice(0, 40)} → ${itemLabel(b).slice(0, 40)}`}</title>
                </g>
              );
            })}
            {linking &&
              (() => {
                const a = byId.get(linking.from);
                if (!a) return null;
                const target = hitItem({ x: linking.x, y: linking.y }, linking.from);
                const r = target ? routeLink(a, target, "auto") : routeLink(a, { x: linking.x, y: linking.y, w: 1, h: 1 }, "straight");
                return <path d={r.path} fill="none" stroke="var(--color-spark)" strokeWidth={2} strokeDasharray="6 5" markerEnd={`url(#cw-arrow-${id})`} />;
              })()}
            {stroke && stroke.length >= 2 && <path d={penPath(stroke)} fill="none" stroke={tool === "marker" ? "#facc15" : ink} strokeOpacity={tool === "marker" ? 0.35 : 1} strokeWidth={tool === "marker" ? 18 : 3} strokeLinecap="round" strokeLinejoin="round" />}
          </svg>
          {ordered.map((it) => (
            <Item
              key={it.id}
              it={it}
              selected={sel.includes(it.id)}
              editing={editing === it.id}
              spark={cursor?.target === it.id ? cursor.label : undefined}
              onDown={(e) => onItemDown(e, it)}
              onDouble={() => it.kind !== "pen" && it.kind !== "image" && setEditing(it.id)}
              onText={(patch) => editItems([it.id], (i) => ({ ...i, ...patch }), { coalesce: `text-${it.id}` })}
              onDone={() => setEditing(null)}
            />
          ))}
          {one && !editing && one.kind !== "pen" && (
            <div className="cw-item-sel" style={{ left: one.x, top: one.y, width: one.w, height: one.h }}>
              {one.kind !== "frame" &&
                (["t", "r", "b", "l"] as const).map((s) => <span key={s} className={`cw-dot cw-dot-${s}`} style={{ transform: `scale(${1 / view.zoom})` }} onPointerDown={(e) => onDotDown(e, one)} title="Drag to connect, or drop on the board for a new note" />)}
              <span className="cw-item-size" style={{ transform: `scale(${1 / view.zoom})` }} onPointerDown={(e) => onSizeDown(e, one)} title="Resize" />
            </div>
          )}
          {marquee && <div className="cw-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        </div>

        {(one || link || sel.length > 1) && !editing && (
          <div className="cw-board-bar" onPointerDown={(e) => e.stopPropagation()}>
            {link ? (
              <>
                <input className="cw-input w-40" placeholder="Label" value={link.label ?? ""} onChange={(e) => edit((x) => ({ ...x, links: x.links.map((l) => (l.id === link.id ? { ...l, label: e.target.value || undefined } : l)) }), { coalesce: `label-${link.id}` })} aria-label="Connector label" />
                <GlassDropdown className="cw-select" value={link.style ?? "arrow"} onChange={(e) => edit((x) => ({ ...x, links: x.links.map((l) => (l.id === link.id ? { ...l, style: e.target.value as CanvasLink["style"] } : l)) }))} aria-label="Line style">
                  <option value="arrow">Arrow</option>
                  <option value="both">Both ends</option>
                  <option value="line">Line</option>
                  <option value="dashed">Dashed</option>
                </GlassDropdown>
                <GlassDropdown className="cw-select" value={link.route ?? "auto"} onChange={(e) => edit((x) => ({ ...x, links: x.links.map((l) => (l.id === link.id ? { ...l, route: e.target.value as CanvasLink["route"] } : l)) }))} aria-label="Routing">
                  <option value="auto">Elbow (auto)</option>
                  <option value="curve">Curve</option>
                  <option value="straight">Straight</option>
                </GlassDropdown>
              </>
            ) : (
              <>
                {colors.map((c) => (
                  <button key={c} className="cw-swatch" style={{ background: c }} onClick={() => editItems(sel, (i) => ({ ...i, color: c }))} aria-label={`Colour ${c}`} />
                ))}
                {one?.kind === "shape" && (
                  <GlassDropdown className="cw-select" value={one.shape ?? "round"} onChange={(e) => editItems([one.id], (i) => ({ ...i, shape: e.target.value as CanvasItem["shape"] }))} aria-label="Shape">
                    {(["round", "rect", "ellipse", "diamond", "triangle", "hexagon", "cylinder"] as const).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </GlassDropdown>
                )}
                {one && (one.kind === "text" || one.kind === "sticky" || one.kind === "shape") && (
                  <GlassDropdown className="cw-select" value={one.size ?? (one.kind === "text" ? 28 : one.kind === "sticky" ? 18 : 16)} onChange={(e) => editItems([one.id], (i) => ({ ...i, size: Number(e.target.value) }))} aria-label="Text size">
                    {[12, 14, 16, 18, 22, 28, 36, 48, 64].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </GlassDropdown>
                )}
                {sel.length === 1 && one?.kind !== "frame" && (
                  <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => addNext(sel[0])} title="Add a connected note (Tab)">
                    + Next
                  </button>
                )}
                <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => editItems(sel, (i) => ({ ...i, z: Math.max(0, ...d.items.map((x) => x.z ?? 0)) + 1 }))}>
                  To front
                </button>
                {sel.length > 1 && (
                  <button
                    className="cw-btn h-7 px-2 text-[11.5px]"
                    onClick={() => {
                      const b = boundsOf(sel.map((x) => byId.get(x)!).filter(Boolean));
                      if (b) addItem(newItem("frame", { x: b.x - 30, y: b.y - 50, w: b.w + 60, h: b.h + 80, text: "Section", z: -1 }), "Framed the selection");
                    }}
                  >
                    Frame them
                  </button>
                )}
              </>
            )}
            <button className="cw-btn h-7 px-2 text-[11.5px] hover:text-bad" onClick={removeSel}>
              Delete
            </button>
          </div>
        )}

        <Minimap d={d} view={view} size={size} onGo={(x, y) => setView({ ...view, x: size.w / 2 - x * view.zoom, y: size.h / 2 - y * view.zoom })} />
        {!d.items.length && (
          <div className="cw-board-empty">
            Double-click anywhere for a sticky note, or pick a tool above. Drag the dots on a note to connect it, Tab adds a connected note, and the Spark partner can sketch mind maps, flows and architectures for you.
          </div>
        )}
      </div>
    </div>
  );
}

function Item({ it, selected, editing, spark, onDown, onDouble, onText, onDone }: { it: CanvasItem; selected: boolean; editing: boolean; spark?: string; onDown: (e: React.PointerEvent) => void; onDouble: () => void; onText: (p: Partial<CanvasItem>) => void; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editing) return;
    const el = it.kind === "card" ? titleRef.current : ref.current;
    if (!el) return;
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
  }, [editing, it.kind]);
  const style: React.CSSProperties = { left: it.x, top: it.y, width: it.w, height: it.h, zIndex: it.kind === "frame" ? 0 : 1 + (it.z ?? 0) };
  const editable = (html: string, key: "text" | "title", className: string, refEl: React.RefObject<HTMLDivElement | null>, extra?: React.CSSProperties) =>
    editing ? (
      <div
        ref={refEl}
        className={cx(className, "cw-item-edit")}
        contentEditable
        suppressContentEditableWarning
        style={extra}
        dangerouslySetInnerHTML={{ __html: safeHtml(html) }}
        onBlur={(e) => {
          onText({ [key]: e.currentTarget.innerHTML.replace(/<div>/g, "<br>").replace(/<\/div>/g, "") });
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) onDone();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") (e.currentTarget as HTMLElement).blur();
          if (e.key === "Enter" && key === "title") (e.preventDefault(), (e.currentTarget.parentElement?.querySelector(".cw-card-body") as HTMLElement | null)?.focus());
        }}
        onPointerDown={(e) => e.stopPropagation()}
      />
    ) : (
      <div className={className} style={extra} dangerouslySetInnerHTML={{ __html: safeHtml(html) }} />
    );
  const spk = spark ? <span className="cw-spark-cursor">{spark}</span> : null;

  if (it.kind === "frame")
    return (
      <div className={cx("cw-frame", selected && "cw-item-on")} style={{ ...style, borderColor: it.color, background: `color-mix(in srgb, ${it.color ?? "#9bd0ff"} 10%, transparent)` }} onPointerDown={onDown} onDoubleClick={onDouble}>
        {spk}
        <div className="cw-frame-title" onPointerDown={onDown}>
          {editable(it.text ?? "", "text", "cw-frame-name", ref)}
        </div>
      </div>
    );
  if (it.kind === "pen")
    return (
      <svg className={cx("cw-pen", selected && "cw-pen-on")} style={{ ...style, overflow: "visible" }} onPointerDown={onDown}>
        <path d={penPath(it.points ?? [])} fill="none" stroke={it.color} strokeOpacity={it.highlighter ? 0.35 : 1} strokeWidth={it.penW ?? 3} strokeLinecap="round" strokeLinejoin="round" />
        <path d={penPath(it.points ?? [])} fill="none" stroke="transparent" strokeWidth={Math.max(14, (it.penW ?? 3) + 10)} style={{ pointerEvents: "stroke" }} />
      </svg>
    );
  if (it.kind === "image")
    return (
      <div className={cx("cw-item cw-item-image", selected && "cw-item-on")} style={style} onPointerDown={onDown}>
        {spk}
        {it.src ? <img src={it.src} alt="" draggable={false} /> : null}
      </div>
    );
  if (it.kind === "shape")
    return (
      <div className={cx("cw-item cw-item-shape", selected && "cw-item-on")} style={style} onPointerDown={onDown} onDoubleClick={onDouble}>
        {spk}
        <svg className="absolute inset-0 overflow-visible" width={it.w} height={it.h} aria-hidden="true">
          <path d={shapePath(it.shape, it.w, it.h)} fill={it.color ?? "#9bd0ff"} stroke="rgba(15,23,42,.3)" strokeWidth={1.5} />
        </svg>
        {editable(it.text ?? "", "text", "cw-item-text", ref, { color: inkOn(it.color), fontSize: it.size ?? 16 })}
      </div>
    );
  if (it.kind === "card")
    return (
      <div className={cx("cw-item cw-item-card", selected && "cw-item-on")} style={{ ...style, borderLeftColor: it.color }} onPointerDown={onDown} onDoubleClick={onDouble}>
        {spk}
        {editable(it.title ?? "", "title", "cw-card-title", titleRef)}
        {editable(it.text ?? "", "text", "cw-card-body", ref)}
      </div>
    );
  if (it.kind === "text")
    return (
      <div className={cx("cw-item cw-item-textbox", selected && "cw-item-on")} style={style} onPointerDown={onDown} onDoubleClick={onDouble}>
        {spk}
        {editable(it.text ?? "", "text", "cw-item-text cw-item-text-left", ref, { fontSize: it.size ?? 28 })}
      </div>
    );
  return (
    <div className={cx("cw-item cw-item-sticky", selected && "cw-item-on")} style={{ ...style, background: it.color ?? "#ffe066" }} onPointerDown={onDown} onDoubleClick={onDouble}>
      {spk}
      {editable(it.text ?? "", "text", "cw-item-text", ref, { fontSize: it.size ?? 18 })}
    </div>
  );
}

function Minimap({ d, view, size, onGo }: { d: CanvasData; view: { x: number; y: number; zoom: number }; size: { w: number; h: number }; onGo: (x: number, y: number) => void }) {
  const W = 180;
  const H = 120;
  const vis = { x: -view.x / view.zoom, y: -view.y / view.zoom, w: size.w / view.zoom, h: size.h / view.zoom };
  const b = boundsOf([...d.items, vis]) ?? vis;
  const k = Math.min(W / b.w, H / b.h) * 0.92;
  const ox = (W - b.w * k) / 2 - b.x * k;
  const oy = (H - b.h * k) / 2 - b.y * k;
  const go = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    onGo((e.clientX - r.left - ox) / k, (e.clientY - r.top - oy) / k);
  };
  if (!d.items.length) return null;
  return (
    <div
      className="cw-minimap"
      onPointerDown={(e) => {
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        go(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && go(e)}
      title="Minimap: click to go there"
    >
      <svg width={W} height={H} aria-hidden="true">
        {d.items.map((i) => (
          <rect key={i.id} x={ox + i.x * k} y={oy + i.y * k} width={Math.max(1.5, i.w * k)} height={Math.max(1.5, i.h * k)} fill={i.kind === "frame" ? "none" : i.kind === "card" ? "#e2e8f0" : (i.color ?? "#94a3b8")} stroke={i.kind === "frame" ? (i.color ?? "#94a3b8") : "none"} rx={1} />
        ))}
        <rect x={ox + vis.x * k} y={oy + vis.y * k} width={vis.w * k} height={vis.h * k} fill="none" stroke="var(--color-spark)" strokeWidth={1.5} rx={2} />
      </svg>
    </div>
  );
}
