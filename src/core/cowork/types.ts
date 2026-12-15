/* Spark Cowork: documents, presentations and spreadsheets. Plain data, so that it can be stored,
   synced, undone and edited by the AI in the same way. */

export type CoworkKind = "doc" | "slides" | "sheet";

export const KIND_NAME: Record<CoworkKind, string> = { doc: "Spark Docs", slides: "Spark Slides", sheet: "Spark Sheets" };
export const KIND_NOUN: Record<CoworkKind, string> = { doc: "document", slides: "presentation", sheet: "spreadsheet" };

export interface CoworkFolder {
  id: string;
  name: string;
  parent: string | null;
  createdAt: number;
}

export interface CoworkMeta {
  id: string;
  kind: CoworkKind;
  title: string;
  folder: string | null;
  tags: string[];
  starred?: boolean;
  /** in the trash */
  trashed?: boolean;
  createdAt: number;
  updatedAt: number;
  openedAt?: number;
}

export type CoworkFile = CoworkMeta & ({ kind: "doc"; data: DocData } | { kind: "slides"; data: DeckData } | { kind: "sheet"; data: BookData });
export type CoworkData = DocData | DeckData | BookData;

/* ---------------- Spark Docs ---------------- */

export type BlockType =
  | "p"
  | "h1"
  | "h2"
  | "h3"
  | "bullet"
  | "number"
  | "todo"
  | "quote"
  | "callout"
  | "code"
  | "toggle"
  | "columns"
  | "table"
  | "image"
  | "divider"
  | "pagebreak"
  | "embed";

export interface Embed {
  /** a Spark Sheet */
  file: string;
  sheet?: string;
  /** one of its charts… */
  chart?: string;
  /** …or a range, shown as a table */
  range?: string;
}

export interface DocBlock {
  id: string;
  type: BlockType;
  /** the text, as a small set of HTML: b, i, u, s, code, a, mark, br */
  html?: string;
  /** lists */
  indent?: number;
  checked?: boolean;
  /** callout */
  tone?: "info" | "warning" | "tip";
  /** code */
  text?: string;
  lang?: string;
  /** toggle: html is the summary */
  body?: string;
  open?: boolean;
  /** columns: the HTML of each */
  cols?: string[];
  /** table: cells as HTML; the first row may be a header */
  rows?: string[][];
  header?: boolean;
  /** "row,col" → colour */
  shade?: Record<string, string>;
  /** image */
  src?: string;
  alt?: string;
  width?: number;
  embed?: Embed;
}

export interface DocComment {
  id: string;
  block: string;
  quote?: string;
  text: string;
  by: "you" | "spark";
  at: number;
  resolved?: boolean;
  replies?: { by: "you" | "spark"; text: string; at: number }[];
}

/** a change that waits for a yes: `find` in the block's text becomes `replace` (the whole block when find is empty) */
export interface Suggestion {
  id: string;
  block: string;
  find: string;
  replace: string;
  note?: string;
  by: "you" | "spark";
  at: number;
}

export interface DocData {
  blocks: DocBlock[];
  comments: DocComment[];
  suggestions: Suggestion[];
  header?: string;
  footer?: string;
  pageNumbers?: boolean;
}

/* ---------------- Spark Slides ---------------- */

export type ElementKind = "text" | "shape" | "image" | "icon" | "chart" | "code" | "embed";
export type ShapeKind = "rect" | "round" | "ellipse" | "triangle" | "diamond" | "arrow" | "line" | "star";
export type Transition = "none" | "fade" | "slide" | "zoom" | "flip" | "morph";
export type Entrance = "none" | "fade" | "fly" | "scale" | "stagger";
export type Emphasis = "none" | "pulse" | "wiggle" | "glow";
export type Role = "title" | "subtitle" | "body" | "image" | "stat" | "caption" | "quote" | "left" | "right" | "item";

export interface ChartData {
  type: ChartType;
  labels: string[];
  series: { name: string; values: number[] }[];
  stacked?: boolean;
}

export interface SlideElement {
  id: string;
  kind: ElementKind;
  /** what it is on the slide, so that a layout knows where it goes */
  role?: Role;
  /** in a 1280 × 720 slide */
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  group?: string;
  opacity?: number;
  shadow?: boolean;
  border?: { w: number; color: string };
  radius?: number;
  /** text, shapes */
  html?: string;
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
  valign?: "top" | "middle" | "bottom";
  weight?: number;
  font?: "head" | "body" | "mono";
  fill?: string;
  shape?: ShapeKind;
  src?: string;
  fit?: "cover" | "contain";
  icon?: string;
  chart?: ChartData;
  code?: string;
  lang?: string;
  embed?: Embed;
  anim?: { in?: Entrance; emphasis?: Emphasis; delay?: number; duration?: number; order?: number };
  /** the element it continues on the next slide (Morph) */
  morph?: string;
}

export interface Slide {
  id: string;
  layout?: string;
  bg?: string;
  transition?: Transition;
  /** ms */
  speed?: number;
  notes?: string;
  hidden?: boolean;
  elements: SlideElement[];
}

export interface Palette {
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  accent: string;
  accent2: string;
  head: string;
  body: string;
}

export interface DeckData {
  theme: string;
  /** colours of its own, over the theme's */
  palette?: Partial<Palette>;
  slides: Slide[];
}

/* ---------------- Spark Sheets ---------------- */

export type ChartType = "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";

export interface NumberFormat {
  type: "auto" | "number" | "currency" | "percent" | "date" | "text";
  dp?: number;
  currency?: string;
}

export interface CellStyle {
  b?: boolean;
  i?: boolean;
  u?: boolean;
  color?: string;
  bg?: string;
  align?: "left" | "center" | "right";
}

export interface Cell {
  /** what was typed: "12", "Hello", "=SUM(A1:A3)" */
  v: string;
  f?: NumberFormat;
  s?: CellStyle;
}

export interface CondRule {
  id: string;
  range: string;
  op: ">" | "<" | ">=" | "<=" | "=" | "!=" | "between" | "contains" | "empty" | "notEmpty" | "scale";
  value?: string;
  value2?: string;
  style: { bg?: string; color?: string; b?: boolean };
}

export interface SheetChart {
  id: string;
  type: ChartType;
  range: string;
  title?: string;
  stacked?: boolean;
  /** where it floats over the grid, in pixels */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Sheet {
  id: string;
  name: string;
  /** "A1" → cell */
  cells: Record<string, Cell>;
  rows: number;
  cols: number;
  colW?: Record<number, number>;
  freeze?: { rows: number; cols: number };
  cond?: CondRule[];
  charts?: SheetChart[];
  /** column → values that are hidden */
  filters?: Record<number, string[]>;
}

export interface BookData {
  sheets: Sheet[];
}

/* ---------------- helpers ---------------- */

export const newId = (n = 10): string => {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  const r = crypto.getRandomValues(new Uint8Array(n));
  for (const x of r) s += a[x % a.length];
  return s;
};

/** the text of a bit of HTML */
export function textOf(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n+$/, "");
}

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** plain text with **bold**, *italic*, `code` and [links](…) → the HTML a block keeps */
export function inlineHtml(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(((?:https?:|mailto:|cowork:)[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\n/g, "<br>");
}

const ALLOWED = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "CODE", "A", "MARK", "BR", "SPAN", "SUB", "SUP"]);

/** what a pasted or typed block may hold. Runs in the browser. */
export function cleanHtml(html: string): string {
  if (typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement;
  const walk = (el: Element) => {
    for (const c of [...el.children]) {
      walk(c);
      if (!ALLOWED.has(c.tagName)) {
        // block elements become line breaks, everything else just its content
        const blocky = /^(P|DIV|LI|H\d|TR|BLOCKQUOTE|PRE)$/.test(c.tagName);
        const frag = doc.createDocumentFragment();
        while (c.firstChild) frag.appendChild(c.firstChild);
        if (blocky && c.nextSibling) frag.appendChild(doc.createElement("br"));
        c.replaceWith(frag);
        continue;
      }
      for (const a of [...c.attributes]) {
        const keep = (c.tagName === "A" && a.name === "href" && /^(https?:|mailto:|cowork:|#)/i.test(a.value)) || (c.tagName === "SPAN" && a.name === "style" && /^color:\s*[#\w(),.\s%]+;?$/i.test(a.value)) || (c.tagName === "MARK" && a.name === "data-c");
        if (!keep) c.removeAttribute(a.name);
      }
    }
  };
  walk(root);
  return root.innerHTML.replace(/(<br>)+$/, "");
}

/** words, characters and minutes to read */
export function countWords(text: string): { words: number; chars: number; minutes: number } {
  const words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
  return { words, chars: text.replace(/\s/g, "").length, minutes: Math.max(words ? 1 : 0, Math.round(words / 220)) };
}
