/* Spark Sheets helpers: the used range, charts from a range, conditional formats, sorting,
   CSV, and a quick analysis for the AI. */

import { addr, CellError, colName, compute, formatValue, guessFormat, parseAddr, parseRange, shiftFormula, type Range, type Value } from "./formula";
import type { BookData, Cell, ChartData, ChartType, CondRule, Sheet } from "./types";

export function usedRange(s: Sheet): Range {
  let r2 = 0;
  let c2 = 0;
  let any = false;
  for (const k of Object.keys(s.cells)) {
    if (!s.cells[k]?.v) continue;
    const p = parseAddr(k);
    if (!p) continue;
    any = true;
    r2 = Math.max(r2, p.r);
    c2 = Math.max(c2, p.c);
  }
  return any ? { r1: 0, c1: 0, r2, c2 } : { r1: 0, c1: 0, r2: 0, c2: 0 };
}

export const sheetByName = (book: BookData, ref?: string): Sheet | undefined =>
  !ref ? book.sheets[0] : (book.sheets.find((s) => s.id === ref) ?? book.sheets.find((s) => s.name.toLowerCase() === ref.trim().toLowerCase()) ?? (Number.isInteger(Number(ref)) ? book.sheets[Number(ref) - 1] : undefined));

/** what a cell shows */
export function display(book: BookData, s: Sheet, r: number, c: number): string {
  const cell = s.cells[addr(r, c)];
  if (!cell) return "";
  return formatValue(compute(book).get(s.id, r, c), cell.f ?? guessFormat(cell.v));
}

/* ---------------- charts ---------------- */

const isNum = (v: Value) => typeof v === "number";
const label = (v: Value) => (v === null ? "" : v instanceof CellError ? v.code : typeof v === "number" ? formatValue(v) : String(v));

/** a range → labels and series: a header row and a label column are found by themselves */
export function chartFromValues(values: Value[][], type: ChartType, colStart = 0): ChartData {
  if (!values.length) return { type, labels: [], series: [] };
  const header = values.length > 1 && values[0].some((v) => typeof v === "string") && values.slice(1).some((r) => r.some(isNum));
  const body = header ? values.slice(1) : values;
  const labelCol = body.length > 0 && body.every((r) => !isNum(r[0]) && r[0] !== null) && (values[0]?.length ?? 0) > 1;
  const names = (header ? values[0] : values[0].map(() => null)).map((v, i) => (v === null || v === "" ? colName(colStart + i) : label(v)));
  const from = labelCol ? 1 : 0;
  let labels = body.map((r, i) => (labelCol ? label(r[0]) : String(i + 1)));
  let series = names.slice(from).map((name, j) => ({ name, values: body.map((r) => (isNum(r[j + from]) ? (r[j + from] as number) : 0)) }));
  // one row of numbers across: its columns are the slices
  if (body.length === 1 && series.length > 1) {
    labels = series.map((s) => s.name);
    series = [{ name: labelCol ? label(body[0][0]) : "Values", values: series.map((s) => s.values[0]) }];
  }
  return { type, labels, series: series.filter((s) => s.values.length) };
}

export function chartFor(book: BookData, s: Sheet, range: string, type: ChartType): ChartData {
  const g = parseRange(range, s.rows);
  if (!g) return { type, labels: [], series: [] };
  const sheet = g.sheet ? (sheetByName(book, g.sheet) ?? s) : s;
  return chartFromValues(compute(book).range(sheet.id, { ...g, sheet: undefined }), type, g.c1);
}

/* ---------------- conditional formats ---------------- */

const within = (g: Range | null, r: number, c: number) => !!g && r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;

/** the style rules give a cell (later rules win) */
export function condStyle(book: BookData, s: Sheet, r: number, c: number): { bg?: string; color?: string; b?: boolean } | null {
  if (!s.cond?.length) return null;
  let out: { bg?: string; color?: string; b?: boolean } | null = null;
  const comp = compute(book);
  for (const rule of s.cond) {
    const g = parseRange(rule.range, s.rows);
    if (!within(g, r, c)) continue;
    const v = comp.get(s.id, r, c);
    if (rule.op === "scale") {
      if (typeof v !== "number") continue;
      const nums = comp.range(s.id, g!).flat().filter((x): x is number => typeof x === "number");
      const lo = Math.min(...nums);
      const hi = Math.max(...nums);
      const t = hi === lo ? 0.5 : (v - lo) / (hi - lo);
      // red → amber → green
      const hue = Math.round(t * 130);
      out = { ...(out ?? {}), bg: `hsl(${hue} 70% 50% / 0.28)` };
      continue;
    }
    if (test(rule, v)) out = { ...(out ?? {}), ...rule.style };
  }
  return out;
}

function test(rule: CondRule, v: Value): boolean {
  const n = typeof v === "number" ? v : null;
  const a = Number(rule.value);
  const b = Number(rule.value2);
  const text = v === null ? "" : String(v instanceof CellError ? v.code : v);
  switch (rule.op) {
    case "empty":
      return text === "";
    case "notEmpty":
      return text !== "";
    case "contains":
      return !!rule.value && text.toLowerCase().includes(rule.value.toLowerCase());
    case "=":
      return n !== null && rule.value !== undefined && !Number.isNaN(a) ? n === a : text.toLowerCase() === (rule.value ?? "").toLowerCase();
    case "!=":
      return n !== null && !Number.isNaN(a) ? n !== a : text.toLowerCase() !== (rule.value ?? "").toLowerCase();
  }
  if (n === null || Number.isNaN(a)) return false;
  switch (rule.op) {
    case ">":
      return n > a;
    case "<":
      return n < a;
    case ">=":
      return n >= a;
    case "<=":
      return n <= a;
    case "between":
      return n >= Math.min(a, b) && n <= Math.max(a, b);
  }
  return false;
}

/* ---------------- editing ---------------- */

/** rows of a range in a new order, by one column; formulas move with their rows */
export function sortRange(book: BookData, s: Sheet, g: Range, col: number, desc: boolean): Sheet {
  const comp = compute(book);
  const order = Array.from({ length: g.r2 - g.r1 + 1 }, (_, i) => g.r1 + i);
  const key = (r: number) => comp.get(s.id, r, col);
  order.sort((x, y) => {
    const a = key(x);
    const b = key(y);
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    const d = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
    return desc ? -d : d;
  });
  const cells = { ...s.cells };
  const moved: Record<string, Cell> = {};
  order.forEach((from, i) => {
    const to = g.r1 + i;
    for (let c = g.c1; c <= g.c2; c++) {
      const cell = s.cells[addr(from, c)];
      if (cell) moved[addr(to, c)] = { ...cell, v: shiftFormula(cell.v, to - from, 0) };
    }
  });
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) delete cells[addr(r, c)];
  return { ...s, cells: { ...cells, ...moved } };
}

/** typed values from a starting cell */
export function writeRows(s: Sheet, start: string, rows: (string | number | boolean | null)[][]): Sheet {
  const p = parseAddr(start) ?? { r: 0, c: 0 };
  const cells = { ...s.cells };
  rows.forEach((row, i) =>
    row.forEach((v, j) => {
      const a = addr(p.r + i, p.c + j);
      const text = v === null || v === undefined ? "" : String(v);
      if (text === "") delete cells[a];
      else cells[a] = { ...cells[a], v: text };
    })
  );
  const rowsNeeded = p.r + rows.length + 20;
  const colsNeeded = p.c + Math.max(0, ...rows.map((r) => r.length)) + 2;
  return { ...s, cells, rows: Math.max(s.rows, rowsNeeded), cols: Math.max(s.cols, Math.min(200, colsNeeded)) };
}

/* ---------------- CSV ---------------- */

export function toCsv(book: BookData, s: Sheet): string {
  const g = usedRange(s);
  const lines: string[] = [];
  for (let r = 0; r <= g.r2; r++) {
    const row: string[] = [];
    for (let c = 0; c <= g.c2; c++) {
      const t = display(book, s, r, c);
      row.push(/[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
    }
    lines.push(row.join(","));
  }
  return lines.join("\r\n");
}

export function parseCsv(text: string): string[][] {
  const sep = (() => {
    const head = text.slice(0, 2000);
    const count = (ch: string) => head.split(ch).length;
    return count("\t") > count(",") && count("\t") > count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  })();
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/* ---------------- analysis ---------------- */

export function analyze(book: BookData, s: Sheet, g: Range): string {
  const values = compute(book).range(s.id, g);
  if (!values.length) return "The range is empty.";
  const header = values.length > 1 && values[0].some((v) => typeof v === "string") && values.slice(1).some((r) => r.some(isNum));
  const body = header ? values.slice(1) : values;
  const out: string[] = [`${s.name}!${addr(g.r1, g.c1)}:${addr(g.r2, g.c2)} — ${body.length} rows`];
  const fmt = (n: number) => formatValue(Number(n.toPrecision(6)));
  for (let j = 0; j < (values[0]?.length ?? 0); j++) {
    const col = body.map((r) => r[j]);
    const nums = col.filter(isNum) as number[];
    const name = header ? label(values[0][j]) : colName(g.c1 + j);
    if (nums.length < Math.max(2, col.filter((v) => v !== null).length * 0.6)) {
      const distinct = new Set(col.filter((v) => v !== null).map(label));
      out.push(`- ${name} (${colName(g.c1 + j)}): text, ${distinct.size} different values${distinct.size <= 8 ? `: ${[...distinct].join(", ")}` : ""}`);
      continue;
    }
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = sum / nums.length;
    const sorted = [...nums].sort((a, b) => a - b);
    const median = sorted.length % 2 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    const sd = Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, nums.length - 1));
    // a straight line through the values, in row order
    const n = nums.length;
    const xm = (n - 1) / 2;
    let sxy = 0;
    let sxx = 0;
    nums.forEach((y, x) => {
      sxy += (x - xm) * (y - mean);
      sxx += (x - xm) ** 2;
    });
    const slope = sxx ? sxy / sxx : 0;
    const change = nums[0] !== 0 ? ((nums[n - 1] - nums[0]) / Math.abs(nums[0])) * 100 : null;
    const outliers = col
      .map((v, i) => ({ v, i }))
      .filter(({ v }) => isNum(v) && sd > 0 && Math.abs(((v as number) - mean) / sd) > 2)
      .map(({ v, i }) => `${addr(g.r1 + i + (header ? 1 : 0), g.c1 + j)}=${fmt(v as number)}`);
    out.push(
      `- ${name} (${colName(g.c1 + j)}): n=${n}, sum ${fmt(sum)}, mean ${fmt(mean)}, median ${fmt(median)}, min ${fmt(sorted[0])}, max ${fmt(sorted[n - 1])}, sd ${fmt(sd)}; trend ${slope > 0 ? "up" : slope < 0 ? "down" : "flat"} (${fmt(slope)} per row${change !== null ? `, ${change >= 0 ? "+" : ""}${change.toFixed(1)}% first→last` : ""})${outliers.length ? `; unusual: ${outliers.join(", ")}` : ""}`
    );
  }
  return out.join("\n");
}
