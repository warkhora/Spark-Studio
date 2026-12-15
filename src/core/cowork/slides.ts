/* Spark Slides: themes, smart layouts and the icon set. A layout places a slide's elements by
   their role, so the same content can be laid out again with one click. */

import { escapeHtml, newId, type ChartData, type DeckData, type Palette, type Role, type Slide, type SlideElement } from "./types";

export const W = 1280;
export const H = 720;

export interface Theme {
  id: string;
  name: string;
  palette: Palette;
}

const FONTS = {
  grotesk: '"Inter", "Segoe UI", system-ui, sans-serif',
  serif: '"Georgia", "Iowan Old Style", "Times New Roman", serif',
  rounded: '"Nunito", "Segoe UI Rounded", "Segoe UI", system-ui, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
  condensed: '"Bahnschrift", "Arial Narrow", "Segoe UI", sans-serif',
};

export const THEMES: Theme[] = [
  { id: "ember", name: "Ember", palette: { bg: "#16130f", surface: "#221d17", fg: "#f6efe4", muted: "#b8ab98", accent: "#f5b544", accent2: "#e86a3a", head: FONTS.grotesk, body: FONTS.grotesk } },
  { id: "paper", name: "Paper", palette: { bg: "#f7f5f0", surface: "#ebe7dd", fg: "#1d1b17", muted: "#6b665b", accent: "#1f5fbf", accent2: "#c2410c", head: FONTS.serif, body: FONTS.grotesk } },
  { id: "midnight", name: "Midnight", palette: { bg: "#0b1020", surface: "#141b33", fg: "#e8ecff", muted: "#9aa3c7", accent: "#7c9cff", accent2: "#45e0c8", head: FONTS.grotesk, body: FONTS.grotesk } },
  { id: "fjord", name: "Fjord", palette: { bg: "#0e2a2f", surface: "#16393f", fg: "#e9f5f2", muted: "#9cc2bb", accent: "#5eead4", accent2: "#fbbf24", head: FONTS.condensed, body: FONTS.grotesk } },
  { id: "blossom", name: "Blossom", palette: { bg: "#fff6f4", surface: "#ffe7e2", fg: "#2b1a1c", muted: "#8a6a6e", accent: "#e0457b", accent2: "#7c3aed", head: FONTS.rounded, body: FONTS.rounded } },
  { id: "grid", name: "Blueprint", palette: { bg: "#0f2f63", surface: "#173d7a", fg: "#f1f6ff", muted: "#a8c0e6", accent: "#ffd166", accent2: "#7dd3fc", head: FONTS.mono, body: FONTS.grotesk } },
  { id: "mono", name: "Monochrome", palette: { bg: "#ffffff", surface: "#f1f1f1", fg: "#111111", muted: "#6b6b6b", accent: "#111111", accent2: "#888888", head: FONTS.grotesk, body: FONTS.grotesk } },
  { id: "forest", name: "Forest", palette: { bg: "#f2f0e6", surface: "#e2e0d0", fg: "#1f2a1c", muted: "#5d6b55", accent: "#2f6b3a", accent2: "#c28b2c", head: FONTS.serif, body: FONTS.serif } },
];

export const FONT_STACK = FONTS;

export function paletteOf(deck: DeckData): Palette {
  const t = THEMES.find((x) => x.id === deck.theme) ?? THEMES[0];
  return { ...t.palette, ...(deck.palette ?? {}) };
}

/* ---------------- layouts ---------------- */

export interface Layout {
  id: string;
  name: string;
  /** where each role goes */
  boxes: Partial<Record<Role, { x: number; y: number; w: number; h: number; size: number; align?: "left" | "center" | "right"; weight?: number; valign?: "top" | "middle" | "bottom" }>>;
}

export const LAYOUTS: Layout[] = [
  {
    id: "title",
    name: "Title",
    boxes: {
      title: { x: 120, y: 230, w: 1040, h: 160, size: 72, align: "center", weight: 700, valign: "bottom" },
      subtitle: { x: 200, y: 410, w: 880, h: 90, size: 28, align: "center", valign: "top" },
    },
  },
  {
    id: "content",
    name: "Title & Content",
    boxes: {
      title: { x: 80, y: 60, w: 1120, h: 100, size: 48, weight: 700, valign: "bottom" },
      body: { x: 80, y: 190, w: 1120, h: 460, size: 28 },
    },
  },
  {
    id: "two",
    name: "Two Columns",
    boxes: {
      title: { x: 80, y: 60, w: 1120, h: 100, size: 46, weight: 700, valign: "bottom" },
      left: { x: 80, y: 190, w: 540, h: 460, size: 26 },
      right: { x: 660, y: 190, w: 540, h: 460, size: 26 },
    },
  },
  {
    id: "comparison",
    name: "Comparison",
    boxes: {
      title: { x: 80, y: 50, w: 1120, h: 90, size: 44, weight: 700, align: "center", valign: "bottom" },
      left: { x: 80, y: 170, w: 540, h: 490, size: 24 },
      right: { x: 660, y: 170, w: 540, h: 490, size: 24 },
    },
  },
  {
    id: "timeline",
    name: "Timeline",
    boxes: {
      title: { x: 80, y: 60, w: 1120, h: 100, size: 46, weight: 700, valign: "bottom" },
    },
  },
  {
    id: "stat",
    name: "Stat Callout",
    boxes: {
      stat: { x: 80, y: 150, w: 1120, h: 260, size: 180, align: "center", weight: 800, valign: "bottom" },
      title: { x: 160, y: 420, w: 960, h: 80, size: 36, align: "center", weight: 600 },
      caption: { x: 200, y: 510, w: 880, h: 110, size: 22, align: "center" },
    },
  },
  {
    id: "quote",
    name: "Quote",
    boxes: {
      quote: { x: 140, y: 170, w: 1000, h: 300, size: 46, align: "left", weight: 500, valign: "middle" },
      caption: { x: 140, y: 500, w: 1000, h: 60, size: 24, align: "left" },
    },
  },
  {
    id: "image",
    name: "Image + Caption",
    boxes: {
      image: { x: 80, y: 80, w: 680, h: 560, size: 0 },
      title: { x: 810, y: 140, w: 390, h: 200, size: 40, weight: 700, valign: "bottom" },
      caption: { x: 810, y: 360, w: 390, h: 260, size: 22 },
    },
  },
  {
    id: "section",
    name: "Section",
    boxes: {
      title: { x: 120, y: 280, w: 1040, h: 120, size: 64, weight: 700, valign: "middle" },
      subtitle: { x: 120, y: 410, w: 1040, h: 70, size: 24 },
    },
  },
  { id: "blank", name: "Blank", boxes: {} },
];

const textEl = (role: Role, html: string, extra: Partial<SlideElement> = {}): SlideElement => ({ id: newId(), kind: "text", role, x: 0, y: 0, w: 100, h: 50, html, ...extra });

/** puts the slide's elements where its layout says; elements without a place stay put */
export function applyLayout(slide: Slide, layoutId: string, p: Palette): Slide {
  const layout = LAYOUTS.find((l) => l.id === layoutId) ?? LAYOUTS[1];
  let elements = slide.elements.filter((e) => !e.role || e.role !== "item" || layout.id === "timeline");
  // what a layout needs and the slide doesn't have yet
  for (const role of Object.keys(layout.boxes) as Role[]) {
    if (role === "image") {
      if (!elements.some((e) => e.role === "image")) elements.push({ id: newId(), kind: "image", role: "image", x: 0, y: 0, w: 100, h: 100, src: "", fit: "cover", radius: 18 });
      continue;
    }
    if (!elements.some((e) => e.role === role)) {
      // a two-column layout from a single body: split its lines
      if ((role === "left" || role === "right") && elements.some((e) => e.role === "body")) {
        const body = elements.find((e) => e.role === "body")!;
        const lines = (body.html ?? "").split(/<br\s*\/?>/i);
        const half = Math.ceil(lines.length / 2);
        elements = elements.filter((e) => e !== body);
        elements.push(textEl("left", lines.slice(0, half).join("<br>")), textEl("right", lines.slice(half).join("<br>")));
        continue;
      }
      if (role === "title" || role === "stat" || role === "quote") elements.push(textEl(role, role === "stat" ? "42%" : role === "quote" ? "“A line worth remembering.”" : "Title"));
    }
  }
  // roles this layout has no place for move into the body, or go
  if (!layout.boxes.left && elements.some((e) => e.role === "left" || e.role === "right")) {
    const parts = elements.filter((e) => e.role === "left" || e.role === "right").map((e) => e.html ?? "");
    elements = elements.filter((e) => e.role !== "left" && e.role !== "right");
    if (layout.boxes.body) elements.push(textEl("body", parts.filter(Boolean).join("<br>")));
  }
  const placed = elements.map((e) => {
    const box = e.role ? layout.boxes[e.role] : undefined;
    if (!box) return e;
    return {
      ...e,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      ...(e.kind === "text" ? { size: box.size, align: box.align ?? "left", valign: box.valign ?? "top", weight: box.weight ?? 400, color: e.role === "stat" ? p.accent : e.role === "caption" || e.role === "subtitle" ? p.muted : undefined, font: e.role === "title" || e.role === "stat" || e.role === "quote" ? ("head" as const) : ("body" as const) } : {}),
    };
  });
  let out = placed;
  if (layout.id === "timeline") out = timeline(out, p);
  // decoration a layout brings (a quote mark, a divider) is redrawn each time
  out = out.filter((e) => !e.id.startsWith("deco"));
  if (layout.id === "quote") out.unshift({ id: `deco${newId(5)}`, kind: "text", x: 110, y: 40, w: 200, h: 180, html: "“", size: 220, color: p.accent, font: "head", weight: 700 });
  if (layout.id === "section") out.unshift({ id: `deco${newId(5)}`, kind: "shape", shape: "rect", x: 120, y: 250, w: 96, h: 8, fill: p.accent, radius: 4 });
  if (layout.id === "comparison") out.unshift({ id: `deco${newId(5)}`, kind: "shape", shape: "line", x: 638, y: 180, w: 4, h: 460, fill: p.muted, opacity: 0.4 });
  return { ...slide, layout: layout.id, elements: out };
}

/** a timeline: the slide's items spread along a line */
function timeline(els: SlideElement[], p: Palette): SlideElement[] {
  const items = els.filter((e) => e.role === "item");
  const rest = els.filter((e) => e.role !== "item" && !(e.kind === "shape" && e.group === "timeline"));
  const n = Math.max(1, items.length);
  const span = 1120 / n;
  const line: SlideElement = { id: `deco${newId(5)}`, kind: "shape", shape: "rect", x: 80, y: 388, w: 1120, h: 4, fill: p.muted, opacity: 0.5, group: "timeline" };
  const dots = items.map((_, i): SlideElement => ({ id: `deco${newId(5)}`, kind: "shape", shape: "ellipse", x: 80 + span * i + span / 2 - 14, y: 376, w: 28, h: 28, fill: p.accent, group: "timeline" }));
  const placed = items.map((e, i) => ({ ...e, x: 80 + span * i + 10, y: i % 2 ? 420 : 200, w: span - 20, h: 160, size: 22, align: "center" as const, valign: (i % 2 ? "top" : "bottom") as "top" | "bottom" }));
  return [...rest, line, ...dots, ...placed];
}

/* ---------------- making slides from an outline ---------------- */

export interface SlideSpec {
  layout?: string;
  title?: string;
  subtitle?: string;
  /** lines; "- " is optional */
  bullets?: string[];
  body?: string;
  left?: string[];
  right?: string[];
  leftTitle?: string;
  rightTitle?: string;
  stat?: string;
  caption?: string;
  quote?: string;
  image?: string;
  icon?: string;
  items?: string[];
  chart?: ChartData;
  code?: string;
  notes?: string;
  transition?: Slide["transition"];
}

const lines = (xs: string[] | undefined) => (xs ?? []).map((x) => `• ${escapeHtml(x.replace(/^\s*[-*•]\s*/, ""))}`).join("<br>");
const withHead = (head: string | undefined, xs: string[] | undefined) => `${head ? `<b>${escapeHtml(head)}</b><br>` : ""}${lines(xs)}`;
const rich = (s: string) =>
  escapeHtml(s)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\n/g, "<br>");

export function slideFrom(spec: SlideSpec, p: Palette): Slide {
  const layout =
    spec.layout && LAYOUTS.some((l) => l.id === spec.layout)
      ? spec.layout
      : spec.stat
        ? "stat"
        : spec.quote
          ? "quote"
          : spec.items?.length
            ? "timeline"
            : spec.left || spec.right
              ? "two"
              : spec.image
                ? "image"
                : spec.bullets?.length || spec.body || spec.chart || spec.code
                  ? "content"
                  : "title";
  const els: SlideElement[] = [];
  if (spec.title) els.push(textEl("title", rich(spec.title)));
  if (spec.subtitle) els.push(textEl("subtitle", rich(spec.subtitle)));
  if (spec.stat) els.push(textEl("stat", rich(spec.stat)));
  if (spec.quote) els.push(textEl("quote", rich(spec.quote)));
  if (spec.caption) els.push(textEl("caption", rich(spec.caption)));
  if (spec.left || spec.leftTitle) els.push(textEl("left", withHead(spec.leftTitle, spec.left)));
  if (spec.right || spec.rightTitle) els.push(textEl("right", withHead(spec.rightTitle, spec.right)));
  if (spec.items) for (const it of spec.items) els.push(textEl("item", rich(it)));
  if (spec.image) els.push({ id: newId(), kind: "image", role: "image", x: 0, y: 0, w: 10, h: 10, src: spec.image, fit: "cover", radius: 18 });
  const visual = spec.chart || spec.code;
  if (spec.bullets?.length || spec.body) {
    const html = [spec.body ? rich(spec.body) : "", lines(spec.bullets)].filter(Boolean).join("<br>");
    els.push(textEl("body", html));
  }
  let slide = applyLayout({ id: newId(), layout, elements: els, notes: spec.notes, transition: spec.transition }, layout, p);
  // a chart or code next to (or instead of) the text
  if (visual) {
    const body = slide.elements.find((e) => e.role === "body");
    const box = body ? { x: 660, y: 190, w: 540, h: 460 } : { x: 80, y: 190, w: 1120, h: 460 };
    if (body) slide = { ...slide, elements: slide.elements.map((e) => (e === body ? { ...e, w: 540 } : e)) };
    slide.elements.push(
      spec.chart
        ? { id: newId(), kind: "chart", ...box, chart: spec.chart }
        : { id: newId(), kind: "code", ...box, code: spec.code, lang: "", size: 18, fill: p.surface, radius: 14, font: "mono" }
    );
  }
  if (spec.icon && ICONS[spec.icon]) {
    const t = slide.elements.find((e) => e.role === "title");
    slide.elements.push({ id: newId(), kind: "icon", icon: spec.icon, x: t ? Math.max(20, t.x) : 80, y: t ? Math.max(10, t.y - 70) : 60, w: 64, h: 64, color: p.accent });
  }
  return slide;
}

/* ---------------- icons ---------------- */

/** 24 × 24 stroke icons for slides */
export const ICONS: Record<string, string> = {
  spark: "M13 2 4.5 14H11l-1 8 8.5-12H12l1-8z",
  rocket: "M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 11a12 12 0 0 1 11-8 12 12 0 0 1-8 11l-3-3zM9 11l-4-1 2-3h4M13 15l1 4 3-2v-4",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 3.5a4 4 0 0 1 0 7.5M22 21c0-3-1.5-5-4-5.6",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  bulb: "M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V16h8v-1.3A7 7 0 0 0 12 2z",
  check: "M20 6 9 17l-5-5",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  heart: "M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8z",
  star: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  money: "M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  cart: "M9 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM20 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6",
  code: "m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14",
  cloud: "M18 10h-1.3A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z",
  lock: "M5 11h14v11H5zM8 11V7a4 4 0 0 1 8 0v4",
  mail: "M4 4h16v16H4zM22 6l-10 7L2 6",
  calendar: "M3 4h18v18H3zM16 2v4M8 2v4M3 10h18",
  flag: "M4 22V4M4 4h13l-2 4 2 4H4",
  leaf: "M11 20A7 7 0 0 1 4 13c0-6 7-10 16-10 0 9-4 16-10 16M4 21c3-6 7-9 11-11",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  bolt: "M13 2 3 14h9l-1 8 10-12h-9l1-8z",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5v15zM6.5 17A2.5 2.5 0 0 0 4 19.5 2.5 2.5 0 0 0 6.5 22H20v-5",
  compass: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM16.2 7.8l-2.1 6.3-6.3 2.1 2.1-6.3z",
  layers: "M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5",
  message: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
  phone: "M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3",
  arrow: "M5 12h14M13 6l6 6-6 6",
  puzzle: "M10 3h4v3a2 2 0 1 0 4 0V3h3v7h-3a2 2 0 1 0 0 4h3v7h-7v-3a2 2 0 1 0-4 0v3H3v-7h3a2 2 0 1 0 0-4H3V3h7z",
  trophy: "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
};

/** an icon name close to what was asked for */
export function iconFor(word: string): string {
  const w = word.toLowerCase();
  if (ICONS[w]) return w;
  const alias: Record<string, string> = {
    growth: "trend", revenue: "money", sales: "cart", team: "users", people: "users", customers: "users", idea: "bulb", ideas: "bulb", goal: "target", goals: "target",
    security: "shield", privacy: "lock", world: "globe", global: "globe", time: "clock", schedule: "calendar", launch: "rocket", speed: "bolt", fast: "bolt", performance: "bolt",
    data: "chart", analytics: "chart", love: "heart", favorite: "star", quality: "star", engineering: "code", developer: "code", tech: "code", settings: "gear", process: "gear",
    learn: "book", learning: "book", education: "book", direction: "compass", strategy: "compass", stack: "layers", platform: "layers", chat: "message", feedback: "message",
    mobile: "phone", research: "search", next: "arrow", integration: "puzzle", win: "trophy", award: "trophy", energy: "sun", sustainability: "leaf", green: "leaf", email: "mail", milestone: "flag",
  };
  for (const [k, v] of Object.entries(alias)) if (w.includes(k)) return v;
  for (const k of Object.keys(ICONS)) if (w.includes(k)) return k;
  return "spark";
}

export function newDeck(theme = "ember"): DeckData {
  const t = THEMES.find((x) => x.id === theme) ?? THEMES[0];
  return { theme: t.id, slides: [slideFrom({ layout: "title", title: "Untitled presentation", subtitle: "Click to add a subtitle" }, t.palette)] };
}
