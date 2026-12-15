/* What the "/" menu and "Turn into" can make. */

import { newId, type BlockType, type DocBlock } from "@/core/cowork/types";

export interface BlockKind {
  id: string;
  label: string;
  hint: string;
  keys: string;
  make(): Partial<DocBlock> & { type: BlockType };
  /** can an existing text block simply become this? */
  turn?: boolean;
}

export const KINDS: BlockKind[] = [
  { id: "p", label: "Text", hint: "A plain paragraph", keys: "text paragraph p", make: () => ({ type: "p" }), turn: true },
  { id: "h1", label: "Heading 1", hint: "A big section title", keys: "h1 heading title #", make: () => ({ type: "h1" }), turn: true },
  { id: "h2", label: "Heading 2", hint: "A section", keys: "h2 heading subtitle ##", make: () => ({ type: "h2" }), turn: true },
  { id: "h3", label: "Heading 3", hint: "A small heading", keys: "h3 heading ###", make: () => ({ type: "h3" }), turn: true },
  { id: "bullet", label: "Bulleted list", hint: "• Points", keys: "bullet list ul unordered -", make: () => ({ type: "bullet" }), turn: true },
  { id: "number", label: "Numbered list", hint: "1. Steps", keys: "number numbered list ol ordered 1.", make: () => ({ type: "number" }), turn: true },
  { id: "todo", label: "Checklist", hint: "Things to tick off", keys: "todo check checklist task []", make: () => ({ type: "todo", checked: false }), turn: true },
  { id: "quote", label: "Quote", hint: "Someone's words", keys: "quote blockquote >", make: () => ({ type: "quote" }), turn: true },
  { id: "info", label: "Info callout", hint: "A note that stands out", keys: "callout info note banner", make: () => ({ type: "callout", tone: "info" }), turn: true },
  { id: "tip", label: "Tip callout", hint: "Good advice", keys: "callout tip hint idea", make: () => ({ type: "callout", tone: "tip" }), turn: true },
  { id: "warning", label: "Warning callout", hint: "Something to watch out for", keys: "callout warning caution danger alert", make: () => ({ type: "callout", tone: "warning" }), turn: true },
  { id: "toggle", label: "Toggle", hint: "Hide details until clicked", keys: "toggle collapse collapsible details accordion", make: () => ({ type: "toggle", open: true, body: "" }), turn: true },
  { id: "code", label: "Code", hint: "With syntax colours", keys: "code snippet pre ```", make: () => ({ type: "code", text: "", lang: "js" }) },
  { id: "table", label: "Table", hint: "Rows and columns", keys: "table grid rows columns", make: () => ({ type: "table", header: true, rows: [["", "", ""], ["", "", ""], ["", "", ""]] }) },
  { id: "columns", label: "Two columns", hint: "Side by side", keys: "columns layout two side", make: () => ({ type: "columns", cols: ["", ""] }) },
  { id: "columns3", label: "Three columns", hint: "Three side by side", keys: "columns layout three", make: () => ({ type: "columns", cols: ["", "", ""] }) },
  { id: "image", label: "Image", hint: "Upload or link a picture", keys: "image picture photo img", make: () => ({ type: "image", src: "", width: 100 }) },
  { id: "embed", label: "Sheet chart or table", hint: "Live from Spark Sheets", keys: "embed sheet chart spreadsheet table live", make: () => ({ type: "embed" }) },
  { id: "divider", label: "Divider", hint: "A line across", keys: "divider hr line separator ---", make: () => ({ type: "divider" }) },
  { id: "pagebreak", label: "Page break", hint: "Start a new page when printed", keys: "page break new page", make: () => ({ type: "pagebreak" }) },
];

export function matchKinds(q: string): BlockKind[] {
  const s = q.trim().toLowerCase();
  if (!s) return KINDS;
  return KINDS.filter((k) => k.label.toLowerCase().includes(s) || k.keys.split(" ").some((w) => w.startsWith(s)));
}

/** a fresh block of a kind, keeping the text when it can */
export function blockOf(kind: BlockKind, from?: DocBlock): DocBlock {
  const made = kind.make();
  return { id: from?.id ?? newId(), html: kind.turn ? (from?.html ?? "") : undefined, ...made };
}
