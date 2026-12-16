/* Spark Slides: a filmstrip, a 16:9 canvas with snapping, an inspector, themes and smart
   layouts, speaker notes, transitions and animations, and the slideshow. */

import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { applyLayout, H, ICONS, LAYOUTS, paletteOf, slideFrom, THEMES, W } from "@/core/cowork/slides";
import { cleanHtml, newId, type ChartType, type DeckData, type Palette, type ShapeKind, type Slide, type SlideElement } from "@/core/cowork/types";
import { canRedo, canUndo, change, redo, setFocus, undo, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconDownload, IconPlay, IconRedo, IconSpark, IconUndo } from "../../icons";
import { cx } from "../../primitives";
import { Menu } from "../Menu";
import { shrinkImage } from "../docs/caret";
import { safeHtml } from "../safe";
import { Present } from "./Present";
import { boxStyle, ElementBody, fontOf, SlideView } from "./SlideView";

import { GlassDropdown } from "../../pickers";
const UI_KEY = "spark.v7.cowork.slidesui";
const ui = (() => {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") as { grid?: boolean; ruler?: boolean; snap?: boolean; format?: boolean };
  } catch {
    return {};
  }
})();
const lastSlide = new Map<string, number>();
let clipboard: SlideElement[] = [];

type Box = { x: number; y: number; w: number; h: number };
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export default function SlidesEditor({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "slides") return null;
  return <SlidesInner id={id} deck={f.data} title={f.title} />;
}

function SlidesInner({ id, deck, title }: { id: string; deck: DeckData; title: string }) {
  const toast = useStore((s) => s.toast);
  const p = paletteOf(deck);
  const [cur, setCurState] = useState(() => Math.min(lastSlide.get(id) ?? 0, Math.max(0, deck.slides.length - 1)));
  const setCur = useCallback((n: number) => (lastSlide.set(id, n), setCurState(n)), [id]);
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Partial<SlideElement>> | null>(null);
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [grid, setGrid] = useState(ui.grid ?? false);
  const [ruler, setRuler] = useState(ui.ruler ?? false);
  // the format panel on the right; hidden by default when the window is narrow
  const [format, setFormat] = useState(ui.format ?? window.innerWidth >= 1180);
  const [snap, setSnap] = useState(ui.snap ?? true);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 800, h: 500 });
  const slide: Slide | undefined = deck.slides[Math.min(cur, deck.slides.length - 1)];
  const cursor = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));

  useEffect(() => localStorage.setItem(UI_KEY, JSON.stringify({ grid, ruler, snap, format })), [grid, ruler, snap, format]);
  useEffect(() => {
    if (cur > deck.slides.length - 1) setCur(Math.max(0, deck.slides.length - 1));
  }, [deck.slides.length, cur, setCur]);
  // follow the partner to the slide it's changing
  useEffect(() => {
    if (!cursor) return;
    const i = deck.slides.findIndex((s) => s.id === cursor.target || s.elements.some((e) => e.id === cursor.target));
    if (i >= 0) setCur(i);
  }, [cursor, deck.slides, setCur]);
  useEffect(() => {
    if (slide) setFocus({ file: id, target: `slide ${cur + 1} (${slide.id})${sel.length ? `, elements ${sel.join(", ")}` : ""}` });
  }, [id, cur, slide, sel]);
  useEffect(() => () => setFocus(null), []);
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = Math.max(0.1, Math.min((stage.w - (ruler ? 72 : 48)) / W, (stage.h - (ruler ? 72 : 48)) / H));
  const edit = useCallback((fn: (d: DeckData) => DeckData, opts?: Parameters<typeof change>[2]) => change<DeckData>(id, fn, opts), [id]);
  const editSlide = useCallback(
    (fn: (s: Slide) => Slide, opts?: Parameters<typeof change>[2]) => {
      const sid = slide?.id;
      if (!sid) return;
      edit((d) => ({ ...d, slides: d.slides.map((s) => (s.id === sid ? fn(s) : s)) }), opts);
    },
    [edit, slide?.id]
  );
  const editEls = useCallback(
    (ids: string[], fn: (e: SlideElement) => SlideElement, opts?: Parameters<typeof change>[2]) => editSlide((s) => ({ ...s, elements: s.elements.map((e) => (ids.includes(e.id) ? fn(e) : e)) }), opts),
    [editSlide]
  );
  const els = useMemo(() => (slide?.elements ?? []).map((e) => (drafts?.[e.id] ? { ...e, ...drafts[e.id] } : e)), [slide, drafts]);
  const selected = els.filter((e) => sel.includes(e.id));
  const one = selected.length === 1 ? selected[0] : undefined;

  /* ---------------- adding things ---------------- */

  const add = (el: Omit<SlideElement, "id">, label: string) => {
    const nid = newId();
    editSlide((s) => ({ ...s, elements: [...s.elements, { ...el, id: nid }] }), { label: `Added ${label}`, target: nid });
    setSel([nid]);
  };
  const addSlide = (layout = "content", after = cur) => {
    const ns = slideFrom(layout === "title" ? { layout, title: "Title", subtitle: "Subtitle" } : layout === "blank" ? { layout } : layout === "stat" ? { layout, stat: "42%", caption: "What the number means" } : layout === "quote" ? { layout, quote: "A line worth remembering.", caption: "Who said it" } : layout === "timeline" ? { layout, title: "Timeline", items: ["Start", "Build", "Launch", "Grow"] } : layout === "two" || layout === "comparison" ? { layout, title: "Title", left: ["A point"], right: ["Another point"], leftTitle: layout === "comparison" ? "Before" : undefined, rightTitle: layout === "comparison" ? "After" : undefined } : layout === "image" ? { layout, title: "Title", image: "", caption: "Caption" } : layout === "section" ? { layout, title: "Section" } : { layout, title: "Title", bullets: ["Your first point"] }, p);
    edit((d) => ({ ...d, slides: [...d.slides.slice(0, after + 1), { ...ns, transition: d.slides[after]?.transition }, ...d.slides.slice(after + 1)] }), { label: "Added a slide", target: ns.id });
    setCur(after + 1);
    setSel([]);
  };
  const imageInput = useRef<HTMLInputElement>(null);
  const imageTarget = useRef<string | null>(null);
  const onImage = async (file: File) => {
    try {
      const src = await shrinkImage(file);
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => undefined);
      const k = img.width && img.height ? img.height / img.width : 0.66;
      if (imageTarget.current) {
        const t = imageTarget.current;
        imageTarget.current = null;
        editEls([t], (e) => ({ ...e, src }), { label: "Replaced an image", target: t });
      } else {
        const w = Math.min(720, k > 1 ? 400 / k : 720);
        add({ kind: "image", x: (W - w) / 2, y: (H - w * k) / 2, w, h: w * k, src, fit: "cover", radius: 12 }, "an image");
      }
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  /* ---------------- pointer: move, resize, rotate, marquee ---------------- */

  const toSlide = (e: { clientX: number; clientY: number }) => {
    const r = stageRef.current!.querySelector<HTMLElement>(".cw-canvas")!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const groupOf = (el: SlideElement) => (el.group ? els.filter((x) => x.group === el.group).map((x) => x.id) : [el.id]);

  const snapBox = (box: Box, skip: string[]): { dx: number; dy: number; gx: number[]; gy: number[] } => {
    if (!snap) return { dx: 0, dy: 0, gx: [], gy: [] };
    const tol = 6 / scale;
    const others = els.filter((e) => !skip.includes(e.id));
    const xs = [0, W / 2, W, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
    const ys = [0, H / 2, H, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
    const best = (edges: number[], lines: number[]) => {
      let d = Infinity;
      for (const e of edges) for (const l of lines) if (Math.abs(l - e) < Math.abs(d)) d = l - e;
      return Math.abs(d) <= tol ? d : 0;
    };
    let dx = best([box.x, box.x + box.w / 2, box.x + box.w], xs);
    let dy = best([box.y, box.y + box.h / 2, box.y + box.h], ys);
    if (grid && !dx) dx = Math.round(box.x / 20) * 20 - box.x;
    if (grid && !dy) dy = Math.round(box.y / 20) * 20 - box.y;
    const nb = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
    const near = (v: number, l: number) => Math.abs(v - l) < 0.5;
    return {
      dx,
      dy,
      gx: xs.filter((l) => [nb.x, nb.x + nb.w / 2, nb.x + nb.w].some((v) => near(v, l))),
      gy: ys.filter((l) => [nb.y, nb.y + nb.h / 2, nb.y + nb.h].some((v) => near(v, l))),
    };
  };

  const startMove = (e: React.PointerEvent, el: SlideElement) => {
    if (e.button !== 0 || editing === el.id) return;
    e.stopPropagation();
    const ids = groupOf(el);
    let now = sel;
    if (e.shiftKey) now = sel.includes(el.id) ? sel.filter((x) => !ids.includes(x)) : [...sel, ...ids];
    else if (!sel.includes(el.id)) now = ids;
    setSel(now);
    if (editing) setEditing(null);
    const start = toSlide(e);
    const moving = els.filter((x) => now.includes(x.id));
    if (!moving.length) return;
    const bb = bbox(moving);
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const at = toSlide(ev);
      let dx = at.x - start.x;
      let dy = at.y - start.y;
      if (!moved && Math.hypot(dx * scale, dy * scale) < 3) return;
      moved = true;
      if (ev.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0);
      const s = ev.altKey ? { dx: 0, dy: 0, gx: [], gy: [] } : snapBox({ ...bb, x: bb.x + dx, y: bb.y + dy }, now);
      dx += s.dx;
      dy += s.dy;
      setGuides({ x: s.gx, y: s.gy });
      setDrafts(Object.fromEntries(moving.map((m) => [m.id, { x: Math.round(m.x + dx), y: Math.round(m.y + dy) }])));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setGuides({ x: [], y: [] });
      setDrafts((dr) => {
        if (moved && dr) editEls(Object.keys(dr), (x) => ({ ...x, ...dr[x.id] }), { label: `Moved ${Object.keys(dr).length > 1 ? `${Object.keys(dr).length} elements` : "an element"}` });
        return null;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (e: React.PointerEvent, el: SlideElement, h: Handle) => {
    e.stopPropagation();
    e.preventDefault();
    const start = toSlide(e);
    const o = { x: el.x, y: el.y, w: el.w, h: el.h };
    const ratio = o.w / Math.max(1, o.h);
    const onMove = (ev: PointerEvent) => {
      const at = toSlide(ev);
      const dx = at.x - start.x;
      const dy = at.y - start.y;
      let { x, y, w, h: hh } = o;
      if (h.includes("e")) w = o.w + dx;
      if (h.includes("w")) {
        w = o.w - dx;
        x = o.x + dx;
      }
      if (h.includes("s")) hh = o.h + dy;
      if (h.includes("n")) {
        hh = o.h - dy;
        y = o.y + dy;
      }
      const keep = ev.shiftKey !== (el.kind === "image" || el.kind === "icon");
      if (keep && h.length === 2) {
        if (w / ratio > hh) hh = w / ratio;
        else w = hh * ratio;
        if (h.includes("w")) x = o.x + o.w - w;
        if (h.includes("n")) y = o.y + o.h - hh;
      }
      w = Math.max(12, w);
      hh = Math.max(12, hh);
      // the moving edges snap too
      if (snap && !ev.altKey) {
        const s = snapBox({ x, y, w, h: hh }, [el.id]);
        if (h.includes("e")) w += s.dx;
        if (h.includes("w")) (x += s.dx), (w -= s.dx);
        if (h.includes("s")) hh += s.dy;
        if (h.includes("n")) (y += s.dy), (hh -= s.dy);
        setGuides({ x: s.gx, y: s.gy });
      }
      setDrafts({ [el.id]: { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) } });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setGuides({ x: [], y: [] });
      setDrafts((dr) => {
        if (dr) editEls([el.id], (x) => ({ ...x, ...dr[el.id] }), { label: "Resized an element", target: el.id });
        return null;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startRotate = (e: React.PointerEvent, el: SlideElement) => {
    e.stopPropagation();
    e.preventDefault();
    const c = { x: el.x + el.w / 2, y: el.y + el.h / 2 };
    const onMove = (ev: PointerEvent) => {
      const at = toSlide(ev);
      let a = (Math.atan2(at.y - c.y, at.x - c.x) * 180) / Math.PI + 90;
      a = ((a % 360) + 360) % 360;
      if (ev.shiftKey || Math.abs(a % 90) < 4 || Math.abs((a % 90) - 90) < 4) a = Math.round(a / (ev.shiftKey ? 15 : 90)) * (ev.shiftKey ? 15 : 90);
      setDrafts({ [el.id]: { rot: Math.round(a) % 360 } });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDrafts((dr) => {
        if (dr) editEls([el.id], (x) => ({ ...x, ...dr[el.id] }), { label: "Rotated an element", target: el.id });
        return null;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startMarquee = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (editing) setEditing(null);
    const a = toSlide(e);
    if (!e.shiftKey) setSel([]);
    const base = e.shiftKey ? sel : [];
    const onMove = (ev: PointerEvent) => {
      const b = toSlide(ev);
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
      setMarquee(box);
      const hit = els.filter((x) => x.x < box.x + box.w && x.x + x.w > box.x && x.y < box.y + box.h && x.y + x.h > box.y).flatMap(groupOf);
      setSel([...new Set([...base, ...hit])]);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setMarquee(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  /* ---------------- arranging ---------------- */

  const zMove = (how: "up" | "down" | "top" | "bottom") =>
    editSlide(
      (s) => {
        const list = [...s.elements];
        const ids = new Set(sel);
        if (how === "top") return { ...s, elements: [...list.filter((e) => !ids.has(e.id)), ...list.filter((e) => ids.has(e.id))] };
        if (how === "bottom") return { ...s, elements: [...list.filter((e) => ids.has(e.id)), ...list.filter((e) => !ids.has(e.id))] };
        if (how === "up") for (let i = list.length - 2; i >= 0; i--) if (ids.has(list[i].id) && !ids.has(list[i + 1].id)) [list[i], list[i + 1]] = [list[i + 1], list[i]];
        if (how === "down") for (let i = 1; i < list.length; i++) if (ids.has(list[i].id) && !ids.has(list[i - 1].id)) [list[i], list[i - 1]] = [list[i - 1], list[i]];
        return { ...s, elements: list };
      },
      { label: how === "up" ? "Brought forward" : how === "down" ? "Sent backward" : how === "top" ? "Brought to front" : "Sent to back" }
    );
  const align = (how: "left" | "center" | "right" | "top" | "middle" | "bottom" | "hdist" | "vdist") => {
    if (!selected.length) return;
    const bb = selected.length > 1 ? bbox(selected) : { x: 0, y: 0, w: W, h: H };
    if (how === "hdist" || how === "vdist") {
      if (selected.length < 3) return;
      const horiz = how === "hdist";
      const sorted = [...selected].sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
      const total = sorted.reduce((t, e) => t + (horiz ? e.w : e.h), 0);
      const gap = ((horiz ? bb.w : bb.h) - total) / (sorted.length - 1);
      let at = horiz ? bb.x : bb.y;
      const pos = new Map<string, number>();
      for (const e of sorted) {
        pos.set(e.id, at);
        at += (horiz ? e.w : e.h) + gap;
      }
      editEls(sel, (e) => (horiz ? { ...e, x: Math.round(pos.get(e.id)!) } : { ...e, y: Math.round(pos.get(e.id)!) }), { label: "Distributed elements" });
      return;
    }
    editEls(
      sel,
      (e) => {
        switch (how) {
          case "left":
            return { ...e, x: bb.x };
          case "center":
            return { ...e, x: Math.round(bb.x + bb.w / 2 - e.w / 2) };
          case "right":
            return { ...e, x: bb.x + bb.w - e.w };
          case "top":
            return { ...e, y: bb.y };
          case "middle":
            return { ...e, y: Math.round(bb.y + bb.h / 2 - e.h / 2) };
          default:
            return { ...e, y: bb.y + bb.h - e.h };
        }
      },
      { label: `Aligned ${how}` }
    );
  };
  const group = () => {
    if (sel.length < 2) return;
    const g = newId(6);
    editEls(sel, (e) => ({ ...e, group: g }), { label: "Grouped elements" });
  };
  const ungroup = () => editEls(sel, (e) => ({ ...e, group: undefined }), { label: "Ungrouped" });
  const remove = () => {
    if (!sel.length) return;
    editSlide((s) => ({ ...s, elements: s.elements.filter((e) => !sel.includes(e.id)) }), { label: `Deleted ${sel.length > 1 ? `${sel.length} elements` : "an element"}` });
    setSel([]);
  };
  const duplicate = (list = selected, dx = 24) => {
    if (!list.length) return;
    const groups = new Map<string, string>();
    const copies = list.map((e) => ({ ...structuredClone(e), id: newId(), x: e.x + dx, y: e.y + dx, group: e.group ? (groups.get(e.group) ?? groups.set(e.group, newId(6)).get(e.group)) : undefined, morph: undefined }));
    editSlide((s) => ({ ...s, elements: [...s.elements, ...copies] }), { label: copies.length > 1 ? `Pasted ${copies.length} elements` : "Pasted an element" });
    setSel(copies.map((c) => c.id));
  };

  /* ---------------- slides ---------------- */

  const dupSlide = (i: number) => {
    const s = deck.slides[i];
    if (!s) return;
    // the copy's elements remember where they came from, for Morph
    const copy: Slide = { ...structuredClone(s), id: newId(), elements: s.elements.map((e) => ({ ...structuredClone(e), morph: e.id, id: newId() })) };
    edit((d) => ({ ...d, slides: [...d.slides.slice(0, i + 1), copy, ...d.slides.slice(i + 1)] }), { label: "Duplicated a slide", target: copy.id });
    setCur(i + 1);
  };
  const delSlide = (i: number) => {
    if (deck.slides.length <= 1) return toast("A presentation keeps at least one slide.", "info");
    edit((d) => ({ ...d, slides: d.slides.filter((_, j) => j !== i) }), { label: "Deleted a slide" });
    setCur(Math.max(0, Math.min(i, deck.slides.length - 2)));
    setSel([]);
  };
  const moveSlide = (from: number, to: number) => {
    if (from === to || to < 0 || to >= deck.slides.length) return;
    edit(
      (d) => {
        const list = [...d.slides];
        const [s] = list.splice(from, 1);
        list.splice(to, 0, s);
        return { ...d, slides: list };
      },
      { label: "Moved a slide" }
    );
    setCur(to);
  };

  /* ---------------- keys ---------------- */

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const typing = t.closest("input,textarea,select,[contenteditable]");
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && (k === "z" || k === "y") && !(typing && t.closest("[contenteditable]"))) {
      if (typing && !t.closest("[contenteditable]") && t.tagName !== "SELECT") return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) redo(id);
      else undo(id);
      return;
    }
    if (typing) {
      if (e.key === "Escape") (t as HTMLElement).blur();
      return;
    }
    if (e.key === "F5" || (mod && e.key === "Enter")) {
      e.preventDefault();
      setPresenting(e.shiftKey ? 0 : cur);
      return;
    }
    if (mod && k === "d") {
      e.preventDefault();
      if (sel.length) duplicate();
      else dupSlide(cur);
      return;
    }
    if (mod && k === "c" && sel.length) {
      clipboard = structuredClone(selected);
      return;
    }
    if (mod && k === "x" && sel.length) {
      clipboard = structuredClone(selected);
      remove();
      return;
    }
    if (mod && k === "v" && clipboard.length) {
      e.preventDefault();
      duplicate(clipboard, 24);
      return;
    }
    if (mod && k === "a") {
      e.preventDefault();
      setSel(els.map((x) => x.id));
      return;
    }
    if (mod && k === "g") {
      e.preventDefault();
      if (e.shiftKey) ungroup();
      else group();
      return;
    }
    if (mod && (e.key === "]" || e.key === "[")) {
      e.preventDefault();
      zMove(e.key === "]" ? (e.shiftKey ? "top" : "up") : e.shiftKey ? "bottom" : "down");
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && sel.length) {
      e.preventDefault();
      remove();
      return;
    }
    if (e.key === "Escape") return setSel([]);
    if (e.key === "Enter" && one && (one.kind === "text" || one.kind === "shape")) {
      e.preventDefault();
      setEditing(one.id);
      return;
    }
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      if (!sel.length) {
        if (e.key === "ArrowDown" || e.key === "ArrowRight") setCur(Math.min(deck.slides.length - 1, cur + 1));
        else setCur(Math.max(0, cur - 1));
        return;
      }
      const n = e.shiftKey ? 10 : 1;
      const dx = e.key === "ArrowLeft" ? -n : e.key === "ArrowRight" ? n : 0;
      const dy = e.key === "ArrowUp" ? -n : e.key === "ArrowDown" ? n : 0;
      editEls(sel, (x) => ({ ...x, x: x.x + dx, y: x.y + dy }), { coalesce: `nudge:${sel.join()}` });
    }
  };

  const askPartner = (prompt: string) => {
    useCowork.setState({ drawer: true });
    void useStore.getState().send(prompt, []);
  };
  const doExport = async (fmt: string) => {
    const f = useCowork.getState().files[id];
    if (!f) return;
    try {
      const io = await import("../io");
      await io.exportFile(f, fmt);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, "error");
    }
  };

  if (!slide) return null;
  const canvasW = W * scale;
  const canvasH = H * scale;

  return (
    <div className="flex h-full min-h-0 flex-col outline-none" tabIndex={-1} onKeyDown={onKeyDown}>
      {/* toolbar */}
      <div className="cw-toolbar" role="toolbar" aria-label="Presentation">
        <button className="cw-tool" onClick={() => undo(id)} disabled={!canUndo(id)} title="Undo (Ctrl+Z)" aria-label="Undo">
          <IconUndo size={14} />
        </button>
        <button className="cw-tool" onClick={() => redo(id)} disabled={!canRedo(id)} title="Redo (Ctrl+Y)" aria-label="Redo">
          <IconRedo size={14} />
        </button>
        <span className="cw-sep" />
        <Menu label="New slide">
          {(close) =>
            LAYOUTS.map((l) => (
              <button key={l.id} className="cw-menu-item" onClick={() => (close(), addSlide(l.id))}>
                <LayoutGlyph id={l.id} /> {l.name}
              </button>
            ))
          }
        </Menu>
        <button className="cw-tool px-2 text-[12.5px]" onClick={() => add({ kind: "text", x: 440, y: 310, w: 400, h: 90, html: "Text", size: 32, font: "body" }, "a text box")} title="Text box">
          Text
        </button>
        <Menu label="Shape">
          {(close) => (
            <div className="grid grid-cols-4 gap-1 p-1">
              {(["rect", "round", "ellipse", "triangle", "diamond", "arrow", "star", "line"] as ShapeKind[]).map((s) => (
                <button
                  key={s}
                  className="cw-tool size-11"
                  title={s}
                  onClick={() => {
                    close();
                    add(s === "line" ? { kind: "shape", shape: s, x: 440, y: 356, w: 400, h: 8, fill: p.muted, border: { w: 4, color: p.muted } } : { kind: "shape", shape: s, x: 540, y: 260, w: 200, h: 200, fill: p.accent, radius: 24 }, `a ${s}`);
                  }}
                >
                  <svg width="26" height="26" viewBox="0 0 26 26">
                    <path d={shapePreview(s)} fill={s === "line" ? "none" : "currentColor"} stroke="currentColor" strokeWidth={s === "line" ? 2 : 0} opacity={0.75} />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </Menu>
        <Menu label="Icon">
          {(close) => (
            <div className="grid w-[264px] grid-cols-7 gap-1 p-1">
              {Object.keys(ICONS).map((k) => (
                <button key={k} className="cw-tool size-8" title={k} onClick={() => (close(), add({ kind: "icon", icon: k, x: 600, y: 320, w: 80, h: 80, color: p.accent }, `the ${k} icon`))}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                    <path d={ICONS[k]} />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </Menu>
        <button className="cw-tool px-2 text-[12.5px]" onClick={() => ((imageTarget.current = null), imageInput.current?.click())}>
          Image
        </button>
        <Menu label="More">
          {(close) => (
            <>
              <button className="cw-menu-item" onClick={() => (close(), add({ kind: "chart", x: 240, y: 170, w: 800, h: 440, chart: { type: "bar", labels: ["Q1", "Q2", "Q3", "Q4"], series: [{ name: "Revenue", values: [12, 19, 15, 24] }] } }, "a chart"))}>
                Chart
              </button>
              <button className="cw-menu-item" onClick={() => (close(), add({ kind: "code", x: 240, y: 180, w: 800, h: 360, code: "function hello(name) {\n  return `Hello, ${name}!`;\n}", size: 20, fill: p.surface, radius: 14, font: "mono" }, "a code snippet"))}>
                Code snippet
              </button>
              <button
                className="cw-menu-item"
                onClick={() => {
                  close();
                  const sheet = Object.values(useCowork.getState().files).find((x) => x.kind === "sheet" && !x.trashed);
                  if (!sheet) return toast("Make a Spark Sheet first, then link one of its charts or tables here.", "info");
                  const chart = sheet.kind === "sheet" ? sheet.data.sheets.flatMap((s) => s.charts ?? [])[0] : undefined;
                  add({ kind: "embed", x: 200, y: 170, w: 880, h: 460, embed: { file: sheet.id, chart: chart?.id, range: chart ? undefined : "A1:D8" } }, "a live sheet");
                }}
              >
                Live chart or table from Sheets
              </button>
            </>
          )}
        </Menu>
        <span className="cw-sep" />
        <Menu label="Arrange">
          {(close) => (
            <div className="w-56" onClick={close}>
              <div className="cw-float-title">Order</div>
              <button className="cw-menu-item" disabled={!sel.length} onClick={() => zMove("top")}>
                Bring to front <kbd className="cw-kbd ml-auto">Ctrl+Shift+]</kbd>
              </button>
              <button className="cw-menu-item" disabled={!sel.length} onClick={() => zMove("up")}>
                Bring forward <kbd className="cw-kbd ml-auto">Ctrl+]</kbd>
              </button>
              <button className="cw-menu-item" disabled={!sel.length} onClick={() => zMove("down")}>
                Send backward <kbd className="cw-kbd ml-auto">Ctrl+[</kbd>
              </button>
              <button className="cw-menu-item" disabled={!sel.length} onClick={() => zMove("bottom")}>
                Send to back <kbd className="cw-kbd ml-auto">Ctrl+Shift+[</kbd>
              </button>
              <div className="cw-float-title">Align {selected.length > 1 ? "to each other" : "to the slide"}</div>
              <div className="grid grid-cols-3 gap-0.5 px-1">
                {(["left", "center", "right", "top", "middle", "bottom"] as const).map((a) => (
                  <button key={a} className="cw-tool h-7 text-[11.5px] capitalize" disabled={!sel.length} onClick={() => align(a)}>
                    {a}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-0.5 px-1 pt-0.5">
                <button className="cw-tool h-7 text-[11.5px]" disabled={sel.length < 3} onClick={() => align("hdist")}>
                  Space across
                </button>
                <button className="cw-tool h-7 text-[11.5px]" disabled={sel.length < 3} onClick={() => align("vdist")}>
                  Space down
                </button>
              </div>
              <div className="cw-float-title">Group</div>
              <button className="cw-menu-item" disabled={sel.length < 2} onClick={group}>
                Group <kbd className="cw-kbd ml-auto">Ctrl+G</kbd>
              </button>
              <button className="cw-menu-item" disabled={!selected.some((e) => e.group)} onClick={ungroup}>
                Ungroup <kbd className="cw-kbd ml-auto">Ctrl+Shift+G</kbd>
              </button>
            </div>
          )}
        </Menu>
        <button className={cx("cw-tool px-2 text-[12.5px]", grid && "cw-tool-on")} onClick={() => setGrid(!grid)} title="Grid (snaps to 20 px)">
          Grid
        </button>
        <button className={cx("cw-tool px-2 text-[12.5px]", ruler && "cw-tool-on")} onClick={() => setRuler(!ruler)} title="Rulers">
          Rulers
        </button>
        <button className={cx("cw-tool px-2 text-[12.5px]", snap && "cw-tool-on")} onClick={() => setSnap(!snap)} title="Snap to edges and centres (hold Alt to skip)">
          Snap
        </button>
        <button className={cx("cw-tool px-2 text-[12.5px]", format && "cw-tool-on")} onClick={() => setFormat(!format)} title="Show or hide the format panel">
          Format
        </button>
        <span className="cw-sep" />
        <Menu
          label={
            <>
              <IconSpark size={13} className="text-spark" /> Spark
            </>
          }
        >
          {(close) =>
            [
              ["Redesign this slide", `Redesign slide ${cur + 1} (${slide.id}) of “${title}” (id ${id}): pick a better layout, tidy alignment and spacing, and add a fitting icon or visual.`],
              ["Suggest visuals & icons", `Add fitting icons or visuals to the slides of “${title}” (id ${id}) that have none. Keep it tasteful.`],
              ["Write speaker notes", `Write natural speaker notes for every slide of “${title}” (id ${id}).`],
              ["Smooth transitions & animations", `Give “${title}” (id ${id}) smooth transitions (Morph where a slide continues the last one) and gentle entrance animations for the key points.`],
              ["Tighten the wording", `Make the text on every slide of “${title}” (id ${id}) shorter and punchier, without losing meaning.`],
            ].map(([label, prompt]) => (
              <button key={label} className="cw-menu-item" onClick={() => (close(), askPartner(prompt))}>
                {label}
              </button>
            ))
          }
        </Menu>
        <span className="flex-1" />
        <Menu
          label={
            <>
              <IconDownload size={13} /> Export
            </>
          }
          align="right"
        >
          {(close) => (
            <>
              <button className="cw-menu-item" onClick={() => (close(), void doExport("pdf"))}>
                PDF (.pdf)
              </button>
              <button className="cw-menu-item" onClick={() => (close(), void doExport("png"))}>
                Images of every slide (.zip of .png)
              </button>
            </>
          )}
        </Menu>
        <button className="cw-btn cw-btn-primary ml-1 flex items-center gap-1.5" onClick={() => setPresenting(cur)} title="Present from this slide (F5 · Shift+F5 from the start)">
          <IconPlay size={12} /> Present
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* filmstrip */}
        <Filmstrip deck={deck} cur={cur} onPick={(i) => (setCur(i), setSel([]))} onDup={dupSlide} onDel={delSlide} onMove={moveSlide} onHide={(i) => edit((d) => ({ ...d, slides: d.slides.map((s, j) => (j === i ? { ...s, hidden: !s.hidden } : s)) }), { label: deck.slides[i].hidden ? "Showed a slide" : "Hid a slide" })} onAdd={() => addSlide("content", deck.slides.length - 1)} cursorSlide={cursor ? deck.slides.findIndex((s) => s.id === cursor.target || s.elements.some((e) => e.id === cursor.target)) : -1} />

        {/* canvas */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={stageRef} className="cw-slide-stage relative min-h-0 flex-1 overflow-hidden" onPointerDown={(e) => e.target === e.currentTarget && (setSel([]), setEditing(null))}>
            <div className="absolute" style={{ left: (stage.w - canvasW) / 2 + (ruler ? 12 : 0), top: (stage.h - canvasH) / 2 + (ruler ? 12 : 0), width: canvasW, height: canvasH }}>
              {ruler && <Rulers scale={scale} sel={selected.length ? bbox(selected) : null} />}
              <div className="cw-canvas absolute inset-0 overflow-hidden" style={{ background: slide.bg ?? p.bg }} onPointerDown={(e) => (e.target as HTMLElement).classList.contains("cw-canvas-inner") && startMarquee(e)}>
                <div className="cw-canvas-inner absolute left-0 top-0" style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
                  {grid && <div className="cw-grid pointer-events-none absolute inset-0" />}
                  {els.map((el) => (
                    <div
                      key={el.id}
                      data-el={el.id}
                      style={{ ...boxStyle(el), cursor: editing === el.id ? "text" : "move" }}
                      className={cx("cw-el", cursor?.target === el.id && "cw-el-spark")}
                      onPointerDown={(e) => startMove(e, el)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setSel([el.id]);
                        if (el.kind === "text" || el.kind === "shape") setEditing(el.id);
                        if (el.kind === "image") {
                          imageTarget.current = el.id;
                          imageInput.current?.click();
                        }
                      }}
                    >
                      <div style={{ position: "relative", width: "100%", height: "100%", pointerEvents: editing === el.id ? "auto" : "none" }}>
                        <ElementBody el={el} p={p} editing={editing === el.id} />
                        {editing === el.id && <TextEdit el={el} p={p} onDone={(html) => (setEditing(null), html !== el.html && editEls([el.id], (x) => ({ ...x, html }), { label: "Edited text", target: el.id }))} />}
                      </div>
                    </div>
                  ))}
                  {/* selection */}
                  {selected.map((el) => (
                    <div key={`s${el.id}`} className="cw-sel" style={{ left: el.x, top: el.y, width: el.w, height: el.h, transform: el.rot ? `rotate(${el.rot}deg)` : undefined, borderWidth: 1.5 / scale }}>
                      {one && editing !== el.id && (
                        <>
                          {(["n", "s", "e", "w", "ne", "nw", "se", "sw"] as Handle[]).map((h) => (
                            <span key={h} className={`cw-handle-${h} cw-h`} style={{ width: 10 / scale, height: 10 / scale, borderWidth: 1.5 / scale, margin: -5 / scale }} onPointerDown={(e) => startResize(e, el, h)} />
                          ))}
                          <span className="cw-rot" style={{ width: 12 / scale, height: 12 / scale, top: -32 / scale, marginLeft: -6 / scale, borderWidth: 1.5 / scale }} onPointerDown={(e) => startRotate(e, el)} title="Rotate (Shift: 15° steps)" />
                        </>
                      )}
                    </div>
                  ))}
                  {guides.x.map((x, i) => (
                    <div key={`gx${i}`} className="cw-guide" style={{ left: x, top: 0, width: 1 / scale, height: H }} />
                  ))}
                  {guides.y.map((y, i) => (
                    <div key={`gy${i}`} className="cw-guide" style={{ top: y, left: 0, height: 1 / scale, width: W }} />
                  ))}
                  {marquee && <div className="cw-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / scale }} />}
                </div>
              </div>
              {cursor && (deck.slides[cur]?.id === cursor.target || els.some((e) => e.id === cursor.target)) && <span className="cw-spark-cursor !left-2 !top-2">Spark · {cursor.label}</span>}
            </div>
          </div>
          <Notes slide={slide} onChange={(notes) => editSlide((s) => ({ ...s, notes }), { coalesce: `notes:${slide.id}` })} />
        </div>

        {/* inspector */}
        <aside className="cw-inspector" hidden={!format}>
          {selected.length ? (
            <ElementInspector els={selected} p={p} edit={(fn, label) => editEls(sel, fn, { label, coalesce: label ? undefined : `insp:${sel.join()}` })} onImage={() => ((imageTarget.current = one?.id ?? null), imageInput.current?.click())} onDelete={remove} />
          ) : (
            <SlideInspector deck={deck} slide={slide} p={p} edit={edit} editSlide={editSlide} />
          )}
        </aside>
      </div>
      <input ref={imageInput} type="file" accept="image/*" className="hidden" onChange={(e) => (e.target.files?.[0] && void onImage(e.target.files[0]), (e.target.value = ""))} />
      {presenting !== null && <Present deck={deck} start={presenting} onClose={() => setPresenting(null)} />}
    </div>
  );
}

const bbox = (list: SlideElement[]): Box => {
  const x = Math.min(...list.map((e) => e.x));
  const y = Math.min(...list.map((e) => e.y));
  return { x, y, w: Math.max(...list.map((e) => e.x + e.w)) - x, h: Math.max(...list.map((e) => e.y + e.h)) - y };
};

function shapePreview(s: ShapeKind): string {
  return (
    {
      rect: "M3 5h20v16H3z",
      round: "M8 5h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5z",
      ellipse: "M13 4a9 9 0 1 1 0 18 9 9 0 0 1 0-18z",
      triangle: "M13 4l10 18H3z",
      diamond: "M13 3l10 10-10 10L3 13z",
      arrow: "M3 10h12V5l8 8-8 8v-5H3z",
      star: "M13 3l3 7h7l-5.5 4.5 2 7.5L13 17.5 6.5 22l2-7.5L3 10h7z",
      line: "M3 13h20",
    } as Record<ShapeKind, string>
  )[s];
}

function LayoutGlyph({ id }: { id: string }) {
  const r = (x: number, y: number, w: number, h: number, o = 0.6) => <rect x={x} y={y} width={w} height={h} rx={0.8} fill="currentColor" opacity={o} />;
  const parts: Record<string, React.ReactNode> = {
    title: [r(5, 6, 18, 3, 0.9), r(8, 11, 12, 2)],
    content: [r(3, 3, 14, 2.5, 0.9), r(3, 8, 22, 1.5), r(3, 11, 20, 1.5), r(3, 14, 18, 1.5)],
    two: [r(3, 3, 14, 2.5, 0.9), r(3, 8, 10, 8), r(15, 8, 10, 8)],
    comparison: [r(3, 3, 14, 2.5, 0.9), r(3, 8, 10, 2, 0.9), r(15, 8, 10, 2, 0.9), r(3, 11, 10, 5), r(15, 11, 10, 5)],
    timeline: [r(3, 10, 22, 1, 0.9), r(5, 8.5, 3, 3), r(12.5, 8.5, 3, 3), r(20, 8.5, 3, 3)],
    stat: [r(6, 4, 16, 7, 0.9), r(8, 13, 12, 2)],
    quote: [r(4, 4, 4, 4, 0.9), r(6, 9, 18, 2), r(6, 13, 12, 1.5)],
    image: [r(3, 3, 11, 13), r(16, 5, 9, 2.5, 0.9), r(16, 10, 8, 1.5)],
    section: [r(4, 7, 5, 1.2, 0.9), r(4, 10, 16, 3)],
    blank: [],
  };
  return (
    <svg width="28" height="19" viewBox="0 0 28 19" className="flex-none rounded-[3px] border border-line-strong text-muted" aria-hidden="true">
      {parts[id]}
    </svg>
  );
}

/* ---------------- editing text on the canvas ---------------- */

function TextEdit({ el, p, onDone }: { el: SlideElement; p: Palette; onDone: (html: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const n = ref.current!;
    n.innerHTML = safeHtml(el.html);
    n.focus();
    const r = document.createRange();
    r.selectNodeContents(n);
    const s = window.getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
    // the element's text only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const style: CSSProperties = {
    fontFamily: fontOf(el, p),
    fontSize: el.size ?? 24,
    fontWeight: el.weight ?? 400,
    color: el.color ?? (el.kind === "shape" ? p.fg : p.fg),
    textAlign: el.align ?? (el.kind === "shape" ? "center" : "left"),
    lineHeight: el.font === "head" ? 1.12 : 1.32,
    justifyContent: el.valign === "middle" || el.kind === "shape" ? "center" : el.valign === "bottom" ? "flex-end" : "flex-start",
    padding: el.kind === "shape" ? "0 12px" : undefined,
  };
  return (
    <div
      ref={ref}
      contentEditable
      suppressContentEditableWarning
      className="cw-el-text cw-el-editing absolute inset-0 outline-none"
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => onDone(cleanHtml(ref.current!.innerHTML))}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          ref.current!.blur();
        }
        if ((e.ctrlKey || e.metaKey) && ["b", "i", "u"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          document.execCommand(e.key.toLowerCase() === "b" ? "bold" : e.key.toLowerCase() === "i" ? "italic" : "underline");
        }
        e.stopPropagation();
      }}
    />
  );
}

/* ---------------- rulers ---------------- */

function Rulers({ scale, sel }: { scale: number; sel: Box | null }) {
  const ticks = (len: number) => Array.from({ length: Math.floor(len / 40) + 1 }, (_, i) => i * 40);
  return (
    <>
      <div className="cw-ruler cw-ruler-x" style={{ width: W * scale }}>
        {sel && <span className="cw-ruler-sel" style={{ left: sel.x * scale, width: sel.w * scale }} />}
        {ticks(W).map((t) => (
          <span key={t} className={cx("cw-tick", t % 160 === 0 && "cw-tick-major")} style={{ left: t * scale }}>
            {t % 160 === 0 ? t : ""}
          </span>
        ))}
      </div>
      <div className="cw-ruler cw-ruler-y" style={{ height: H * scale }}>
        {sel && <span className="cw-ruler-sel" style={{ top: sel.y * scale, height: sel.h * scale }} />}
        {ticks(H).map((t) => (
          <span key={t} className={cx("cw-tick", t % 160 === 0 && "cw-tick-major")} style={{ top: t * scale }}>
            {t % 160 === 0 ? t : ""}
          </span>
        ))}
      </div>
    </>
  );
}

/* ---------------- filmstrip and notes ---------------- */

function Filmstrip({ deck, cur, onPick, onDup, onDel, onMove, onHide, onAdd, cursorSlide }: { deck: DeckData; cur: number; onPick: (i: number) => void; onDup: (i: number) => void; onDel: (i: number) => void; onMove: (from: number, to: number) => void; onHide: (i: number) => void; onAdd: () => void; cursorSlide: number }) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const n = list.current?.children[cur] as HTMLElement | undefined;
    if (n) n.scrollIntoView({ block: "nearest" });
  }, [cur]);
  return (
    <div className="cw-filmstrip">
      <div ref={list} className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
        {deck.slides.map((s, i) => (
          <div
            key={s.id}
            draggable
            onDragStart={(e) => (e.dataTransfer.setData("text/plain", s.id), setDrag({ from: i, over: i }))}
            onDragOver={(e) => (e.preventDefault(), drag && drag.over !== i && setDrag({ ...drag, over: i }))}
            onDrop={(e) => (e.preventDefault(), drag && onMove(drag.from, i), setDrag(null))}
            onDragEnd={() => setDrag(null)}
            className={cx("group/thumb relative flex gap-1.5", drag && drag.over === i && drag.from !== i && "cw-thumb-drop")}
          >
            <span className="w-4 pt-1 text-right text-[11px] tabular-nums text-faint">{i + 1}</span>
            <button onClick={() => onPick(i)} className={cx("cw-thumb", i === cur && "cw-thumb-on", s.hidden && "opacity-40", cursorSlide === i && "cw-thumb-spark")} aria-label={`Slide ${i + 1}`} aria-current={i === cur}>
              <SlideView deck={deck} slide={s} width={168} />
              {s.transition && s.transition !== "none" && <span className="cw-thumb-tag">{s.transition === "morph" ? "Morph" : s.transition}</span>}
            </button>
            <div className="absolute right-1 top-1 hidden flex-col gap-0.5 group-hover/thumb:flex">
              <button className="cw-mini" title="Duplicate (Ctrl+D)" onClick={() => onDup(i)}>
                ⧉
              </button>
              <button className="cw-mini" title={s.hidden ? "Show in slideshow" : "Hide in slideshow"} onClick={() => onHide(i)}>
                {s.hidden ? "◌" : "◉"}
              </button>
              <button className="cw-mini hover:!text-bad" title="Delete slide" onClick={() => onDel(i)}>
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
      <button onClick={onAdd} className="cw-btn m-2.5">
        + New slide
      </button>
    </div>
  );
}

function Notes({ slide, onChange }: { slide: Slide; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="cw-notes">
      <button className="flex h-7 w-full items-center px-3 text-left text-[11.5px] text-faint hover:text-muted" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Speaker notes
      </button>
      {open && <textarea key={slide.id} defaultValue={slide.notes ?? ""} onChange={(e) => onChange(e.target.value)} placeholder="What to say on this slide. Only you see these in presenter view." className="cw-notes-input" aria-label="Speaker notes" />}
    </div>
  );
}

/* ---------------- inspectors ---------------- */

function Num({ label, value, onChange, step = 1, min, max, suffix }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
  return (
    <label className="cw-field">
      <span>{label}</span>
      <span className="flex items-center">
        <input type="number" value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0} step={step} min={min} max={max} onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value))} className="cw-input w-full" />
        {suffix && <span className="pl-1 text-[11px] text-faint">{suffix}</span>}
      </span>
    </label>
  );
}

function Color({ label, value, onChange }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void }) {
  return (
    <label className="cw-field">
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        <input type="color" value={toHex(value)} onChange={(e) => onChange(e.target.value)} className="cw-color" />
        <input value={value ?? ""} placeholder="theme" onChange={(e) => onChange(e.target.value || undefined)} className="cw-input min-w-0 flex-1 font-mono text-[11px]" />
      </span>
    </label>
  );
}
const toHex = (v?: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : v && /^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join("")}` : "#888888");

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cw-insp-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function ElementInspector({ els, p, edit, onImage, onDelete }: { els: SlideElement[]; p: Palette; edit: (fn: (e: SlideElement) => SlideElement, label?: string) => void; onImage: () => void; onDelete: () => void }) {
  const e = els[0];
  const many = els.length > 1;
  const set = (patch: Partial<SlideElement>, label?: string) => edit((x) => ({ ...x, ...patch }), label);
  const texty = els.every((x) => x.kind === "text" || x.kind === "shape");
  // useShallow: a fresh array on every read would re-render forever (zustand 5)
  const sheets = useCowork(useShallow((s) => Object.values(s.files).filter((f) => f.kind === "sheet" && !f.trashed)));
  return (
    <div className="space-y-0">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span className="text-[13px] font-medium capitalize">{many ? `${els.length} elements` : e.kind === "shape" ? (e.shape ?? "shape") : e.kind}</span>
        <button className="cw-btn ml-auto !h-6 text-[11.5px] hover:!text-bad" onClick={onDelete}>
          Delete
        </button>
      </div>
      {!many && (
        <Section title="Position">
          <div className="grid grid-cols-2 gap-1.5">
            <Num label="X" value={e.x} onChange={(x) => set({ x })} />
            <Num label="Y" value={e.y} onChange={(y) => set({ y })} />
            <Num label="Width" value={e.w} min={4} onChange={(w) => set({ w: Math.max(4, w) })} />
            <Num label="Height" value={e.h} min={4} onChange={(h) => set({ h: Math.max(4, h) })} />
            <Num label="Rotation" value={e.rot ?? 0} suffix="°" onChange={(rot) => set({ rot: ((rot % 360) + 360) % 360 || undefined })} />
            <Num label="Corners" value={e.radius ?? 0} min={0} onChange={(radius) => set({ radius: radius || undefined })} />
          </div>
        </Section>
      )}
      <Section title="Look">
        <label className="cw-field">
          <span>Opacity</span>
          <input type="range" min={0.05} max={1} step={0.05} value={e.opacity ?? 1} onChange={(ev) => set({ opacity: Number(ev.target.value) === 1 ? undefined : Number(ev.target.value) })} />
        </label>
        {(e.kind === "shape" || e.kind === "code") && <Color label="Fill" value={e.fill} onChange={(fill) => set({ fill })} />}
        <div className="grid grid-cols-2 gap-1.5">
          <Num label="Border" value={e.border?.w ?? 0} min={0} onChange={(w) => set({ border: w ? { w, color: e.border?.color ?? p.fg } : undefined })} />
          <label className="cw-field">
            <span>Shadow</span>
            <input type="checkbox" checked={!!e.shadow} onChange={(ev) => set({ shadow: ev.target.checked || undefined })} />
          </label>
        </div>
        {e.border && <Color label="Border colour" value={e.border.color} onChange={(c) => set({ border: { w: e.border!.w, color: c ?? p.fg } })} />}
      </Section>
      {texty && (
        <Section title="Text">
          <div className="grid grid-cols-2 gap-1.5">
            <Num label="Size" value={e.size ?? 24} min={6} onChange={(size) => set({ size })} />
            <label className="cw-field">
              <span>Weight</span>
              <GlassDropdown value={e.weight ?? 400} onChange={(ev) => set({ weight: Number(ev.target.value) })} className="cw-select">
                {[300, 400, 500, 600, 700, 800].map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </GlassDropdown>
            </label>
          </div>
          <label className="cw-field">
            <span>Font</span>
            <GlassDropdown value={e.font ?? "body"} onChange={(ev) => set({ font: ev.target.value as SlideElement["font"] })} className="cw-select">
              <option value="head">Heading font</option>
              <option value="body">Body font</option>
              <option value="mono">Monospace</option>
            </GlassDropdown>
          </label>
          <Color label="Colour" value={e.color} onChange={(color) => set({ color })} />
          <div className="flex gap-1">
            {(["left", "center", "right"] as const).map((a) => (
              <button key={a} className={cx("cw-tool h-7 flex-1 text-[11.5px] capitalize", (e.align ?? "left") === a && "cw-tool-on")} onClick={() => set({ align: a })}>
                {a}
              </button>
            ))}
          </div>
          <div className="flex gap-1">
            {(["top", "middle", "bottom"] as const).map((a) => (
              <button key={a} className={cx("cw-tool h-7 flex-1 text-[11.5px] capitalize", (e.valign ?? "top") === a && "cw-tool-on")} onClick={() => set({ valign: a })}>
                {a}
              </button>
            ))}
          </div>
        </Section>
      )}
      {!many && e.kind === "icon" && (
        <Section title="Icon">
          <Color label="Colour" value={e.color} onChange={(color) => set({ color })} />
          <div className="grid grid-cols-7 gap-0.5">
            {Object.keys(ICONS).map((k) => (
              <button key={k} className={cx("cw-tool size-7", e.icon === k && "cw-tool-on")} title={k} onClick={() => set({ icon: k }, `Changed the icon to ${k}`)}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={ICONS[k]} />
                </svg>
              </button>
            ))}
          </div>
        </Section>
      )}
      {!many && e.kind === "image" && (
        <Section title="Image">
          <button className="cw-btn w-full" onClick={onImage}>
            Replace image…
          </button>
          <div className="flex gap-1">
            {(["cover", "contain"] as const).map((f) => (
              <button key={f} className={cx("cw-tool h-7 flex-1 text-[11.5px]", (e.fit ?? "cover") === f && "cw-tool-on")} onClick={() => set({ fit: f })}>
                {f === "cover" ? "Fill frame" : "Fit inside"}
              </button>
            ))}
          </div>
        </Section>
      )}
      {!many && e.kind === "chart" && e.chart && <ChartEditor el={e} set={set} />}
      {!many && e.kind === "code" && (
        <Section title="Code">
          <textarea defaultValue={e.code ?? ""} key={e.id} onChange={(ev) => set({ code: ev.target.value })} className="cw-textarea h-40 font-mono text-[11.5px]" spellCheck={false} />
          <Num label="Text size" value={e.size ?? 18} min={8} onChange={(size) => set({ size })} />
        </Section>
      )}
      {!many && e.kind === "embed" && (
        <Section title="Live from Sheets">
          <GlassDropdown value={e.embed?.file ?? ""} onChange={(ev) => set({ embed: { file: ev.target.value, range: "A1:D8" } })} className="cw-select w-full">
            {sheets.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </GlassDropdown>
          {(() => {
            const f = sheets.find((x) => x.id === e.embed?.file);
            const charts = f && f.kind === "sheet" ? f.data.sheets.flatMap((s) => s.charts ?? []) : [];
            return (
              <GlassDropdown value={e.embed?.chart ? `c:${e.embed.chart}` : "range"} onChange={(ev) => set({ embed: { file: e.embed!.file, ...(ev.target.value === "range" ? { range: e.embed?.range ?? "A1:D8" } : { chart: ev.target.value.slice(2) }) } })} className="cw-select w-full">
                <option value="range">A table of cells</option>
                {charts.map((c) => (
                  <option key={c.id} value={`c:${c.id}`}>
                    Chart: {c.title || `${c.type} of ${c.range}`}
                  </option>
                ))}
              </GlassDropdown>
            );
          })()}
          {!e.embed?.chart && <input defaultValue={e.embed?.range ?? "A1:D8"} onBlur={(ev) => e.embed && set({ embed: { ...e.embed, range: ev.target.value.toUpperCase() } })} className="cw-input w-full" aria-label="Range" />}
        </Section>
      )}
      <Section title="Animation">
        <label className="cw-field">
          <span>Entrance</span>
          <GlassDropdown value={e.anim?.in ?? "none"} onChange={(ev) => edit((x) => ({ ...x, anim: { ...x.anim, in: ev.target.value as NonNullable<SlideElement["anim"]>["in"], order: x.anim?.order ?? 1 } }), "Changed an entrance animation")} className="cw-select">
            <option value="none">None</option>
            <option value="fade">Fade in</option>
            <option value="fly">Fly in</option>
            <option value="scale">Scale up</option>
            <option value="stagger">Stagger (lines one by one)</option>
          </GlassDropdown>
        </label>
        <label className="cw-field">
          <span>Emphasis</span>
          <GlassDropdown value={e.anim?.emphasis ?? "none"} onChange={(ev) => edit((x) => ({ ...x, anim: { ...x.anim, emphasis: ev.target.value as NonNullable<SlideElement["anim"]>["emphasis"] } }), "Changed an emphasis animation")} className="cw-select">
            <option value="none">None</option>
            <option value="pulse">Pulse</option>
            <option value="wiggle">Wiggle</option>
            <option value="glow">Glow</option>
          </GlassDropdown>
        </label>
        {e.anim?.in && e.anim.in !== "none" && (
          <div className="grid grid-cols-3 gap-1.5">
            <Num label="Click" value={e.anim.order ?? 1} min={0} onChange={(order) => edit((x) => ({ ...x, anim: { ...x.anim, order } }))} />
            <Num label="Delay" value={e.anim.delay ?? 0} step={100} min={0} suffix="ms" onChange={(delay) => edit((x) => ({ ...x, anim: { ...x.anim, delay } }))} />
            <Num label="Length" value={e.anim.duration ?? 600} step={100} min={100} suffix="ms" onChange={(duration) => edit((x) => ({ ...x, anim: { ...x.anim, duration } }))} />
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-faint">Elements with the same click number come in together during the slideshow.</p>
      </Section>
    </div>
  );
}

function ChartEditor({ el, set }: { el: SlideElement; set: (p: Partial<SlideElement>, label?: string) => void }) {
  const c = el.chart!;
  const text = [["", ...c.series.map((s) => s.name)].join(", "), ...c.labels.map((l, i) => [l, ...c.series.map((s) => s.values[i] ?? 0)].join(", "))].join("\n");
  return (
    <Section title="Chart">
      <GlassDropdown value={c.type} onChange={(e) => set({ chart: { ...c, type: e.target.value as ChartType } }, "Changed the chart type")} className="cw-select w-full">
        {(["bar", "line", "area", "pie", "doughnut", "scatter"] as ChartType[]).map((t) => (
          <option key={t} value={t}>
            {t[0].toUpperCase() + t.slice(1)}
          </option>
        ))}
      </GlassDropdown>
      <label className="flex items-center gap-2 text-[12px]">
        <input type="checkbox" checked={!!c.stacked} onChange={(e) => set({ chart: { ...c, stacked: e.target.checked || undefined } })} /> Stacked bars
      </label>
      <textarea
        key={el.id}
        defaultValue={text}
        onBlur={(e) => {
          const rows = e.target.value
            .split("\n")
            .map((r) => r.split(/[,\t]/).map((x) => x.trim()))
            .filter((r) => r.some(Boolean));
          if (rows.length < 2) return;
          const names = rows[0].slice(1);
          set({ chart: { ...c, labels: rows.slice(1).map((r) => r[0]), series: names.map((name, j) => ({ name: name || `Series ${j + 1}`, values: rows.slice(1).map((r) => Number(r[j + 1]) || 0) })) } }, "Edited chart data");
        }}
        className="cw-textarea h-32 font-mono text-[11.5px]"
        spellCheck={false}
      />
      <p className="text-[11px] text-faint">First row: series names. Then one row per label, comma-separated.</p>
    </Section>
  );
}

function SlideInspector({ deck, slide, p, edit, editSlide }: { deck: DeckData; slide: Slide; p: Palette; edit: (fn: (d: DeckData) => DeckData, o?: Parameters<typeof change>[2]) => unknown; editSlide: (fn: (s: Slide) => Slide, o?: Parameters<typeof change>[2]) => void }) {
  return (
    <div>
      <div className="px-3 pb-2 pt-3 text-[13px] font-medium">Slide</div>
      <Section title="Smart layout">
        <div className="grid grid-cols-2 gap-1">
          {LAYOUTS.map((l) => (
            <button key={l.id} className={cx("cw-layout-btn", slide.layout === l.id && "cw-tool-on")} onClick={() => editSlide((s) => applyLayout(s, l.id, p), { label: `Applied the ${l.name} layout`, target: slide.id })}>
              <LayoutGlyph id={l.id} />
              <span className="truncate">{l.name}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Transition">
        <GlassDropdown value={slide.transition ?? "none"} onChange={(e) => editSlide((s) => ({ ...s, transition: e.target.value as Slide["transition"] }), { label: `Set the transition to ${e.target.value}` })} className="cw-select w-full">
          <option value="none">None</option>
          <option value="morph">Morph (magic move)</option>
          <option value="fade">Fade</option>
          <option value="slide">Slide</option>
          <option value="zoom">Zoom</option>
          <option value="flip">Flip</option>
        </GlassDropdown>
        <Num label="Speed" value={slide.speed ?? 600} step={100} min={150} max={3000} suffix="ms" onChange={(speed) => editSlide((s) => ({ ...s, speed }), { coalesce: "speed" })} />
        <button className="cw-btn w-full" onClick={() => edit((d) => ({ ...d, slides: d.slides.map((s) => ({ ...s, transition: slide.transition, speed: slide.speed })) }), { label: "Used the same transition on every slide" })}>
          Use on every slide
        </button>
        {slide.transition === "morph" && <p className="text-[11px] leading-relaxed text-faint">Morph moves elements that continue from the slide before. Duplicate a slide, then move or resize things on the copy.</p>}
      </Section>
      <Section title="Background">
        <Color label="This slide" value={slide.bg} onChange={(bg) => editSlide((s) => ({ ...s, bg }), { coalesce: "bg" })} />
        <label className="flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={!!slide.hidden} onChange={(e) => editSlide((s) => ({ ...s, hidden: e.target.checked || undefined }), { label: e.target.checked ? "Hid a slide" : "Showed a slide" })} /> Skip in the slideshow
        </label>
      </Section>
      <Section title="Theme">
        <div className="grid grid-cols-2 gap-1.5">
          {THEMES.map((t) => (
            <button key={t.id} onClick={() => edit((d) => ({ ...d, theme: t.id, palette: undefined }), { label: `Changed the theme to ${t.name}` })} className={cx("cw-theme", deck.theme === t.id && "cw-theme-on")} style={{ background: t.palette.bg, color: t.palette.fg, fontFamily: t.palette.head }}>
              <span className="text-[12px] font-semibold">{t.name}</span>
              <span className="flex gap-1">
                <i style={{ background: t.palette.accent }} />
                <i style={{ background: t.palette.accent2 }} />
                <i style={{ background: t.palette.muted }} />
              </span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Colours">
        {(["bg", "surface", "fg", "muted", "accent", "accent2"] as const).map((k) => (
          <Color key={k} label={{ bg: "Background", surface: "Surface", fg: "Text", muted: "Quiet text", accent: "Accent", accent2: "Second accent" }[k]} value={deck.palette?.[k] ?? p[k]} onChange={(v) => edit((d) => ({ ...d, palette: { ...d.palette, [k]: v } }), { coalesce: `pal:${k}` })} />
        ))}
        {deck.palette && (
          <button className="cw-btn w-full" onClick={() => edit((d) => ({ ...d, palette: undefined }), { label: "Reset the colours to the theme" })}>
            Reset to the theme
          </button>
        )}
      </Section>
    </div>
  );
}
