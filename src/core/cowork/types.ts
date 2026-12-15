/* Spark Cowork: documents, presentations, spreadsheets, animations, mail and whiteboards. Plain
   data, so that it can be stored, synced, undone and edited by the AI in the same way. */

export type CoworkKind = "doc" | "slides" | "sheet" | "motion" | "mail" | "canvas";

export const KINDS: CoworkKind[] = ["doc", "slides", "sheet", "motion", "mail", "canvas"];
export const KIND_NAME: Record<CoworkKind, string> = { doc: "Spark Docs", slides: "Spark Slides", sheet: "Spark Sheets", motion: "Spark Motion", mail: "Spark SpeedMail", canvas: "Spark Canvas" };
export const KIND_NOUN: Record<CoworkKind, string> = { doc: "document", slides: "presentation", sheet: "spreadsheet", motion: "animation", mail: "mailbox", canvas: "whiteboard" };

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

export type CoworkFile = CoworkMeta &
  (
    | { kind: "doc"; data: DocData }
    | { kind: "slides"; data: DeckData }
    | { kind: "sheet"; data: BookData }
    | { kind: "motion"; data: MotionData }
    | { kind: "mail"; data: MailData }
    | { kind: "canvas"; data: CanvasData }
  );
export type CoworkData = DocData | DeckData | BookData | MotionData | MailData | CanvasData;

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
  /** a Spark Sheet, or a Spark Motion animation (played live) */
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

/* ---------------- Spark Motion ---------------- */

export type Ease = "linear" | "in" | "out" | "inOut" | "spring" | "bounce";
export type MotionShape = "rect" | "ellipse" | "triangle" | "star" | "arrow" | "line" | "path" | "text" | "badge" | "counter" | "bars" | "marker" | "group";
/** what can change over time */
export type MotionProp = "x" | "y" | "w" | "h" | "rot" | "scale" | "opacity" | "fill" | "stroke" | "path" | "draw" | "value";

export interface Keyframe {
  /** ms from the start */
  t: number;
  v: number | string;
  /** how it moves from this key to the next */
  ease?: Ease;
}

export interface MotionLayer {
  id: string;
  name: string;
  shape: MotionShape;
  /** a group it sits in */
  parent?: string;
  hidden?: boolean;
  locked?: boolean;
  /** centre, size and turn in a w × h stage */
  x: number;
  y: number;
  w: number;
  h: number;
  rot?: number;
  scale?: number;
  opacity?: number;
  fill?: string;
  /** a second colour makes the fill a gradient */
  fill2?: string;
  stroke?: string;
  strokeW?: number;
  radius?: number;
  shadow?: number;
  glow?: number;
  /** text, badge */
  text?: string;
  size?: number;
  weight?: number;
  font?: "head" | "body" | "mono";
  color?: string;
  /** kinetic type: letters, words or lines come in one after another */
  reveal?: "none" | "letters" | "words" | "lines";
  /** path: SVG path data in the layer's own w × h box */
  d?: string;
  /** counter */
  from?: number;
  to?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  /** bars: values, grown by "draw" */
  values?: number[];
  labels?: string[];
  /** animated values over time */
  tracks?: Partial<Record<MotionProp, Keyframe[]>>;
}

export interface MotionData {
  w: number;
  h: number;
  fps: number;
  /** ms */
  duration: number;
  bg: string;
  loop?: boolean;
  layers: MotionLayer[];
}

/* ---------------- Spark SpeedMail ---------------- */

export interface MailAddress {
  name?: string;
  email: string;
}

export interface MailAttachment {
  name: string;
  /** a Spark Cowork file, sent as an export */
  file?: string;
  size?: number;
  type?: string;
}

export interface MailMessage {
  id: string;
  from: MailAddress;
  to: MailAddress[];
  cc?: MailAddress[];
  at: number;
  subject: string;
  /** small HTML: b, i, u, a, br, lists */
  html: string;
  attachments?: MailAttachment[];
  /** where it came from, for replies */
  messageId?: string;
}

export type MailBox = "inbox" | "sent" | "drafts" | "archive" | "trash";

export interface MailThread {
  id: string;
  subject: string;
  box: MailBox;
  labels: string[];
  starred?: boolean;
  unread?: boolean;
  messages: MailMessage[];
  /** the id of this thread in Gmail, when it came from there */
  remote?: string;
}

export interface MailDraftData {
  id: string;
  to: MailAddress[];
  cc?: MailAddress[];
  subject: string;
  html: string;
  attachments?: MailAttachment[];
  /** a thread it answers */
  thread?: string;
  at: number;
  /** written by Spark: wait for the user's read before sending */
  by?: "you" | "spark";
}

export interface MailContact {
  id: string;
  name: string;
  email: string;
  company?: string;
  notes?: string;
  starred?: boolean;
}

export interface MailData {
  /** the address this mailbox writes from */
  me: MailAddress;
  /** where real mail comes from: Spark Mail on its own, or a Gmail / IMAP account set up on this computer */
  source: "spark" | "gmail" | "imap";
  threads: MailThread[];
  drafts: MailDraftData[];
  contacts: MailContact[];
  labels: string[];
  signature?: string;
}

/* ---------------- Spark Canvas ---------------- */

export type CanvasItemKind = "sticky" | "card" | "shape" | "text" | "frame" | "image" | "pen";

export interface CanvasItem {
  id: string;
  kind: CanvasItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** sticky and card colour, shape fill, pen colour */
  color?: string;
  /** small HTML (sticky, card, text, shape label); the title of a frame */
  text?: string;
  /** card: a heading over the text */
  title?: string;
  shape?: "rect" | "round" | "ellipse" | "diamond" | "triangle" | "cylinder" | "hexagon";
  size?: number;
  /** pen: points relative to x, y */
  points?: number[];
  penW?: number;
  highlighter?: boolean;
  src?: string;
  /** stacking */
  z?: number;
  locked?: boolean;
}

export interface CanvasLink {
  id: string;
  from: string;
  to: string;
  label?: string;
  style?: "arrow" | "line" | "dashed" | "both";
  /** elbows that go around things, or a straight line */
  route?: "auto" | "straight" | "curve";
  color?: string;
}

export interface CanvasData {
  items: CanvasItem[];
  links: CanvasLink[];
  bg?: "dots" | "grid" | "none";
  /** where the user last looked */
  view?: { x: number; y: number; zoom: number };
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
