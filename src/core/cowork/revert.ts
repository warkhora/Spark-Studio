/* Undoing one step of the action feed: what that step changed goes back, as long as nobody
   changed it again since. Edits made after it, to other blocks, slides or cells, stay. */

import type { BookData, CanvasData, CoworkData, CoworkKind, DeckData, DocData, MailData, MotionData, Sheet } from "./types";

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** a list of things with ids */
function revertList<T extends { id: string }>(cur: T[], before: T[], after: T[], inner?: (c: T, b: T, a: T) => T): { list: T[]; kept: number } {
  const B = new Map(before.map((x) => [x.id, x]));
  const A = new Map(after.map((x) => [x.id, x]));
  let kept = 0;
  let list: T[] = [];
  for (const c of cur) {
    const b = B.get(c.id);
    const a = A.get(c.id);
    if (!a) {
      list.push(c);
      continue;
    }
    // added by the step: goes, unless it was changed since
    if (!b) {
      if (same(c, a)) continue;
      kept++;
      list.push(c);
      continue;
    }
    if (same(a, b)) list.push(c);
    else if (same(c, a)) list.push(b);
    else if (inner) list.push(inner(c, b, a));
    else {
      kept++;
      list.push(c);
    }
  }
  // removed by the step: comes back where it was
  const here = new Set(list.map((x) => x.id));
  before.forEach((b, i) => {
    if (A.has(b.id) || here.has(b.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = list.findIndex((x) => x.id === before[j].id);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    list = [...list.slice(0, at), b, ...list.slice(at)];
    here.add(b.id);
  });
  return { list, kept };
}

function revertRecord<T>(cur: Record<string, T>, before: Record<string, T>, after: Record<string, T>): { rec: Record<string, T>; kept: number } {
  const rec = { ...cur };
  let kept = 0;
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[k], after[k])) continue;
    if (!same(cur[k], after[k])) {
      kept++;
      continue;
    }
    if (before[k] === undefined) delete rec[k];
    else rec[k] = before[k];
  }
  return { rec, kept };
}

function field<T extends object, K extends keyof T>(out: T, cur: T, before: T, after: T, k: K): number {
  if (same(before[k], after[k])) return 0;
  if (!same(cur[k], after[k])) return 1;
  out[k] = before[k];
  return 0;
}

/** the file with one step taken back; `kept` counts what changed again since and so stayed */
export function revertStep(kind: CoworkKind, cur: CoworkData, before: CoworkData, after: CoworkData): { data: CoworkData; kept: number } {
  if (kind === "doc") {
    const c = cur as DocData;
    const b = before as DocData;
    const a = after as DocData;
    const blocks = revertList(c.blocks, b.blocks, a.blocks);
    const comments = revertList(c.comments, b.comments, a.comments);
    const suggestions = revertList(c.suggestions, b.suggestions, a.suggestions);
    const out: DocData = { ...c, blocks: blocks.list, comments: comments.list, suggestions: suggestions.list };
    let kept = blocks.kept + comments.kept + suggestions.kept;
    for (const k of ["header", "footer", "pageNumbers"] as const) kept += field(out, c, b, a, k);
    return { data: out, kept };
  }
  if (kind === "slides") {
    const c = cur as DeckData;
    const b = before as DeckData;
    const a = after as DeckData;
    const slides = revertList(c.slides, b.slides, a.slides, (cs, bs, as) => {
      // one slide changed on both sides: element by element
      const els = revertList(cs.elements, bs.elements, as.elements);
      const out = { ...cs, elements: els.list };
      for (const k of ["layout", "bg", "transition", "speed", "notes", "hidden"] as const) field(out, cs, bs, as, k);
      return out;
    });
    const out: DeckData = { ...c, slides: slides.list };
    let kept = slides.kept;
    kept += field(out, c, b, a, "theme") + field(out, c, b, a, "palette");
    return { data: out, kept };
  }
  if (kind === "motion") {
    const c = cur as MotionData;
    const b = before as MotionData;
    const a = after as MotionData;
    const layers = revertList(c.layers, b.layers, a.layers);
    const out: MotionData = { ...c, layers: layers.list };
    let kept = layers.kept;
    for (const k of ["w", "h", "fps", "duration", "bg", "loop"] as const) kept += field(out, c, b, a, k);
    return { data: out, kept };
  }
  if (kind === "mail") {
    const c = cur as MailData;
    const b = before as MailData;
    const a = after as MailData;
    const threads = revertList(c.threads, b.threads, a.threads);
    const drafts = revertList(c.drafts, b.drafts, a.drafts);
    const contacts = revertList(c.contacts, b.contacts, a.contacts);
    const out: MailData = { ...c, threads: threads.list, drafts: drafts.list, contacts: contacts.list };
    let kept = threads.kept + drafts.kept + contacts.kept;
    for (const k of ["labels", "signature", "me", "source"] as const) kept += field(out, c, b, a, k);
    return { data: out, kept };
  }
  if (kind === "canvas") {
    const c = cur as CanvasData;
    const b = before as CanvasData;
    const a = after as CanvasData;
    const items = revertList(c.items, b.items, a.items);
    const links = revertList(c.links, b.links, a.links);
    const out: CanvasData = { ...c, items: items.list, links: links.list };
    const kept = items.kept + links.kept + field(out, c, b, a, "bg");
    return { data: out, kept };
  }
  const c = cur as BookData;
  const b = before as BookData;
  const a = after as BookData;
  let kept = 0;
  const sheets = revertList(c.sheets, b.sheets, a.sheets, (cs, bs, as) => {
    const cells = revertRecord(cs.cells, bs.cells, as.cells);
    const charts = revertList(cs.charts ?? [], bs.charts ?? [], as.charts ?? []);
    const cond = revertList(cs.cond ?? [], bs.cond ?? [], as.cond ?? []);
    kept += cells.kept + charts.kept + cond.kept;
    const out: Sheet = { ...cs, cells: cells.rec, charts: charts.list, cond: cond.list };
    for (const k of ["name", "rows", "cols", "colW", "freeze", "filters"] as const) kept += field(out, cs, bs, as, k);
    return out;
  });
  return { data: { ...c, sheets: sheets.list }, kept: kept + sheets.kept };
}

/* ---------------- what changed between two versions (version history) ---------------- */

export interface DiffLine {
  op: "same" | "add" | "del";
  text: string;
}

/** a line diff (LCS), for comparing versions */
export function diffLines(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) return [...a.map((text) => ({ op: "del" as const, text })), ...b.map((text) => ({ op: "add" as const, text }))];
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "del", text: a[i++] });
    else out.push({ op: "add", text: b[j++] });
  }
  while (i < n) out.push({ op: "del", text: a[i++] });
  while (j < m) out.push({ op: "add", text: b[j++] });
  return out;
}

/** a word diff inside one passage: [kept, removed, added] runs */
export function diffWords(a: string, b: string): DiffLine[] {
  const split = (s: string) => s.match(/\s+|[^\s]+/g) ?? [];
  const merged: DiffLine[] = [];
  for (const d of diffLines(split(a), split(b))) {
    const last = merged[merged.length - 1];
    if (last && last.op === d.op) last.text += d.text;
    else merged.push({ ...d });
  }
  return merged;
}
