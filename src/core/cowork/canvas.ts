/* Spark Canvas: where links run, how boards lay themselves out, and how a board becomes a
   document outline, a deck, or a build prompt for Code. */

import type { SlideSpec } from "./slides";
import { newId, type CanvasData, type CanvasItem, type CanvasLink } from "./types";

export const STICKY_COLORS = ["#ffe066", "#ffadad", "#a0e7a0", "#9bd0ff", "#d7b8ff", "#ffd6a5", "#f1f1f1"];
export const INK_COLORS = ["#f5f5f5", "#1f2937", "#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#a855f7"];

export function newCanvas(extra: Partial<CanvasData> = {}): CanvasData {
  return { items: [], links: [], bg: "dots", view: { x: 0, y: 0, zoom: 1 }, ...extra };
}

export function newItem(kind: CanvasItem["kind"], at: Partial<CanvasItem> = {}): CanvasItem {
  const base: CanvasItem = { id: newId(), kind, x: 0, y: 0, w: 200, h: 200 };
  if (kind === "sticky") Object.assign(base, { w: 200, h: 200, color: STICKY_COLORS[0], text: "" });
  if (kind === "card") Object.assign(base, { w: 260, h: 150, color: "#9bd0ff", title: "Card", text: "" });
  if (kind === "shape") Object.assign(base, { w: 180, h: 100, shape: "round", color: "#9bd0ff", text: "" });
  if (kind === "text") Object.assign(base, { w: 320, h: 60, text: "Text", size: 28 });
  if (kind === "frame") Object.assign(base, { w: 640, h: 440, text: "Section", color: "#9bd0ff" });
  if (kind === "image") Object.assign(base, { w: 320, h: 220 });
  return { ...base, ...at };
}

/* ---------------- geometry ---------------- */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

export function boundsOf(items: Box[]): Box | null {
  if (!items.length) return null;
  const x1 = Math.min(...items.map((i) => i.x));
  const y1 = Math.min(...items.map((i) => i.y));
  const x2 = Math.max(...items.map((i) => i.x + i.w));
  const y2 = Math.max(...items.map((i) => i.y + i.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

type Side = "l" | "r" | "t" | "b";
const port = (b: Box, s: Side) => (s === "l" ? { x: b.x, y: b.y + b.h / 2 } : s === "r" ? { x: b.x + b.w, y: b.y + b.h / 2 } : s === "t" ? { x: b.x + b.w / 2, y: b.y } : { x: b.x + b.w / 2, y: b.y + b.h });
const out = (s: Side, d: number) => (s === "l" ? { x: -d, y: 0 } : s === "r" ? { x: d, y: 0 } : s === "t" ? { x: 0, y: -d } : { x: 0, y: d });

/** the sides a link leaves from and comes into */
function sides(a: Box, b: Box): [Side, Side] {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  // clear of each other sideways: go across; else up or down
  if (b.x > a.x + a.w + 20 || a.x > b.x + b.w + 20) return Math.abs(dx) * 0.8 >= Math.abs(dy) || !(b.y > a.y + a.h + 20 || a.y > b.y + b.h + 20) ? (dx > 0 ? ["r", "l"] : ["l", "r"]) : dy > 0 ? ["b", "t"] : ["t", "b"];
  return dy > 0 ? ["b", "t"] : ["t", "b"];
}

/** the points a link runs through */
export function routeLink(a: Box, b: Box, route: CanvasLink["route"] = "auto", obstacles: Box[] = []): { points: { x: number; y: number }[]; path: string; mid: { x: number; y: number } } {
  const [sa, sb] = sides(a, b);
  const p1 = port(a, sa);
  const p2 = port(b, sb);
  if (route === "straight") return { points: [p1, p2], path: `M${p1.x} ${p1.y}L${p2.x} ${p2.y}`, mid: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 } };
  if (route === "curve") {
    const d = Math.max(40, Math.hypot(p2.x - p1.x, p2.y - p1.y) / 2.5);
    const c1 = { x: p1.x + out(sa, d).x, y: p1.y + out(sa, d).y };
    const c2 = { x: p2.x + out(sb, d).x, y: p2.y + out(sb, d).y };
    return { points: [p1, c1, c2, p2], path: `M${p1.x} ${p1.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${p2.x} ${p2.y}`, mid: { x: (p1.x + 3 * c1.x + 3 * c2.x + p2.x) / 8, y: (p1.y + 3 * c1.y + 3 * c2.y + p2.y) / 8 } };
  }
  // elbows: out of each side, then across in the middle; moved off anything in the way
  const g = 28;
  const q1 = { x: p1.x + out(sa, g).x, y: p1.y + out(sa, g).y };
  const q2 = { x: p2.x + out(sb, g).x, y: p2.y + out(sb, g).y };
  const horizontal = sa === "l" || sa === "r";
  let pts: { x: number; y: number }[];
  const blocked = (pp: { x: number; y: number }[]) =>
    obstacles.some((o) => {
      for (let i = 0; i < pp.length - 1; i++) {
        const s = { x: Math.min(pp[i].x, pp[i + 1].x) - 1, y: Math.min(pp[i].y, pp[i + 1].y) - 1, w: Math.abs(pp[i].x - pp[i + 1].x) + 2, h: Math.abs(pp[i].y - pp[i + 1].y) + 2 };
        if (overlaps(s, { x: o.x + 4, y: o.y + 4, w: o.w - 8, h: o.h - 8 })) return true;
      }
      return false;
    });
  const tryAt = (m: number) => (horizontal ? [p1, q1, { x: m, y: q1.y }, { x: m, y: q2.y }, q2, p2] : [p1, q1, { x: q1.x, y: m }, { x: q2.x, y: m }, q2, p2]);
  const mid0 = horizontal ? (q1.x + q2.x) / 2 : (q1.y + q2.y) / 2;
  pts = tryAt(mid0);
  if (obstacles.length && blocked(pts)) {
    for (const off of [40, -40, 90, -90, 150, -150, 240, -240]) {
      const cand = tryAt(mid0 + off);
      if (!blocked(cand)) {
        pts = cand;
        break;
      }
    }
  }
  // drop points that don't turn
  const clean = pts.filter((p, i) => i === 0 || i === pts.length - 1 || !((pts[i - 1].x === p.x && p.x === pts[i + 1].x) || (pts[i - 1].y === p.y && p.y === pts[i + 1].y)));
  // rounded corners
  let path = `M${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length; i++) {
    const p = clean[i];
    if (i < clean.length - 1) {
      const a1 = clean[i - 1];
      const n = clean[i + 1];
      const r = Math.min(12, Math.hypot(p.x - a1.x, p.y - a1.y) / 2, Math.hypot(n.x - p.x, n.y - p.y) / 2);
      const u = { x: Math.sign(p.x - a1.x), y: Math.sign(p.y - a1.y) };
      const v = { x: Math.sign(n.x - p.x), y: Math.sign(n.y - p.y) };
      path += `L${p.x - u.x * r} ${p.y - u.y * r}Q${p.x} ${p.y} ${p.x + v.x * r} ${p.y + v.y * r}`;
    } else path += `L${p.x} ${p.y}`;
  }
  const midIdx = Math.floor((clean.length - 1) / 2);
  const mid = { x: (clean[midIdx].x + clean[midIdx + 1].x) / 2, y: (clean[midIdx].y + clean[midIdx + 1].y) / 2 };
  return { points: clean, path, mid };
}

/** the direction of a path's last stretch, for the arrow head */
export function endAngle(points: { x: number; y: number }[]): number {
  const a = points[points.length - 2];
  const b = points[points.length - 1];
  return Math.atan2(b.y - a.y, b.x - a.x);
}

/* ---------------- boards from a description ---------------- */

export interface NodeSpec {
  id: string;
  label: string;
  /** a note under the label (cards) */
  note?: string;
  parent?: string;
  /** architecture: the layer it's in (Client, API, Data…) */
  tier?: string;
  kind?: "sticky" | "card" | "shape";
  shape?: CanvasItem["shape"];
  color?: string;
}

export interface EdgeSpec {
  from: string;
  to: string;
  label?: string;
}

export type BoardKind = "mindmap" | "flow" | "architecture" | "kanban" | "brainstorm";

const TIER_COLORS = ["#9bd0ff", "#a0e7a0", "#ffd6a5", "#d7b8ff", "#ffadad", "#ffe066"];

/** items and links for a board, laid out; ids in the spec become real ids */
export function buildBoard(kind: BoardKind, nodes: NodeSpec[], edges: EdgeSpec[] = [], origin = { x: 0, y: 0 }, title?: string): { items: CanvasItem[]; links: CanvasLink[] } {
  const ns = nodes.slice(0, 200).filter((n) => n.id && n.label !== undefined);
  const ids = new Map(ns.map((n) => [n.id, newId()]));
  const allEdges: EdgeSpec[] = [...edges, ...ns.filter((n) => n.parent && ids.has(n.parent)).map((n) => ({ from: n.parent!, to: n.id }))].filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const items: CanvasItem[] = [];
  const links: CanvasLink[] = [];
  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();

  const size = (n: NodeSpec) => (n.kind === "sticky" ? { w: 200, h: 160 } : n.kind === "card" || n.note ? { w: 260, h: n.note ? 130 : 84 } : { w: Math.min(280, Math.max(150, 40 + n.label.length * 9)), h: 76 });

  if (kind === "mindmap") {
    const children = new Map<string, string[]>();
    for (const e of allEdges) children.set(e.from, [...(children.get(e.from) ?? []), e.to]);
    const hasParent = new Set(allEdges.map((e) => e.to));
    const root = ns.find((n) => !hasParent.has(n.id)) ?? ns[0];
    if (root) {
      const leaves = (id: string, seen = new Set<string>()): number => {
        if (seen.has(id)) return 1;
        seen.add(id);
        const c = children.get(id) ?? [];
        return c.length ? c.reduce((s, x) => s + leaves(x, seen), 0) : 1;
      };
      const rs = size(root);
      pos.set(root.id, { x: -rs.w / 2, y: -rs.h / 2, ...rs });
      const top = children.get(root.id) ?? [];
      const right = top.filter((_, i) => i % 2 === 0);
      const left = top.filter((_, i) => i % 2 === 1);
      const place = (list: string[], dir: 1 | -1) => {
        const total = list.reduce((s, x) => s + leaves(x), 0);
        let y = (-total * 100) / 2;
        const walk = (id: string, depth: number, y0: number, seen: Set<string>) => {
          if (seen.has(id)) return;
          seen.add(id);
          const n = ns.find((x) => x.id === id)!;
          const s = size(n);
          const span = leaves(id) * 100;
          const cx = dir * (rs.w / 2 + 90 + depth * 320);
          pos.set(id, { x: dir > 0 ? cx : cx - s.w, y: y0 + span / 2 - s.h / 2, ...s });
          let yy = y0;
          for (const c of children.get(id) ?? []) {
            walk(c, depth + 1, yy, seen);
            yy += leaves(c) * 100;
          }
        };
        const seen = new Set<string>([root.id]);
        for (const id of list) {
          walk(id, 0, y, seen);
          y += leaves(id) * 100;
        }
      };
      place(right, 1);
      place(left, -1);
    }
  } else if (kind === "flow" || kind === "architecture") {
    // layers by longest path from the start; flows go left to right, architectures top to bottom
    const tiers = kind === "architecture" ? [...new Set(ns.map((n) => n.tier).filter((t): t is string => !!t))] : [];
    const layerOf = new Map<string, number>();
    if (tiers.length) for (const n of ns) layerOf.set(n.id, n.tier ? tiers.indexOf(n.tier) : tiers.length);
    else {
      const incoming = new Map<string, string[]>();
      for (const e of allEdges) incoming.set(e.to, [...(incoming.get(e.to) ?? []), e.from]);
      const depth = (id: string, seen: Set<string>): number => {
        if (layerOf.has(id)) return layerOf.get(id)!;
        if (seen.has(id)) return 0;
        seen.add(id);
        const d = Math.max(-1, ...(incoming.get(id) ?? []).map((p) => depth(p, seen))) + 1;
        layerOf.set(id, d);
        return d;
      };
      for (const n of ns) depth(n.id, new Set());
    }
    const byLayer = new Map<number, NodeSpec[]>();
    for (const n of ns) byLayer.set(layerOf.get(n.id) ?? 0, [...(byLayer.get(layerOf.get(n.id) ?? 0) ?? []), n]);
    const across = kind === "flow";
    [...byLayer.keys()]
      .sort((a, b) => a - b)
      .forEach((layer, li) => {
        const list = byLayer.get(layer)!;
        const gap = across ? 130 : 70;
        const sizes = list.map(size);
        const total = sizes.reduce((s, x) => s + (across ? x.h : x.w), 0) + gap * (list.length - 1);
        let c = -total / 2;
        list.forEach((n, i) => {
          const s = sizes[i];
          pos.set(n.id, across ? { x: li * 360, y: c, ...s } : { x: c, y: li * 230, ...s });
          c += (across ? s.h : s.w) + gap;
        });
      });
    if (tiers.length) {
      // a frame around each tier
      [...byLayer.keys()].forEach((layer) => {
        const b = boundsOf(byLayer.get(layer)!.map((n) => pos.get(n.id)!));
        if (!b) return;
        items.push(newItem("frame", { x: origin.x + b.x - 40, y: origin.y + b.y - 56, w: b.w + 80, h: b.h + 86, text: tiers[layer] ?? "Other", color: TIER_COLORS[layer % TIER_COLORS.length], z: -1 }));
      });
    }
  } else if (kind === "kanban") {
    // columns are the nodes without a parent; cards are their children
    const cols = ns.filter((n) => !n.parent || !ids.has(n.parent));
    cols.forEach((col, ci) => {
      const cards = ns.filter((n) => n.parent === col.id);
      const h = Math.max(360, 100 + cards.length * 150);
      items.push(newItem("frame", { id: ids.get(col.id)!, x: origin.x + ci * 300, y: origin.y, w: 270, h, text: col.label, color: col.color ?? TIER_COLORS[ci % TIER_COLORS.length] }));
      cards.forEach((c, i) => pos.set(c.id, { x: ci * 300 + 15, y: 60 + i * 150, w: 240, h: 130 }));
    });
    for (const c of cols) ids.delete(c.id);
  } else {
    // brainstorm: the topic in the middle, ideas around it in a ring of rows
    const hasParent = new Set(allEdges.map((e) => e.to));
    const topic = ns.find((n) => !n.parent && !hasParent.has(n.id) && ns.some((m) => m.parent === n.id)) ?? null;
    const ideas = ns.filter((n) => n !== topic);
    if (topic) pos.set(topic.id, { x: -150, y: -70, w: 300, h: 140 });
    const per = Math.max(4, Math.ceil(Math.sqrt(ideas.length * 1.6)));
    ideas.forEach((n, i) => {
      const angle = (i / Math.max(1, ideas.length)) * Math.PI * 2 - Math.PI / 2;
      const ring = 1 + Math.floor(i / (per * 2));
      const r = 330 * ring;
      pos.set(n.id, { x: Math.cos(angle) * r - 100, y: Math.sin(angle) * r * 0.75 - 80, w: 200, h: 160 });
    });
  }

  for (const n of ns) {
    const id = ids.get(n.id);
    const p = pos.get(n.id);
    if (!id || !p) continue;
    const kindOf = n.kind ?? (kind === "brainstorm" || kind === "kanban" ? "sticky" : n.note ? "card" : "shape");
    const color = n.color ?? (kind === "architecture" ? TIER_COLORS[(n.tier ? [...new Set(ns.map((x) => x.tier))].indexOf(n.tier) : 0) % TIER_COLORS.length] : kindOf === "sticky" ? STICKY_COLORS[Math.abs(hash(n.parent ?? n.id)) % 5] : "#9bd0ff");
    const shape = n.shape ?? (kind === "flow" && /^(start|end|done|finish|begin)/i.test(n.label) ? "ellipse" : kind === "flow" && /\?$/.test(n.label) ? "diamond" : kind === "architecture" && /(db|database|store|cache|postgres|mysql|redis|s3|bucket|firestore)/i.test(n.label) ? "cylinder" : "round");
    items.push(
      kindOf === "card"
        ? newItem("card", { id, x: origin.x + p.x, y: origin.y + p.y, w: p.w, h: p.h, title: n.label, text: n.note ?? "", color })
        : kindOf === "sticky"
          ? newItem("sticky", { id, x: origin.x + p.x, y: origin.y + p.y, w: p.w, h: p.h, text: n.note ? `${n.label}\n${n.note}` : n.label, color })
          : newItem("shape", { id, x: origin.x + p.x, y: origin.y + p.y, w: p.w, h: shape === "diamond" ? Math.max(p.h, 110) : p.h, text: n.label, shape, color })
    );
  }
  if (kind !== "kanban" && kind !== "brainstorm")
    for (const e of allEdges) {
      const from = ids.get(e.from);
      const to = ids.get(e.to);
      if (from && to) links.push({ id: newId(), from, to, label: e.label, style: "arrow", route: kind === "mindmap" ? "curve" : "auto" });
    }
  if (kind === "brainstorm") {
    const topic = ns.find((n) => pos.get(n.id)?.w === 300);
    if (topic) for (const n of ns) if (n !== topic && ids.get(n.id) && n.parent === topic.id) links.push({ id: newId(), from: ids.get(topic.id)!, to: ids.get(n.id)!, style: "line", route: "straight" });
  }
  if (title) {
    const b = boundsOf(items);
    if (b) items.push(newItem("text", { x: b.x, y: b.y - 90, w: Math.max(320, b.w), h: 60, text: title, size: 40 }));
  }
  return { items, links };
}

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

/** notes grouped by theme: each group gets a frame, side by side under the others */
export function clusterLayout(d: CanvasData, groups: { theme: string; items: string[] }[]): CanvasData {
  const all = new Map(d.items.map((i) => [i.id, i]));
  const b = boundsOf(d.items) ?? { x: 0, y: 0, w: 0, h: 0 };
  let x = b.x;
  const y = b.y + b.h + 160;
  const moved = new Map<string, CanvasItem>();
  const frames: CanvasItem[] = [];
  groups.forEach((g, gi) => {
    const members = g.items.map((id) => all.get(id)).filter((i): i is CanvasItem => !!i && i.kind !== "frame" && !moved.has(i.id));
    if (!members.length) return;
    const cols = Math.min(3, Math.ceil(Math.sqrt(members.length)));
    const rows = Math.ceil(members.length / cols);
    const cw = 220;
    const ch = 200;
    members.forEach((m, i) => moved.set(m.id, { ...m, x: x + 30 + (i % cols) * cw, y: y + 70 + Math.floor(i / cols) * ch, w: Math.min(m.w, 200), h: Math.min(m.h, 180) }));
    const w = cols * cw + 40;
    frames.push(newItem("frame", { x, y, w, h: rows * ch + 90, text: g.theme, color: TIER_COLORS[gi % TIER_COLORS.length], z: -1 }));
    x += w + 60;
  });
  return { ...d, items: [...d.items.map((i) => moved.get(i.id) ?? i), ...frames] };
}

/* ---------------- a board as words ---------------- */

const plain = (t: string | undefined) => (t ?? "").replace(/<[^>]+>/g, "").trim();
export const itemLabel = (i: CanvasItem) => (i.kind === "card" ? [i.title, plain(i.text)].filter(Boolean).join(" — ") : plain(i.text) || (i.kind === "image" ? "Image" : i.kind === "pen" ? "Drawing" : ""));

interface Tree {
  item: CanvasItem;
  kids: Tree[];
}

/** the board as trees: by links (mind maps, flows), then frames with what's in them, then loose notes */
export function boardTrees(items: CanvasItem[], links: CanvasLink[]): { title?: string; trees: Tree[] } {
  const words = items.filter((i) => i.kind !== "pen" && i.kind !== "image" && itemLabel(i));
  const byId = new Map(words.map((i) => [i.id, i]));
  const ls = links.filter((l) => byId.has(l.from) && byId.has(l.to));
  const kids = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const l of ls) {
    if (hasParent.has(l.to)) continue;
    kids.set(l.from, [...(kids.get(l.from) ?? []), l.to]);
    hasParent.add(l.to);
  }
  const byPos = (a: CanvasItem, b: CanvasItem) => a.y - b.y || a.x - b.x;
  const used = new Set<string>();
  const grow = (id: string): Tree | null => {
    if (used.has(id)) return null;
    used.add(id);
    const item = byId.get(id)!;
    const k = (kids.get(id) ?? []).map((c) => byId.get(c)!).sort(byPos);
    return { item, kids: k.map((c) => grow(c.id)).filter((t): t is Tree => !!t) };
  };
  const trees: Tree[] = [];
  const linked = words.filter((i) => (kids.has(i.id) || hasParent.has(i.id)) && !hasParent.has(i.id)).sort(byPos);
  for (const r of linked) {
    const t = grow(r.id);
    if (t) trees.push(t);
  }
  // frames hold what sits inside them
  const frames = words.filter((i) => i.kind === "frame" && !used.has(i.id)).sort((a, b) => a.x - b.x || a.y - b.y);
  for (const f of frames) {
    used.add(f.id);
    const members = words.filter((i) => i.kind !== "frame" && !used.has(i.id) && inside(i, f)).sort(byPos);
    for (const m of members) used.add(m.id);
    trees.push({ item: f, kids: members.map((m) => ({ item: m, kids: [] })) });
  }
  const loose = words.filter((i) => !used.has(i.id) && i.kind !== "text").sort(byPos);
  const titles = words.filter((i) => !used.has(i.id) && i.kind === "text").sort(byPos);
  for (const m of loose) trees.push({ item: m, kids: [] });
  const title = titles[0] ? itemLabel(titles[0]) : undefined;
  for (const t of titles.slice(1)) trees.push({ item: t, kids: [] });
  return { title, trees };
}

export function boardToMarkdown(items: CanvasItem[], links: CanvasLink[], fallbackTitle: string): { title: string; markdown: string } {
  const { title, trees } = boardTrees(items, links);
  const one = trees.length === 1 && trees[0].kids.length ? trees[0] : null;
  const out: string[] = [];
  const list = (t: Tree, depth: number) => {
    out.push(`${"  ".repeat(depth)}- ${itemLabel(t.item).replace(/\n+/g, " — ")}`);
    for (const k of t.kids) list(k, depth + 1);
  };
  if (one) {
    for (const k of one.kids) {
      out.push(`## ${itemLabel(k.item).split("\n")[0]}`, "");
      const rest = itemLabel(k.item).split("\n").slice(1).join(" ");
      if (rest) out.push(rest, "");
      for (const g of k.kids) list(g, 0);
      out.push("");
    }
  } else {
    for (const t of trees) {
      if (t.kids.length) {
        out.push(`## ${itemLabel(t.item).split("\n")[0]}`, "");
        for (const k of t.kids) list(k, 0);
        out.push("");
      } else list(t, 0);
    }
  }
  return { title: (one ? itemLabel(one.item).split("\n")[0] : title) || fallbackTitle, markdown: out.join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}

export function boardToSlides(items: CanvasItem[], links: CanvasLink[], fallbackTitle: string): { title: string; slides: SlideSpec[] } {
  const { title, trees } = boardTrees(items, links);
  const one = trees.length === 1 && trees[0].kids.length ? trees[0] : null;
  const deckTitle = (one ? itemLabel(one.item).split("\n")[0] : title) || fallbackTitle;
  const parts = one ? one.kids : trees.filter((t) => t.kids.length);
  const loose = one ? [] : trees.filter((t) => !t.kids.length);
  const slides: SlideSpec[] = [{ layout: "title", title: deckTitle, subtitle: `${parts.length || loose.length} parts` }];
  for (const p of parts.slice(0, 30)) {
    const flat: string[] = [];
    const walk = (t: Tree) => {
      flat.push(itemLabel(t.item).replace(/\n+/g, " — "));
      t.kids.forEach(walk);
    };
    p.kids.forEach(walk);
    slides.push({ title: itemLabel(p.item).split("\n")[0], bullets: flat.slice(0, 7) });
  }
  if (loose.length) slides.push({ title: one ? "Also" : "Ideas", bullets: loose.slice(0, 7).map((t) => itemLabel(t.item).replace(/\n+/g, " — ")) });
  return { title: deckTitle, slides };
}

/** a technical diagram as a brief for Code or the 3D sandbox */
export function boardToPrompt(items: CanvasItem[], links: CanvasLink[], target: "code" | "sandbox"): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const frames = items.filter((i) => i.kind === "frame");
  const where = (i: CanvasItem) => frames.find((f) => f.id !== i.id && inside(i, f));
  const nodes = items.filter((i) => i.kind !== "frame" && i.kind !== "pen" && itemLabel(i));
  const lines = nodes.map((n) => `- ${itemLabel(n).replace(/\n+/g, " — ")}${where(n) ? ` (in ${itemLabel(where(n)!)})` : ""}`);
  const edges = links
    .filter((l) => byId.has(l.from) && byId.has(l.to))
    .map((l) => `- ${itemLabel(byId.get(l.from)!).split("\n")[0]} → ${itemLabel(byId.get(l.to)!).split("\n")[0]}${l.label ? ` (${l.label})` : ""}`);
  const intro =
    target === "code"
      ? "Build this from my Spark Canvas architecture diagram. Set up the project structure, the pieces below and how they talk to each other, with a short README. Ask me before choosing anything the diagram leaves open that matters."
      : "Build this in the 3D sandbox from my Spark Canvas diagram: make each piece below an object or area in the scene, laid out so the connections read clearly, and label them.";
  return `${intro}\n\nPieces:\n${lines.join("\n") || "- (none)"}${edges.length ? `\n\nConnections:\n${edges.join("\n")}` : ""}`;
}

export function describeCanvas(d: CanvasData): string {
  const items = d.items.map((i) => `- ${i.id} ${i.kind}${i.shape ? `/${i.shape}` : ""} at ${Math.round(i.x)},${Math.round(i.y)} ${Math.round(i.w)}×${Math.round(i.h)}${i.color ? ` ${i.color}` : ""}: ${JSON.stringify(itemLabel(i).slice(0, 160))}`);
  const byId = new Map(d.items.map((i) => [i.id, i]));
  const links = d.links.map((l) => `- ${l.id}: ${l.from} → ${l.to}${l.label ? ` “${l.label}”` : ""} (${itemLabel(byId.get(l.from) ?? ({} as CanvasItem)).slice(0, 30)} → ${itemLabel(byId.get(l.to) ?? ({} as CanvasItem)).slice(0, 30)})`);
  return `${d.items.length} items, ${d.links.length} links.\nItems:\n${items.join("\n") || "- none"}\nLinks:\n${links.join("\n") || "- none"}`;
}
