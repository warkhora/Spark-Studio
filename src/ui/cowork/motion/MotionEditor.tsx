/* Spark Motion: a stage, layers, an inspector and a keyframe timeline. Shapes, text, counters,
   charts and map pins move, turn, fade, change colour and morph over time. */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ANIMATABLE, baseOf, EASES, ease as easeAt, keyTimes, newLayer, removeKey, setKey, stateAt, toMorphSlides, valueAt } from "@/core/cowork/motion";
import { newId, type DeckData, type DocData, type Ease, type MotionData, type MotionLayer, type MotionProp } from "@/core/cowork/types";
import { canRedo, canUndo, change, createFile, openFile, redo, setFocus, undo, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconDownload, IconPlay, IconRedo, IconUndo } from "../../icons";
import { cx } from "../../primitives";
import { Menu } from "../Menu";
import { layerBox } from "./paint";
import { MotionPlayer, recordWebm, renderGif } from "./Player";

import { GlassDropdown } from "../../pickers";
const UI_KEY = "spark.v7.cowork.motionui";
const uiState = (() => {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? "{}") as { record?: boolean; panel?: boolean };
  } catch {
    return {};
  }
})();
const lastTime = new Map<string, number>();

const SHAPES: { shape: MotionLayer["shape"]; label: string }[] = [
  { shape: "rect", label: "Rectangle" },
  { shape: "ellipse", label: "Ellipse" },
  { shape: "triangle", label: "Triangle" },
  { shape: "star", label: "Star" },
  { shape: "arrow", label: "Arrow" },
  { shape: "line", label: "Line" },
  { shape: "path", label: "Blob (path)" },
  { shape: "badge", label: "Callout badge" },
  { shape: "counter", label: "Counter" },
  { shape: "bars", label: "Bar chart" },
  { shape: "marker", label: "Map pin" },
];

/** quick ways to bring a layer in from the playhead */
const PRESETS: { id: string; label: string; make: (l: MotionLayer, t: number, m: MotionData) => MotionLayer }[] = [
  { id: "fade", label: "Fade in", make: (l, t) => setKey(setKey(l, "opacity", t, 0, "out"), "opacity", t + 500, l.opacity ?? 1) },
  { id: "pop", label: "Pop in (spring)", make: (l, t) => setKey(setKey(setKey(l, "scale", t, 0.2, "spring"), "scale", t + 800, l.scale ?? 1), "opacity", t, 1) },
  { id: "slide", label: "Slide in from the left", make: (l, t, m) => setKey(setKey(l, "x", t, l.x - m.w * 0.6, "out"), "x", t + 700, l.x) },
  { id: "drop", label: "Drop in (bounce)", make: (l, t) => setKey(setKey(l, "y", t, l.y - 260, "bounce"), "y", t + 900, l.y) },
  { id: "draw", label: "Draw on / reveal", make: (l, t) => setKey(setKey(l, "draw", t, 0, "inOut"), "draw", t + 1000, 1) },
  { id: "spin", label: "Spin once", make: (l, t) => setKey(setKey(l, "rot", t, l.rot ?? 0, "inOut"), "rot", t + 1000, (l.rot ?? 0) + 360) },
  { id: "pulse", label: "Pulse", make: (l, t) => setKey(setKey(setKey(l, "scale", t, 1, "inOut"), "scale", t + 300, 1.15, "inOut"), "scale", t + 600, 1) },
  { id: "out", label: "Fade out", make: (l, t) => setKey(setKey(l, "opacity", t, l.opacity ?? 1, "in"), "opacity", t + 500, 0) },
];

export default function MotionEditor({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "motion") return null;
  return <MotionInner id={id} m={f.data} title={f.title} />;
}

function MotionInner({ id, m, title }: { id: string; m: MotionData; title: string }) {
  const toast = useStore((s) => s.toast);
  const [t, setTState] = useState(() => Math.min(lastTime.get(id) ?? 0, m.duration));
  const setT = useCallback((v: number) => (lastTime.set(id, v), setTState(v)), [id]);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [selKey, setSelKey] = useState<{ prop: MotionProp; t: number } | null>(null);
  const [record, setRecord] = useState(uiState.record ?? false);
  const [panel, setPanel] = useState(uiState.panel ?? window.innerWidth >= 1180);
  const [busy, setBusy] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 800, h: 450 });
  const cursor = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));

  useEffect(() => localStorage.setItem(UI_KEY, JSON.stringify({ record, panel })), [record, panel]);
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (cursor && m.layers.some((l) => l.id === cursor.target)) setSel(cursor.target ?? null);
  }, [cursor, m.layers]);
  useEffect(() => {
    const l = m.layers.find((x) => x.id === sel);
    setFocus({ file: id, target: `${(t / 1000).toFixed(2)} s${l ? `, layer ${l.id} “${l.name}”` : ""}` });
  }, [id, sel, t, m.layers]);
  useEffect(() => () => setFocus(null), []);

  const layer = m.layers.find((l) => l.id === sel);
  const edit = useCallback((fn: (d: MotionData) => MotionData, opts?: Parameters<typeof change>[2]) => change<MotionData>(id, fn, opts), [id]);
  const editLayer = useCallback((lid: string, fn: (l: MotionLayer) => MotionLayer, opts?: Parameters<typeof change>[2]) => edit((d) => ({ ...d, layers: d.layers.map((l) => (l.id === lid ? fn(l) : l)) }), opts), [edit]);

  /** a property changed at the playhead: a key when it's animated (or when recording), else the resting value */
  const setProp = useCallback(
    (lid: string, p: MotionProp, v: number | string, coalesce?: string) =>
      editLayer(
        lid,
        (l) => {
          if (record || l.tracks?.[p]?.length) return setKey(l, p, t, v);
          const key = p === "path" ? "d" : p === "draw" || p === "value" ? null : p;
          return key ? { ...l, [key]: v } : setKey(l, p, t, v);
        },
        { coalesce: coalesce ?? `${lid}-${p}` }
      ),
    [editLayer, record, t]
  );

  const add = (shape: MotionLayer["shape"], at: Partial<MotionLayer> = {}) => {
    const l = newLayer(shape, { x: m.w / 2, y: m.h / 2, ...at });
    if (shape === "counter" || shape === "bars") l.tracks = { draw: [{ t, v: 0, ease: "out" }, { t: t + 1500, v: 1 }] };
    edit((d) => ({ ...d, layers: [...d.layers, l], duration: Math.max(d.duration, t + 1600) }), { label: `Added a ${shape}`, target: l.id });
    setSel(l.id);
  };
  const remove = (lid: string) => {
    edit((d) => ({ ...d, layers: d.layers.filter((l) => l.id !== lid && l.parent !== lid).map((l) => l) }), { label: "Removed a layer" });
    setSel(null);
  };
  const move = (lid: string, dir: -1 | 1) =>
    edit((d) => {
      const i = d.layers.findIndex((l) => l.id === lid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= d.layers.length) return d;
      const layers = [...d.layers];
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return { ...d, layers };
    });
  const group = (lid: string) => {
    const l = m.layers.find((x) => x.id === lid);
    if (!l) return;
    const g = newLayer("group", { x: l.x, y: l.y, w: l.w, h: l.h, name: "Group" });
    edit((d) => {
      const i = d.layers.findIndex((x) => x.id === lid);
      const layers = d.layers.map((x) => (x.id === lid ? { ...x, parent: g.id } : x));
      layers.splice(i, 0, g);
      return { ...d, layers };
    }, { label: "Grouped a layer", target: g.id });
    setSel(g.id);
  };
  const ungroup = (gid: string) => edit((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== gid).map((x) => (x.parent === gid ? { ...x, parent: undefined } : x)) }), { label: "Ungrouped" });
  const duplicate = (lid: string) => {
    const l = m.layers.find((x) => x.id === lid);
    if (!l) return;
    const c = { ...structuredClone(l), id: newId(), name: `${l.name} copy`, x: l.x + 30, y: l.y + 30 };
    edit((d) => ({ ...d, layers: [...d.layers, c] }), { label: "Duplicated a layer", target: c.id });
    setSel(c.id);
  };

  /* ---------------- keys ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement)?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo(id);
        else undo(id);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo(id);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && sel) {
        e.preventDefault();
        duplicate(sel);
      } else if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if ((e.key === "Delete" || e.key === "Backspace") && sel) {
        e.preventDefault();
        if (selKey) {
          editLayer(sel, (l) => removeKey(l, selKey.prop, selKey.t), { label: "Removed a keyframe" });
          setSelKey(null);
        } else remove(sel);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 1000 / m.fps * 10 : 1000 / m.fps;
        setPlaying(false);
        setT(Math.max(0, Math.min(m.duration, t + (e.key === "ArrowLeft" ? -step : step))));
      } else if (e.key === "Home") setT(0);
      else if (e.key === "End") setT(m.duration);
      else if (e.key.toLowerCase() === "k" && sel && layer) {
        // a key on every property that's already animated (or position), at the playhead
        const st = stateAt(layer, t);
        const props = (Object.keys(layer.tracks ?? {}) as MotionProp[]).filter((p) => layer.tracks?.[p]?.length);
        editLayer(sel, (l) => (props.length ? props : (["x", "y"] as MotionProp[])).reduce((acc, p) => setKey(acc, p, t, (valueAt(acc.tracks?.[p], p, t) ?? (p in st ? (st as unknown as Record<string, number>)[p] : baseOf(acc, p))) as number | string), l), { label: "Added keyframes" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ---------------- the stage ---------------- */

  const scale = Math.max(0.05, Math.min((stage.w - 40) / m.w, (stage.h - 40) / m.h));
  const vw = m.w * scale;
  const vh = m.h * scale;
  const drag = useRef<{ lid: string; mode: "move" | "size"; x: number; y: number; bx: number; by: number; bw: number; bh: number } | null>(null);
  const toStage = (e: { clientX: number; clientY: number }) => {
    const r = stageRef.current!.querySelector<HTMLElement>(".cw-motion-view")!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const hit = (p: { x: number; y: number }) => {
    for (let i = m.layers.length - 1; i >= 0; i--) {
      const l = m.layers[i];
      if (l.hidden || l.locked || l.shape === "group") continue;
      const st = stateAt(l, t);
      if (st.opacity < 0.05) continue;
      // into the layer's own turned frame
      const a = (-(st.rot || 0) * Math.PI) / 180;
      const dx = p.x - st.x;
      const dy = p.y - st.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a);
      const ly = dx * Math.sin(a) + dy * Math.cos(a);
      const hw = (st.w * st.scale) / 2 + 6;
      const hh = (Math.max(st.h, 16) * st.scale) / 2 + 6;
      if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) return l.parent ? (m.layers.find((g) => g.id === l.parent && !g.locked)?.id ?? l.id) : l.id;
    }
    return null;
  };
  const onDown = (e: React.PointerEvent, mode: "move" | "size" = "move") => {
    if (e.button !== 0) return;
    const p = toStage(e);
    const lid = mode === "size" ? sel : hit(p);
    setSel(lid);
    setSelKey(null);
    if (!lid) return;
    const l = m.layers.find((x) => x.id === lid)!;
    const st = stateAt(l, t);
    setPlaying(false);
    drag.current = { lid, mode, x: p.x, y: p.y, bx: st.x, by: st.y, bw: st.w, bh: st.h };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopPropagation();
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toStage(e);
    const dx = p.x - d.x;
    const dy = p.y - d.y;
    if (d.mode === "move") {
      const nx = Math.round(d.bx + dx);
      const ny = Math.round(d.by + dy);
      editLayer(
        d.lid,
        (l) => {
          const k = record || l.tracks?.x?.length || l.tracks?.y?.length;
          if (k) return setKey(setKey(l, "x", t, nx), "y", t, ny);
          return { ...l, x: nx, y: ny };
        },
        { coalesce: `drag-${d.lid}` }
      );
    } else {
      const nw = Math.max(4, Math.round(d.bw + dx * 2));
      const nh = Math.max(4, Math.round(d.bh + dy * 2));
      editLayer(
        d.lid,
        (l) => {
          const k = record || l.tracks?.w?.length || l.tracks?.h?.length;
          if (k) return setKey(setKey(l, "w", t, nw), "h", t, nh);
          return { ...l, w: nw, h: nh };
        },
        { coalesce: `size-${d.lid}` }
      );
    }
  };
  const onUp = () => (drag.current = null);

  const box = layer && !layer.hidden ? layerBox(layer, t) : null;
  const throttle = useRef(0);
  const onTime = useCallback(
    (v: number) => {
      const now = performance.now();
      if (now - throttle.current < 40) return;
      throttle.current = now;
      setT(v);
    },
    [setT]
  );

  /* ---------------- export and the other apps ---------------- */

  const download = (b: Blob, ext: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = `${title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "animation"}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const exportAs = async (kind: "webm" | "gif") => {
    setPlaying(false);
    setBusy(kind === "webm" ? "Recording video… 0%" : "Making the GIF… 0%");
    try {
      const b = kind === "webm" ? await recordWebm(m, (p) => setBusy(`Recording video… ${Math.round(p * 100)}%`)) : await renderGif(m, (p) => setBusy(`Making the GIF… ${Math.round(p * 100)}%`));
      download(b, kind);
      toast(`Saved ${kind === "webm" ? "the video" : "the GIF"} (${(b.size / 1024 / 1024).toFixed(1)} MB).`, "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };
  const toSlides = () => {
    const slides = toMorphSlides(m);
    if (slides.length < 2) return toast("Add keyframes first: each key moment becomes a slide, joined by Morph.", "info");
    const deck: DeckData = { theme: "midnight", slides };
    const f = createFile("slides", { title: `${title} (Morph)`, data: deck });
    toast(`Made ${slides.length} slides joined by Morph transitions.`, "success");
    openFile(f.id);
  };
  const files = useCowork((s) => s.files);
  const recent = (kind: "doc" | "slides") =>
    Object.values(files)
      .filter((f) => f.kind === kind && !f.trashed)
      .sort((a, b) => (b.openedAt ?? b.updatedAt) - (a.openedAt ?? a.updatedAt))
      .slice(0, 6);
  const insertInto = (fid: string) => {
    const f = files[fid];
    if (!f) return;
    if (f.kind === "doc") {
      change<DocData>(fid, (d) => ({ ...d, blocks: [...d.blocks, { id: newId(), type: "embed", embed: { file: id } }, { id: newId(), type: "p", html: "" }] }), { label: `Added the ${title} animation` });
    } else if (f.kind === "slides") {
      const w = 1040;
      const h = Math.round((w * m.h) / m.w);
      change<DeckData>(fid, (d) => ({ ...d, slides: [...d.slides, { id: newId(), transition: "fade", elements: [{ id: newId(), kind: "embed", x: (1280 - w) / 2, y: Math.max(20, (720 - h) / 2), w, h: Math.min(680, h), embed: { file: id } }] }] }), { label: `Added the ${title} animation` });
    }
    toast(`Added a live Motion frame to ${f.title}. It plays in the slideshow and in the document.`, "success");
    openFile(fid);
  };

  /* ---------------- render ---------------- */

  const tops = m.layers.filter((l) => !l.parent || !m.layers.some((g) => g.id === l.parent));
  const kidsOf = (gid: string) => m.layers.filter((l) => l.parent === gid);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="cw-toolbar" role="toolbar" aria-label="Animation">
        <button className="cw-tool" onClick={() => undo(id)} disabled={!canUndo(id)} title="Undo (Ctrl+Z)" aria-label="Undo">
          <IconUndo size={15} />
        </button>
        <button className="cw-tool" onClick={() => redo(id)} disabled={!canRedo(id)} title="Redo (Ctrl+Y)" aria-label="Redo">
          <IconRedo size={15} />
        </button>
        <span className="cw-sep" />
        <Menu label="Shape">
          {(close) =>
            SHAPES.map((s) => (
              <button key={s.shape} className="cw-menu-item" onClick={() => (close(), add(s.shape))}>
                {s.label}
              </button>
            ))
          }
        </Menu>
        <button className="cw-tool px-2 text-[12.5px]" onClick={() => add("text")} title="Text">
          Text
        </button>
        <Menu label="Animate">
          {(close) => (
            <>
              <div className="px-2.5 pb-1 pt-1 text-[11px] text-faint">{layer ? `${layer.name}, from ${(t / 1000).toFixed(1)} s` : "Select a layer first"}</div>
              {PRESETS.map((p) => (
                <button key={p.id} className="cw-menu-item" disabled={!layer} onClick={() => (close(), layer && editLayer(layer.id, (l) => p.make(l, t, m), { label: `${p.label}: ${layer.name}`, target: layer.id }))}>
                  {p.label}
                </button>
              ))}
            </>
          )}
        </Menu>
        <span className="cw-sep" />
        <button className={cx("cw-tool px-2 text-[12.5px]", playing && "cw-tool-on")} onClick={() => (t >= m.duration - 20 && !playing && setT(0), setPlaying((p) => !p))} title="Play or pause (Space)">
          {playing ? "❚❚ Pause" : <><IconPlay size={13} /> Play</>}
        </button>
        <span className="min-w-[86px] px-1 text-center font-mono text-[12px] tabular-nums text-muted">
          {(t / 1000).toFixed(2)} / {(m.duration / 1000).toFixed(1)} s
        </span>
        <button className={cx("cw-tool px-2 text-[12.5px]", record && "cw-tool-on text-bad")} onClick={() => setRecord((r) => !r)} title="When on, every change sets a keyframe at the playhead" aria-pressed={record}>
          ● Keys
        </button>
        <span className="cw-sep" />
        <label className="flex items-center gap-1 text-[12px] text-faint">
          Length
          <input type="number" min={0.5} max={120} step={0.5} className="cw-input w-16" value={m.duration / 1000} onChange={(e) => edit((d) => ({ ...d, duration: Math.max(500, Math.min(120000, Math.round(Number(e.target.value) * 1000) || d.duration)) }), { coalesce: "duration" })} aria-label="Length in seconds" />
        </label>
        <GlassDropdown className="cw-select" value={m.fps} onChange={(e) => edit((d) => ({ ...d, fps: Number(e.target.value) }))} aria-label="Frames per second">
          {[12, 24, 25, 30, 50, 60].map((x) => (
            <option key={x} value={x}>
              {x} fps
            </option>
          ))}
        </GlassDropdown>
        <button className={cx("cw-tool px-2 text-[12.5px]", m.loop && "cw-tool-on")} onClick={() => edit((d) => ({ ...d, loop: !d.loop }))} aria-pressed={!!m.loop} title="Play again from the start">
          Loop
        </button>
        <input type="color" className="cw-color" value={/^#[0-9a-f]{6}$/i.test(m.bg) ? m.bg : "#000000"} onChange={(e) => edit((d) => ({ ...d, bg: e.target.value }), { coalesce: "bg" })} title="Background" aria-label="Background colour" />
        <div className="ml-auto flex items-center gap-1">
          {busy && <span className="text-[12px] text-faint">{busy}</span>}
          <Menu label="Use in…" align="right">
            {(close) => (
              <>
                <button className="cw-menu-item" onClick={() => (close(), toSlides())}>
                  New Slides deck with Morph transitions
                </button>
                <div className="px-2.5 pb-1 pt-2 text-[11px] text-faint">Add as a live Motion frame to</div>
                {[...recent("slides"), ...recent("doc")].map((f) => (
                  <button key={f.id} className="cw-menu-item" onClick={() => (close(), insertInto(f.id))}>
                    {f.kind === "slides" ? "Slides" : "Doc"}: {f.title}
                  </button>
                ))}
                {!recent("slides").length && !recent("doc").length && <div className="px-2.5 py-1 text-[12px] text-dim">No documents or presentations yet.</div>}
              </>
            )}
          </Menu>
          <Menu label={<><IconDownload size={13} /> Export</>} align="right">
            {(close) => (
              <>
                <button className="cw-menu-item" disabled={!!busy} onClick={() => (close(), void exportAs("webm"))}>
                  Video (.webm)
                </button>
                <button className="cw-menu-item" disabled={!!busy} onClick={() => (close(), void exportAs("gif"))}>
                  Animated GIF (.gif)
                </button>
              </>
            )}
          </Menu>
          <button className={cx("cw-tool px-2 text-[12.5px]", panel && "cw-tool-on")} onClick={() => setPanel((p) => !p)} title="Layers and properties">
            Panels
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {panel && (
          <aside className="cw-motion-layers" aria-label="Layers">
            <div className="cw-panel-title">Layers</div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
              {[...tops].reverse().map((l) => (
                <LayerRow key={l.id} l={l} depth={0} sel={sel} onSel={(x) => (setSel(x), setSelKey(null))} kids={kidsOf} onToggle={(lid, k) => editLayer(lid, (x) => ({ ...x, [k]: !x[k] }))} spark={cursor?.target} />
              ))}
              {!m.layers.length && <p className="px-2 py-3 text-[12px] text-dim">Add a shape or text from the toolbar, then set keyframes on the timeline.</p>}
            </div>
          </aside>
        )}
        <div ref={stageRef} className="cw-motion-stage" onPointerDown={() => (setSel(null), setSelKey(null))}>
          <div className="cw-motion-view relative" style={{ width: vw, height: vh }} onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={() => layer && (layer.shape === "text" || layer.shape === "badge") && document.getElementById("cw-motion-text")?.focus()}>
            <MotionPlayer data={m} width={vw} height={vh} playing={playing} time={t} onTime={onTime} />
            {box && !playing && (
              <div className={cx("cw-motion-sel", cursor?.target === layer?.id && "cw-motion-spark")} style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale, transform: box.rot ? `rotate(${box.rot}deg)` : undefined }}>
                {cursor?.target === layer?.id && <span className="cw-spark-cursor">{cursor?.label}</span>}
                <span className="cw-motion-handle" onPointerDown={(e) => onDown(e, "size")} onPointerMove={onMove} onPointerUp={onUp} title="Resize" />
              </div>
            )}
          </div>
        </div>
        {panel && layer && <Inspector l={layer} t={t} m={m} setProp={setProp} editLayer={editLayer} selKey={selKey} setSelKey={setSelKey} remove={remove} move={move} group={group} ungroup={ungroup} duplicate={duplicate} />}
      </div>

      <Timeline m={m} t={t} setT={(v) => (setPlaying(false), setT(v))} sel={sel} setSel={setSel} selKey={selKey} setSelKey={setSelKey} editLayer={editLayer} />
    </div>
  );
}

function LayerRow({ l, depth, sel, onSel, kids, onToggle, spark }: { l: MotionLayer; depth: number; sel: string | null; onSel: (id: string) => void; kids: (id: string) => MotionLayer[]; onToggle: (id: string, k: "hidden" | "locked") => void; spark?: string }) {
  const children = l.shape === "group" ? kids(l.id) : [];
  return (
    <>
      <div className={cx("cw-motion-layer group", sel === l.id && "cw-motion-layer-on", spark === l.id && "cw-thumb-spark")} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => onSel(l.id)}>
        <span className="cw-motion-glyph" aria-hidden="true">
          {l.shape === "group" ? "▣" : l.shape === "text" ? "T" : l.shape === "counter" ? "#" : l.shape === "bars" ? "▥" : l.shape === "marker" ? "⌖" : l.shape === "arrow" ? "→" : l.shape === "line" ? "—" : "◆"}
        </span>
        <span className={cx("flex-1 truncate", l.hidden && "opacity-50")}>{l.name}</span>
        {Object.values(l.tracks ?? {}).some((k) => k?.length) && <span className="text-[10px] text-faint" title="Animated">◆</span>}
        <button className={cx("cw-motion-eye", l.hidden && "opacity-100")} onClick={(e) => (e.stopPropagation(), onToggle(l.id, "hidden"))} title={l.hidden ? "Show" : "Hide"} aria-label={l.hidden ? `Show ${l.name}` : `Hide ${l.name}`}>
          {l.hidden ? "◌" : "●"}
        </button>
        <button className={cx("cw-motion-eye", l.locked && "opacity-100")} onClick={(e) => (e.stopPropagation(), onToggle(l.id, "locked"))} title={l.locked ? "Unlock" : "Lock"} aria-label={l.locked ? `Unlock ${l.name}` : `Lock ${l.name}`}>
          {l.locked ? "🔒" : "🔓"}
        </button>
      </div>
      {[...children].reverse().map((c) => (
        <LayerRow key={c.id} l={c} depth={depth + 1} sel={sel} onSel={onSel} kids={kids} onToggle={onToggle} spark={spark} />
      ))}
    </>
  );
}

/* ---------------- the inspector ---------------- */

function Inspector({
  l,
  t,
  m,
  setProp,
  editLayer,
  selKey,
  setSelKey,
  remove,
  move,
  group,
  ungroup,
  duplicate,
}: {
  l: MotionLayer;
  t: number;
  m: MotionData;
  setProp: (lid: string, p: MotionProp, v: number | string, coalesce?: string) => void;
  editLayer: (lid: string, fn: (l: MotionLayer) => MotionLayer, opts?: Parameters<typeof change>[2]) => void;
  selKey: { prop: MotionProp; t: number } | null;
  setSelKey: (k: { prop: MotionProp; t: number } | null) => void;
  remove: (id: string) => void;
  move: (id: string, dir: -1 | 1) => void;
  group: (id: string) => void;
  ungroup: (id: string) => void;
  duplicate: (id: string) => void;
}) {
  const st = stateAt(l, t);
  const set = (patch: Partial<MotionLayer>, coalesce?: string) => editLayer(l.id, (x) => ({ ...x, ...patch }), { coalesce: coalesce ?? `${l.id}-${Object.keys(patch).join()}` });
  const keyAt = (p: MotionProp) => l.tracks?.[p]?.find((k) => Math.abs(k.t - t) <= 1);
  const KeyBtn = ({ p }: { p: MotionProp }) => {
    const has = !!l.tracks?.[p]?.length;
    const here = keyAt(p);
    return (
      <button
        className={cx("cw-motion-key", has && "cw-motion-key-has", here && "cw-motion-key-here")}
        title={here ? "Remove the keyframe here" : "Add a keyframe here"}
        aria-label={`${here ? "Remove" : "Add"} ${p} keyframe`}
        onClick={() =>
          here
            ? editLayer(l.id, (x) => removeKey(x, p, t), { label: `Removed a ${p} keyframe` })
            : editLayer(l.id, (x) => setKey(x, p, t, (valueAt(x.tracks?.[p], p, t) ?? (p in st ? (st as unknown as Record<string, number | string>)[p] : baseOf(x, p))) as number | string), { label: `Added a ${p} keyframe` })
        }
      >
        ◆
      </button>
    );
  };
  const Num = ({ p, label, step = 1, min, max }: { p: MotionProp; label: string; step?: number; min?: number; max?: number }) => {
    const v = Number((st as unknown as Record<string, number>)[p] ?? baseOf(l, p));
    return (
      <label className="cw-field">
        <span className="flex items-center justify-between">
          {label} <KeyBtn p={p} />
        </span>
        <input type="number" className="cw-input" step={step} min={min} max={max} value={Math.round(v * 100) / 100} onChange={(e) => e.target.value !== "" && setProp(l.id, p, Number(e.target.value))} />
      </label>
    );
  };
  const Color = ({ p, label }: { p: "fill" | "stroke"; label: string }) => {
    const v = (st[p] as string | undefined) ?? "";
    return (
      <label className="cw-field">
        <span className="flex items-center justify-between">
          {label} <KeyBtn p={p} />
        </span>
        <span className="flex items-center gap-1.5">
          <input type="color" className="cw-color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#ffffff"} onChange={(e) => setProp(l.id, p, e.target.value)} />
          {v && (
            <button className="text-[11px] text-faint hover:text-fg" onClick={() => set({ [p]: undefined, tracks: { ...l.tracks, [p]: undefined } } as Partial<MotionLayer>)}>
              None
            </button>
          )}
        </span>
      </label>
    );
  };
  const k = selKey && l.tracks?.[selKey.prop]?.find((x) => x.t === selKey.t);
  const isText = l.shape === "text" || l.shape === "badge" || l.shape === "counter";

  return (
    <aside className="cw-inspector" aria-label="Layer properties">
      <div className="cw-insp-section" style={{ borderTop: 0 }}>
        <input className="cw-input" value={l.name} onChange={(e) => set({ name: e.target.value })} aria-label="Layer name" />
        <div className="flex flex-wrap gap-1">
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => move(l.id, 1)} title="Bring forward">
            Forward
          </button>
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => move(l.id, -1)} title="Send backward">
            Back
          </button>
          <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => duplicate(l.id)}>
            Duplicate
          </button>
          {l.shape === "group" ? (
            <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => ungroup(l.id)}>
              Ungroup
            </button>
          ) : (
            !l.parent && (
              <button className="cw-btn h-7 px-2 text-[11.5px]" onClick={() => group(l.id)}>
                Group
              </button>
            )
          )}
          <button className="cw-btn h-7 px-2 text-[11.5px] hover:text-bad" onClick={() => remove(l.id)}>
            Delete
          </button>
        </div>
      </div>

      {k && selKey && (
        <div className="cw-insp-section">
          <h3>Keyframe · {ANIMATABLE.find((a) => a.prop === selKey.prop)?.label} at {(selKey.t / 1000).toFixed(2)} s</h3>
          <label className="cw-field">
            Easing to the next key
            <GlassDropdown className="cw-select" value={k.ease ?? "inOut"} onChange={(e) => editLayer(l.id, (x) => ({ ...x, tracks: { ...x.tracks, [selKey.prop]: x.tracks?.[selKey.prop]?.map((q) => (q.t === selKey.t ? { ...q, ease: e.target.value as Ease } : q)) } }), { label: "Changed the easing" })}>
              {EASES.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </GlassDropdown>
          </label>
          <EaseCurve ease={k.ease ?? "inOut"} />
          <button className="cw-btn h-7 text-[11.5px] hover:text-bad" onClick={() => (editLayer(l.id, (x) => removeKey(x, selKey.prop, selKey.t), { label: "Removed a keyframe" }), setSelKey(null))}>
            Remove keyframe
          </button>
        </div>
      )}

      {isText && (
        <div className="cw-insp-section">
          <h3>{l.shape === "counter" ? "Counter" : "Text"}</h3>
          {l.shape !== "counter" ? (
            <textarea id="cw-motion-text" className="cw-textarea min-h-[64px]" value={l.text ?? ""} onChange={(e) => set({ text: e.target.value }, `${l.id}-text`)} aria-label="Text" />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="cw-field">
                From
                <input type="number" className="cw-input" value={l.from ?? 0} onChange={(e) => set({ from: Number(e.target.value) })} />
              </label>
              <label className="cw-field">
                To
                <input type="number" className="cw-input" value={l.to ?? 100} onChange={(e) => set({ to: Number(e.target.value) })} />
              </label>
              <label className="cw-field">
                Before
                <input className="cw-input" value={l.prefix ?? ""} onChange={(e) => set({ prefix: e.target.value })} placeholder="$" />
              </label>
              <label className="cw-field">
                After
                <input className="cw-input" value={l.suffix ?? ""} onChange={(e) => set({ suffix: e.target.value })} placeholder="%" />
              </label>
              <label className="cw-field">
                Decimals
                <input type="number" min={0} max={4} className="cw-input" value={l.decimals ?? 0} onChange={(e) => set({ decimals: Number(e.target.value) })} />
              </label>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="cw-field">
              Size
              <input type="number" className="cw-input" value={l.size ?? 48} onChange={(e) => set({ size: Number(e.target.value) })} />
            </label>
            <label className="cw-field">
              Weight
              <GlassDropdown className="cw-select" value={l.weight ?? 700} onChange={(e) => set({ weight: Number(e.target.value) })}>
                {[300, 400, 500, 600, 700, 800].map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </GlassDropdown>
            </label>
            <label className="cw-field">
              Font
              <GlassDropdown className="cw-select" value={l.font ?? "head"} onChange={(e) => set({ font: e.target.value as MotionLayer["font"] })}>
                <option value="head">Heading</option>
                <option value="body">Body</option>
                <option value="mono">Mono</option>
              </GlassDropdown>
            </label>
            <label className="cw-field">
              Colour
              <input type="color" className="cw-color" value={/^#[0-9a-f]{6}$/i.test(l.color ?? "") ? l.color : "#ffffff"} onChange={(e) => set({ color: e.target.value }, `${l.id}-color`)} />
            </label>
            {l.shape === "text" && (
              <label className="cw-field col-span-2">
                Kinetic reveal (with Draw keys)
                <GlassDropdown className="cw-select" value={l.reveal ?? "none"} onChange={(e) => set({ reveal: e.target.value as MotionLayer["reveal"] })}>
                  <option value="none">All at once</option>
                  <option value="letters">Letter by letter (typing)</option>
                  <option value="words">Word by word</option>
                  <option value="lines">Line by line</option>
                </GlassDropdown>
              </label>
            )}
          </div>
        </div>
      )}

      {l.shape === "bars" && (
        <div className="cw-insp-section">
          <h3>Chart</h3>
          <label className="cw-field">
            Values
            <input className="cw-input" defaultValue={(l.values ?? []).join(", ")} onBlur={(e) => set({ values: e.target.value.split(/[,;\s]+/).filter(Boolean).map(Number).filter(Number.isFinite) })} />
          </label>
          <label className="cw-field">
            Labels
            <input className="cw-input" defaultValue={(l.labels ?? []).join(", ")} onBlur={(e) => set({ labels: e.target.value.split(",").map((x) => x.trim()) })} />
          </label>
        </div>
      )}

      {l.shape === "path" && (
        <div className="cw-insp-section">
          <h3 className="flex items-center justify-between">
            Path (SVG) <KeyBtn p="path" />
          </h3>
          <textarea className="cw-textarea min-h-[70px] font-mono text-[11px]" value={st.d ?? ""} onChange={(e) => setProp(l.id, "path", e.target.value)} aria-label="Path data" />
          <p className="text-[11px] text-faint">Two keys with paths that have the same commands morph smoothly.</p>
        </div>
      )}

      <div className="cw-insp-section">
        <h3>Position and size</h3>
        <div className="grid grid-cols-2 gap-2">
          <Num p="x" label="X" />
          <Num p="y" label="Y" />
          <Num p="w" label="Width" />
          <Num p="h" label="Height" />
          <Num p="rot" label="Rotation°" />
          <Num p="scale" label="Scale" step={0.05} />
          <Num p="opacity" label="Opacity" step={0.05} min={0} max={1} />
          <Num p="draw" label="Draw / reveal" step={0.05} min={0} max={1} />
        </div>
      </div>

      {l.shape !== "group" && l.shape !== "text" && l.shape !== "counter" && (
        <div className="cw-insp-section">
          <h3>Style</h3>
          <div className="grid grid-cols-2 gap-2">
            <Color p="fill" label="Fill" />
            <label className="cw-field">
              Gradient to
              <span className="flex items-center gap-1.5">
                <input type="color" className="cw-color" value={/^#[0-9a-f]{6}$/i.test(l.fill2 ?? "") ? l.fill2 : "#ffffff"} onChange={(e) => set({ fill2: e.target.value }, `${l.id}-fill2`)} />
                {l.fill2 && (
                  <button className="text-[11px] text-faint hover:text-fg" onClick={() => set({ fill2: undefined })}>
                    None
                  </button>
                )}
              </span>
            </label>
            <Color p="stroke" label="Stroke" />
            <label className="cw-field">
              Stroke width
              <input type="number" min={0} className="cw-input" value={l.strokeW ?? 0} onChange={(e) => set({ strokeW: Number(e.target.value) })} />
            </label>
            {(l.shape === "rect" || l.shape === "badge") && (
              <label className="cw-field">
                Corners
                <input type="number" min={0} className="cw-input" value={l.radius ?? 0} onChange={(e) => set({ radius: Number(e.target.value) })} />
              </label>
            )}
          </div>
        </div>
      )}
      <div className="cw-insp-section">
        <h3>Effects</h3>
        <div className="grid grid-cols-2 gap-2">
          <label className="cw-field">
            Soft shadow
            <input type="range" min={0} max={60} value={l.shadow ?? 0} onChange={(e) => set({ shadow: Number(e.target.value) || undefined, glow: undefined }, `${l.id}-shadow`)} />
          </label>
          <label className="cw-field">
            Glow
            <input type="range" min={0} max={80} value={l.glow ?? 0} onChange={(e) => set({ glow: Number(e.target.value) || undefined, shadow: undefined }, `${l.id}-glow`)} />
          </label>
        </div>
      </div>
      <p className="px-3 pt-2 text-[11px] leading-relaxed text-faint">
        ◆ adds a keyframe at the playhead. Once a property has keys, changing it sets a key. Press K to key what's animated, Space to play. Stage {m.w}×{m.h}.
      </p>
    </aside>
  );
}

function EaseCurve({ ease }: { ease: Ease }) {
  const pts = useMemo(() => {
    const out: string[] = [];
    for (let i = 0; i <= 40; i++) {
      const p = i / 40;
      // the same curves the player uses
      const v = easeAt(ease, p);
      out.push(`${8 + p * 204},${66 - v * 50}`);
    }
    return out.join(" ");
  }, [ease]);
  return (
    <svg viewBox="0 0 220 76" className="h-[64px] w-full rounded-md border border-line bg-bg" aria-hidden="true">
      <line x1="8" y1="66" x2="212" y2="66" stroke="var(--color-line-strong)" />
      <line x1="8" y1="16" x2="212" y2="16" stroke="var(--color-line)" strokeDasharray="3 3" />
      <polyline points={pts} fill="none" stroke="var(--color-tint)" strokeWidth="2" />
    </svg>
  );
}

/* ---------------- the timeline ---------------- */

function Timeline({
  m,
  t,
  setT,
  sel,
  setSel,
  selKey,
  setSelKey,
  editLayer,
}: {
  m: MotionData;
  t: number;
  setT: (v: number) => void;
  sel: string | null;
  setSel: (id: string | null) => void;
  selKey: { prop: MotionProp; t: number } | null;
  setSelKey: (k: { prop: MotionProp; t: number } | null) => void;
  editLayer: (lid: string, fn: (l: MotionLayer) => MotionLayer, opts?: Parameters<typeof change>[2]) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const px = (ms: number) => (ms / Math.max(1, m.duration)) * width;
  const ms = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const v = ((clientX - r.left) / r.width) * m.duration;
    // snap to frames
    const f = 1000 / m.fps;
    return Math.max(0, Math.min(m.duration, Math.round(v / f) * f));
  };
  const scrub = (e: React.PointerEvent) => {
    setT(ms(e.clientX));
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => setT(ms(ev.clientX));
    const up = () => (el.removeEventListener("pointermove", move), el.removeEventListener("pointerup", up));
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  const keyDrag = (e: React.PointerEvent, lid: string, prop: MotionProp, kt: number) => {
    e.stopPropagation();
    setSel(lid);
    setSelKey({ prop, t: kt });
    setT(kt);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let cur = kt;
    const move = (ev: PointerEvent) => {
      const nt = Math.round(ms(ev.clientX));
      if (nt === cur) return;
      const from = cur;
      editLayer(
        lid,
        (l) => {
          const keys = l.tracks?.[prop];
          if (!keys || keys.some((k) => k.t === nt)) return l;
          return { ...l, tracks: { ...l.tracks, [prop]: keys.map((k) => (k.t === from ? { ...k, t: nt } : k)).sort((a, b) => a.t - b.t) } };
        },
        { coalesce: `key-${lid}-${prop}` }
      );
      cur = nt;
      setSelKey({ prop, t: nt });
      setT(nt);
    };
    const up = () => (el.removeEventListener("pointermove", move), el.removeEventListener("pointerup", up));
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const ticks = useMemo(() => {
    const step = m.duration > 20000 ? 2000 : m.duration > 8000 ? 1000 : 500;
    const out: number[] = [];
    for (let v = 0; v <= m.duration + 1; v += step) out.push(v);
    return out;
  }, [m.duration]);
  const ordered = [...m.layers].reverse();
  const layer = m.layers.find((l) => l.id === sel);
  const props = layer ? (Object.keys(layer.tracks ?? {}) as MotionProp[]).filter((p) => layer.tracks?.[p]?.length) : [];

  return (
    <div className="cw-motion-timeline" aria-label="Timeline">
      <div className="cw-motion-tl-names">
        <div className="cw-motion-tl-head">Timeline</div>
        {ordered.map((l) => (
          <div key={l.id}>
            <div className={cx("cw-motion-tl-name", sel === l.id && "text-fg")} onClick={() => (setSel(l.id), setSelKey(null))} style={{ paddingLeft: l.parent ? 20 : 8 }}>
              {l.name}
            </div>
            {sel === l.id &&
              props.map((p) => (
                <div key={p} className="cw-motion-tl-name cw-motion-tl-prop">
                  {ANIMATABLE.find((a) => a.prop === p)?.label ?? p}
                </div>
              ))}
          </div>
        ))}
      </div>
      <div className="relative min-w-0 flex-1">
        <div ref={track} className="cw-motion-tl-ruler" onPointerDown={scrub}>
          {ticks.map((v) => (
            <span key={v} className="cw-motion-tick" style={{ left: px(v) }}>
              {v % 1000 === 0 ? `${v / 1000}s` : ""}
            </span>
          ))}
        </div>
        <div className="cw-motion-tl-rows" onPointerDown={scrub}>
          {ordered.map((l) => (
            <div key={l.id}>
              <div className={cx("cw-motion-tl-row", sel === l.id && "cw-motion-tl-row-on")}>
                {keyTimes([l]).map((kt) => (
                  <span key={kt} className="cw-motion-kf cw-motion-kf-sum" style={{ left: px(kt) }} onPointerDown={(e) => (e.stopPropagation(), setSel(l.id), setSelKey(null), setT(kt))} title={`${(kt / 1000).toFixed(2)} s`} />
                ))}
              </div>
              {sel === l.id &&
                props.map((p) => (
                  <div
                    key={p}
                    className="cw-motion-tl-row cw-motion-tl-prop"
                    onDoubleClick={(e) => {
                      const nt = Math.round(ms(e.clientX));
                      editLayer(l.id, (x) => setKey(x, p, nt, (valueAt(x.tracks?.[p], p, nt) ?? baseOf(x, p)) as number | string), { label: "Added a keyframe" });
                      setSelKey({ prop: p, t: nt });
                    }}
                  >
                    {l.tracks?.[p]?.map((k) => (
                      <span
                        key={k.t}
                        className={cx("cw-motion-kf", selKey?.prop === p && selKey.t === k.t && "cw-motion-kf-on", k.ease && `cw-ease-${k.ease}`)}
                        style={{ left: px(k.t) }}
                        title={`${(k.t / 1000).toFixed(2)} s · ${typeof k.v === "number" ? Math.round(k.v * 100) / 100 : String(k.v).slice(0, 24)} · ${EASES.find((e) => e.id === (k.ease ?? "inOut"))?.label}`}
                        onPointerDown={(e) => keyDrag(e, l.id, p, k.t)}
                      />
                    ))}
                  </div>
                ))}
            </div>
          ))}
        </div>
        <div className="cw-motion-playhead" style={{ left: px(t) }} />
      </div>
    </div>
  );
}
