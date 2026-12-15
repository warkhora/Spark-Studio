/* Spark Sheets formulas: a small spreadsheet engine.
   A cell holds what was typed; "=…" is a formula. Values are worked out on demand, each once,
   and a cell that (through others) depends on itself shows #CYCLE!. */

import type { BookData, Cell, NumberFormat, Sheet } from "./types";

export class CellError {
  constructor(public code: "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#N/A" | "#CYCLE!" | "#NUM!" | "#ERROR!") {}
  toString() {
    return this.code;
  }
}
export type Value = number | string | boolean | null | CellError;

/* ---------------- addresses ---------------- */

export function colName(c: number): string {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export const addr = (r: number, c: number): string => `${colName(c)}${r + 1}`;

export function parseAddr(a: string): { r: number; c: number } | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,6})$/.exec(a.trim());
  if (!m) return null;
  return { r: Number(m[2]) - 1, c: colIndex(m[1]) };
}

export interface Range {
  sheet?: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** "A1:C5", "B2", "Sheet 2!A1:B3", "A:A" (with a row count) */
export function parseRange(s: string, rows = 1000): Range | null {
  let t = s.trim();
  let sheet: string | undefined;
  const bang = t.lastIndexOf("!");
  if (bang > 0) {
    sheet = t.slice(0, bang).replace(/^'(.*)'$/, "$1");
    t = t.slice(bang + 1);
  }
  const [a, b] = t.split(":");
  const whole = /^\$?([A-Za-z]{1,3})$/;
  if (b !== undefined && whole.test(a) && whole.test(b)) {
    const c1 = colIndex(a.replace(/\$/g, ""));
    const c2 = colIndex(b.replace(/\$/g, ""));
    return { sheet, r1: 0, c1: Math.min(c1, c2), r2: rows - 1, c2: Math.max(c1, c2) };
  }
  const p = parseAddr(a);
  const q = b !== undefined ? parseAddr(b) : p;
  if (!p || !q) return null;
  return { sheet, r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
export const rangeText = (g: Range): string => (g.r1 === g.r2 && g.c1 === g.c2 ? addr(g.r1, g.c1) : `${addr(g.r1, g.c1)}:${addr(g.r2, g.c2)}`);

/* ---------------- typed values ---------------- */

const EPOCH = Date.UTC(1899, 11, 30);
export const dateToSerial = (ms: number): number => (ms - EPOCH) / 86_400_000;
export const serialToDate = (n: number): Date => new Date(EPOCH + Math.round(n * 86_400_000));

/** what a typed, non-formula entry is */
export function literal(raw: string): Value {
  const t = raw.trim();
  if (t === "") return null;
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  const num = /^([-+]?)\s*([$€£¥])?\s*([\d,]*\.?\d+(?:e[-+]?\d+)?)\s*(%?)$/i.exec(t);
  if (num && (!num[3].includes(",") || /^\d{1,3}(,\d{3})*(\.\d+)?$/.test(num[3]))) {
    const n = Number(num[3].replace(/,/g, "")) * (num[1] === "-" ? -1 : 1);
    return num[4] ? n / 100 : n;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return dateToSerial(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  return raw;
}

/** a format that fits what was typed, when none was chosen */
export function guessFormat(raw: string): NumberFormat | undefined {
  const t = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return { type: "date" };
  if (/^[-+]?\s*[$€£¥]/.test(t)) return { type: "currency", dp: 2, currency: t.replace(/^[-+\s]*/, "")[0] };
  if (/%$/.test(t)) return { type: "percent", dp: t.includes(".") ? 1 : 0 };
  return undefined;
}

const SYMBOL: Record<string, string> = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY" };

export function formatValue(v: Value, f?: NumberFormat): string {
  if (v instanceof CellError) return v.code;
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "#NUM!";
  const type = f?.type ?? "auto";
  const dp = f?.dp;
  switch (type) {
    case "number":
      return v.toLocaleString("en-US", { minimumFractionDigits: dp ?? 2, maximumFractionDigits: dp ?? 2 });
    case "currency": {
      const code = SYMBOL[f?.currency ?? "$"] ?? f?.currency ?? "USD";
      try {
        return v.toLocaleString("en-US", { style: "currency", currency: code, minimumFractionDigits: dp ?? 2, maximumFractionDigits: dp ?? 2 });
      } catch {
        return `${f?.currency ?? "$"}${v.toFixed(dp ?? 2)}`;
      }
    }
    case "percent":
      return `${(v * 100).toLocaleString("en-US", { minimumFractionDigits: dp ?? 0, maximumFractionDigits: dp ?? 1 })}%`;
    case "date": {
      const d = serialToDate(v);
      return Number.isNaN(d.getTime()) ? String(v) : d.toISOString().slice(0, 10);
    }
    case "text":
      return String(v);
    default:
      if (Number.isInteger(v)) return Math.abs(v) >= 1e15 ? v.toExponential(6) : String(v);
      return String(Number(v.toPrecision(12)));
  }
}

/* ---------------- tokens and parsing ---------------- */

type Tok =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "ref"; v: string }
  | { t: "name"; v: string }
  | { t: "op"; v: string }
  | { t: "("; v: "(" }
  | { t: ")"; v: ")" }
  | { t: ","; v: "," };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let s = "";
      i++;
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') {
          s += '"';
          i += 2;
        } else if (src[i] === '"') break;
        else s += src[i++];
      }
      if (src[i] !== '"') throw new CellError("#ERROR!");
      i++;
      out.push({ t: "str", v: s });
      continue;
    }
    const num = /^(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: Number(num[1]) });
      i += num[1].length;
      continue;
    }
    // a reference, maybe on another sheet: Sheet1!A1, 'My sheet'!A1:B2, A:A
    const ref = /^((?:'[^']+'|[A-Za-z_][\w.]*)!)?(\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3})(?![\w(])/.exec(src.slice(i));
    if (ref) {
      out.push({ t: "ref", v: ref[0] });
      i += ref[0].length;
      continue;
    }
    const name = /^[A-Za-z_][\w.]*/.exec(src.slice(i));
    if (name) {
      out.push({ t: "name", v: name[0].toUpperCase() });
      i += name[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>%".includes(ch)) {
      out.push({ t: "op", v: ch });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === ",") {
      out.push({ t: ch, v: ch } as Tok);
      i++;
      continue;
    }
    if (ch === ";") {
      out.push({ t: ",", v: "," });
      i++;
      continue;
    }
    throw new CellError("#ERROR!");
  }
  return out;
}

export type Node =
  | { k: "num"; v: number }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "ref"; v: string }
  | { k: "call"; name: string; args: Node[] }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node };

const PREC: Record<string, number> = { "=": 1, "<>": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "&": 2, "+": 3, "-": 3, "*": 4, "/": 4, "^": 5 };

export function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const expr = (min: number): Node => {
    let left = unary();
    for (;;) {
      const t = peek();
      if (!t || t.t !== "op" || PREC[t.v] === undefined || PREC[t.v] < min) break;
      p++;
      // ^ binds to the right
      const right = expr(t.v === "^" ? PREC[t.v] : PREC[t.v] + 1);
      left = { k: "bin", op: t.v, a: left, b: right };
    }
    return left;
  };
  const unary = (): Node => {
    const t = peek();
    if (t?.t === "op" && (t.v === "-" || t.v === "+")) {
      p++;
      return { k: "un", op: t.v, a: unary() };
    }
    let n = atom();
    while (peek()?.t === "op" && peek()!.v === "%") {
      p++;
      n = { k: "un", op: "%", a: n };
    }
    return n;
  };
  const atom = (): Node => {
    const t = toks[p++];
    if (!t) throw new CellError("#ERROR!");
    if (t.t === "num") return { k: "num", v: t.v };
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "ref") return { k: "ref", v: t.v };
    if (t.t === "(") {
      const e = expr(0);
      if (toks[p++]?.t !== ")") throw new CellError("#ERROR!");
      return e;
    }
    if (t.t === "name") {
      if (peek()?.t === "(") {
        p++;
        const args: Node[] = [];
        if (peek()?.t !== ")") {
          for (;;) {
            args.push(expr(0));
            if (peek()?.t === ",") {
              p++;
              continue;
            }
            break;
          }
        }
        if (toks[p++]?.t !== ")") throw new CellError("#ERROR!");
        return { k: "call", name: t.v, args };
      }
      if (t.v === "TRUE" || t.v === "FALSE") return { k: "bool", v: t.v === "TRUE" };
      throw new CellError("#NAME?");
    }
    throw new CellError("#ERROR!");
  };
  const e = expr(0);
  if (p < toks.length) throw new CellError("#ERROR!");
  return e;
}

/* ---------------- working it out ---------------- */

type Arg = Value | Value[][];
const isErr = (v: unknown): v is CellError => v instanceof CellError;

function num(v: Value): number | CellError {
  if (isErr(v)) return v;
  if (v === null) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  const l = literal(v);
  return typeof l === "number" ? l : new CellError("#VALUE!");
}
const str = (v: Value): string => (v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : isErr(v) ? v.code : typeof v === "number" ? formatValue(v) : v);
const bool = (v: Value): boolean | CellError => (isErr(v) ? v : typeof v === "string" ? (/^true$/i.test(v) ? true : /^false$/i.test(v) ? false : new CellError("#VALUE!")) : !!v);

/** the numbers in the arguments; text and empty cells in ranges are skipped, as spreadsheets do */
function numbers(args: Arg[]): number[] | CellError {
  const out: number[] = [];
  for (const a of args) {
    if (Array.isArray(a)) {
      for (const row of a)
        for (const v of row) {
          if (isErr(v)) return v;
          if (typeof v === "number") out.push(v);
        }
    } else {
      const n = num(a);
      if (isErr(n)) return n;
      out.push(n);
    }
  }
  return out;
}
const flat = (args: Arg[]): Value[] => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));
const one = (a: Arg | undefined): Value => (a === undefined ? null : Array.isArray(a) ? (a[0]?.[0] ?? null) : a);

/** "> 5", "=apple", "<>", "apple*" → a test */
function criterion(c: Value): (v: Value) => boolean {
  const s = str(c);
  const m = /^(<=|>=|<>|=|<|>)?(.*)$/.exec(s)!;
  const op = m[1] ?? "=";
  const want = literal(m[2]);
  return (v) => {
    if (typeof want === "number") {
      const n = typeof v === "number" ? v : typeof v === "string" ? literal(v) : null;
      if (typeof n !== "number") return op === "<>";
      return op === "=" ? n === want : op === "<>" ? n !== want : op === "<" ? n < want : op === ">" ? n > want : op === "<=" ? n <= want : n >= want;
    }
    const a = str(v).toLowerCase();
    const b = m[2].toLowerCase();
    const like = b.includes("*") || b.includes("?") ? new RegExp(`^${b.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`) : null;
    const eq = like ? like.test(a) : a === b;
    return op === "<>" ? !eq : op === "=" ? eq : false;
  };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

type Fn = (args: Arg[], lazy: { raw: Node[]; ev: (n: Node) => Arg }) => Value;

const reduce = (f: (xs: number[]) => Value, empty: Value = 0): Fn => (args) => {
  const xs = numbers(args);
  return isErr(xs) ? xs : xs.length ? f(xs) : empty;
};

const FUNCS: Record<string, Fn> = {
  SUM: reduce((xs) => xs.reduce((a, b) => a + b, 0)),
  AVERAGE: reduce((xs) => xs.reduce((a, b) => a + b, 0) / xs.length, new CellError("#DIV/0!")),
  MIN: reduce((xs) => Math.min(...xs)),
  MAX: reduce((xs) => Math.max(...xs)),
  MEDIAN: reduce(median, new CellError("#NUM!")),
  PRODUCT: reduce((xs) => xs.reduce((a, b) => a * b, 1)),
  STDEV: reduce((xs) => {
    if (xs.length < 2) return new CellError("#DIV/0!");
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
  }),
  COUNT: (args) => flat(args).filter((v) => typeof v === "number").length,
  COUNTA: (args) => flat(args).filter((v) => v !== null && v !== "").length,
  COUNTBLANK: (args) => flat(args).filter((v) => v === null || v === "").length,
  ABS: (a) => unaryNum(a, Math.abs),
  INT: (a) => unaryNum(a, Math.floor),
  SQRT: (a) => unaryNum(a, (x) => (x < 0 ? NaN : Math.sqrt(x))),
  ROUND: (a) => roundWith(a, Math.round),
  ROUNDUP: (a) => roundWith(a, (x) => Math.sign(x) * Math.ceil(Math.abs(x))),
  ROUNDDOWN: (a) => roundWith(a, (x) => Math.sign(x) * Math.floor(Math.abs(x))),
  MOD: (a) => {
    const x = num(one(a[0]));
    const y = num(one(a[1]));
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    return y === 0 ? new CellError("#DIV/0!") : x - y * Math.floor(x / y);
  },
  POWER: (a) => {
    const x = num(one(a[0]));
    const y = num(one(a[1]));
    return isErr(x) ? x : isErr(y) ? y : x ** y;
  },
  IF: (_a, { raw, ev }) => {
    const c = bool(one(ev(raw[0])));
    if (isErr(c)) return c;
    return c ? (raw[1] ? one(ev(raw[1])) : true) : raw[2] ? one(ev(raw[2])) : false;
  },
  IFS: (_a, { raw, ev }) => {
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const c = bool(one(ev(raw[i])));
      if (isErr(c)) return c;
      if (c) return one(ev(raw[i + 1]));
    }
    return new CellError("#N/A");
  },
  IFERROR: (_a, { raw, ev }) => {
    const v = one(ev(raw[0]));
    return isErr(v) ? (raw[1] ? one(ev(raw[1])) : "") : v;
  },
  AND: (args) => {
    for (const v of flat(args)) {
      if (v === null) continue;
      const b = bool(v);
      if (isErr(b)) return b;
      if (!b) return false;
    }
    return true;
  },
  OR: (args) => {
    for (const v of flat(args)) {
      if (v === null) continue;
      const b = bool(v);
      if (isErr(b)) return b;
      if (b) return true;
    }
    return false;
  },
  NOT: (a) => {
    const b = bool(one(a[0]));
    return isErr(b) ? b : !b;
  },
  CONCAT: (args) => flat(args).map(str).join(""),
  CONCATENATE: (args) => flat(args).map(str).join(""),
  TEXTJOIN: (args) => {
    const sep = str(one(args[0]));
    const skip = one(args[1]) !== false;
    return flat(args.slice(2))
      .filter((v) => !skip || (v !== null && v !== ""))
      .map(str)
      .join(sep);
  },
  LEN: (a) => str(one(a[0])).length,
  UPPER: (a) => str(one(a[0])).toUpperCase(),
  LOWER: (a) => str(one(a[0])).toLowerCase(),
  TRIM: (a) => str(one(a[0])).trim().replace(/\s+/g, " "),
  LEFT: (a) => str(one(a[0])).slice(0, Math.max(0, Number(num(one(a[1] ?? 1))) || 0)),
  RIGHT: (a) => {
    const s = str(one(a[0]));
    const n = Math.max(0, Number(num(one(a[1] ?? 1))) || 0);
    return n ? s.slice(-n) : "";
  },
  MID: (a) => {
    const s = str(one(a[0]));
    const from = Number(num(one(a[1]))) || 1;
    return s.substr(from - 1, Math.max(0, Number(num(one(a[2]))) || 0));
  },
  TODAY: () => Math.floor(dateToSerial(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()))),
  NOW: () => dateToSerial(Date.now() - new Date().getTimezoneOffset() * 60_000),
  SUMIF: (a) => {
    const test = criterion(one(a[1]));
    const where = Array.isArray(a[0]) ? a[0] : [[one(a[0])]];
    const sum = Array.isArray(a[2]) ? a[2] : where;
    let t = 0;
    where.forEach((row, i) => row.forEach((v, j) => test(v) && typeof sum[i]?.[j] === "number" && (t += sum[i][j] as number)));
    return t;
  },
  COUNTIF: (a) => {
    const test = criterion(one(a[1]));
    return (Array.isArray(a[0]) ? a[0].flat() : [one(a[0])]).filter(test).length;
  },
  AVERAGEIF: (a) => {
    const test = criterion(one(a[1]));
    const where = Array.isArray(a[0]) ? a[0] : [[one(a[0])]];
    const of = Array.isArray(a[2]) ? a[2] : where;
    const xs: number[] = [];
    where.forEach((row, i) => row.forEach((v, j) => test(v) && typeof of[i]?.[j] === "number" && xs.push(of[i][j] as number)));
    return xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : new CellError("#DIV/0!");
  },
  VLOOKUP: (a) => {
    const want = one(a[0]);
    const table = a[1];
    if (!Array.isArray(table)) return new CellError("#VALUE!");
    const col = Number(num(one(a[2])));
    if (!(col >= 1) || col > (table[0]?.length ?? 0)) return new CellError("#REF!");
    const approx = a[3] === undefined ? true : bool(one(a[3])) === true;
    if (!approx) {
      const key = str(want).toLowerCase();
      const row = table.find((r) => (typeof want === "number" ? r[0] === want : str(r[0]).toLowerCase() === key));
      return row ? row[col - 1] ?? null : new CellError("#N/A");
    }
    // sorted ascending: the last row whose key is not above the value
    let hit: Value[] | null = null;
    for (const r of table) {
      const k = r[0];
      if (k === null) continue;
      const below = typeof want === "number" && typeof k === "number" ? k <= want : str(k).toLowerCase() <= str(want).toLowerCase();
      if (below) hit = r;
      else break;
    }
    return hit ? hit[col - 1] ?? null : new CellError("#N/A");
  },
};

function unaryNum(a: Arg[], f: (x: number) => number): Value {
  const x = num(one(a[0]));
  if (isErr(x)) return x;
  const r = f(x);
  return Number.isFinite(r) ? r : new CellError("#NUM!");
}
function roundWith(a: Arg[], f: (x: number) => number): Value {
  const x = num(one(a[0]));
  const d = num(one(a[1] ?? 0));
  if (isErr(x)) return x;
  if (isErr(d)) return d;
  const k = 10 ** Math.trunc(d);
  return f(Number((x * k).toPrecision(15))) / k;
}

/** for the formula bar's autocomplete */
export const FUNCTION_HELP: Record<string, string> = {
  SUM: "SUM(range, …) — adds numbers",
  AVERAGE: "AVERAGE(range, …) — the mean",
  COUNT: "COUNT(range, …) — how many numbers",
  COUNTA: "COUNTA(range, …) — how many cells aren't empty",
  IF: "IF(test, if true, if false)",
  IFS: "IFS(test1, value1, test2, value2, …)",
  AND: "AND(test, …) — all true",
  OR: "OR(test, …) — any true",
  NOT: "NOT(test)",
  MIN: "MIN(range, …) — the smallest",
  MAX: "MAX(range, …) — the largest",
  MEDIAN: "MEDIAN(range, …) — the middle value",
  ROUND: "ROUND(number, digits)",
  ROUNDUP: "ROUNDUP(number, digits)",
  ROUNDDOWN: "ROUNDDOWN(number, digits)",
  VLOOKUP: "VLOOKUP(value, table, column, [approximate])",
  CONCAT: "CONCAT(text, …) — joins text",
  TEXTJOIN: "TEXTJOIN(separator, skip empty, text, …)",
  SUMIF: "SUMIF(range, criterion, [sum range])",
  COUNTIF: "COUNTIF(range, criterion)",
  AVERAGEIF: "AVERAGEIF(range, criterion, [average range])",
  IFERROR: "IFERROR(value, if error)",
  ABS: "ABS(number)",
  INT: "INT(number)",
  MOD: "MOD(number, divisor)",
  POWER: "POWER(number, power)",
  SQRT: "SQRT(number)",
  PRODUCT: "PRODUCT(range, …)",
  STDEV: "STDEV(range, …) — sample standard deviation",
  LEN: "LEN(text)",
  UPPER: "UPPER(text)",
  LOWER: "LOWER(text)",
  TRIM: "TRIM(text)",
  LEFT: "LEFT(text, count)",
  RIGHT: "RIGHT(text, count)",
  MID: "MID(text, start, count)",
  TODAY: "TODAY() — today's date",
  NOW: "NOW() — the date and time",
  COUNTBLANK: "COUNTBLANK(range)",
  CONCATENATE: "CONCATENATE(text, …)",
};

/* ---------------- a whole workbook ---------------- */

export interface Computed {
  /** a cell's value */
  get(sheetId: string, r: number, c: number): Value;
  /** values of a range, row by row */
  range(sheetId: string, g: Range): Value[][];
}

const cache = new WeakMap<BookData, Computed>();

/** values for a workbook; the same object while the workbook doesn't change */
export function compute(book: BookData): Computed {
  const known = cache.get(book);
  if (known) return known;
  const values = new Map<string, Value>();
  const busy = new Set<string>();
  const parsed = new Map<string, Node | CellError>();
  const byName = new Map(book.sheets.map((s) => [s.name.toLowerCase(), s]));
  const byId = new Map(book.sheets.map((s) => [s.id, s]));

  const sheetFor = (from: Sheet, name?: string): Sheet | null => (name ? byName.get(name.toLowerCase()) ?? null : from);

  const get = (sheet: Sheet, r: number, c: number): Value => {
    const key = `${sheet.id}!${r},${c}`;
    if (values.has(key)) return values.get(key)!;
    const cell: Cell | undefined = sheet.cells[addr(r, c)];
    if (!cell || cell.v === "") return null;
    if (!cell.v.startsWith("=") || cell.v.length < 2) {
      const v = cell.f?.type === "text" ? cell.v : literal(cell.v);
      values.set(key, v);
      return v;
    }
    if (busy.has(key)) return new CellError("#CYCLE!");
    busy.add(key);
    let v: Value;
    try {
      let node = parsed.get(cell.v);
      if (!node) {
        try {
          node = parse(cell.v.slice(1));
        } catch (e) {
          node = e instanceof CellError ? e : new CellError("#ERROR!");
        }
        parsed.set(cell.v, node);
      }
      v = node instanceof CellError ? node : one(evaluate(node, sheet));
      if (typeof v === "number" && !Number.isFinite(v)) v = new CellError("#NUM!");
    } catch (e) {
      v = e instanceof CellError ? e : new CellError("#ERROR!");
    }
    busy.delete(key);
    // a cell in a cycle only knows it once the whole loop is seen
    values.set(key, v);
    return v;
  };

  const block = (sheet: Sheet, g: Range): Value[][] => {
    const s = sheetFor(sheet, g.sheet);
    if (!s) throw new CellError("#REF!");
    const r2 = Math.min(g.r2, Math.max(s.rows, g.r1 + 1) - 1);
    const out: Value[][] = [];
    for (let r = g.r1; r <= r2; r++) {
      const row: Value[] = [];
      for (let c = g.c1; c <= g.c2; c++) row.push(get(s, r, c));
      out.push(row);
    }
    return out;
  };

  const evaluate = (n: Node, sheet: Sheet): Arg => {
    switch (n.k) {
      case "num":
        return n.v;
      case "str":
        return n.v;
      case "bool":
        return n.v;
      case "ref": {
        const g = parseRange(n.v, sheet.rows);
        if (!g) throw new CellError("#REF!");
        if (g.r1 === g.r2 && g.c1 === g.c2 && !n.v.includes(":")) {
          const s = sheetFor(sheet, g.sheet);
          if (!s) throw new CellError("#REF!");
          return get(s, g.r1, g.c1);
        }
        return block(sheet, g);
      }
      case "un": {
        const a = num(one(evaluate(n.a, sheet)));
        if (isErr(a)) return a;
        return n.op === "-" ? -a : n.op === "%" ? a / 100 : a;
      }
      case "bin": {
        const A = one(evaluate(n.a, sheet));
        const B = one(evaluate(n.b, sheet));
        if (isErr(A)) return A;
        if (isErr(B)) return B;
        if (n.op === "&") return str(A) + str(B);
        if (PREC[n.op] === 1) {
          const cmp =
            typeof A === "string" || typeof B === "string" ? str(A).toLowerCase().localeCompare(str(B).toLowerCase()) : (num(A) as number) - (num(B) as number);
          return n.op === "=" ? cmp === 0 : n.op === "<>" ? cmp !== 0 : n.op === "<" ? cmp < 0 : n.op === ">" ? cmp > 0 : n.op === "<=" ? cmp <= 0 : cmp >= 0;
        }
        const x = num(A);
        const y = num(B);
        if (isErr(x)) return x;
        if (isErr(y)) return y;
        switch (n.op) {
          case "+":
            return x + y;
          case "-":
            return x - y;
          case "*":
            return x * y;
          case "/":
            return y === 0 ? new CellError("#DIV/0!") : x / y;
          case "^":
            return x ** y;
        }
        return new CellError("#ERROR!");
      }
      case "call": {
        const f = FUNCS[n.name];
        if (!f) return new CellError("#NAME?");
        const ev = (x: Node) => evaluate(x, sheet);
        const lazy = n.name === "IF" || n.name === "IFS" || n.name === "IFERROR";
        const args = lazy ? [] : n.args.map(ev);
        if (!lazy && !["IFERROR", "COUNT", "COUNTA", "COUNTBLANK"].includes(n.name)) {
          const bad = args.find((a) => !Array.isArray(a) && isErr(a));
          if (bad !== undefined) return bad as CellError;
        }
        return f(args, { raw: n.args, ev });
      }
    }
  };

  const out: Computed = {
    get: (id, r, c) => {
      const s = byId.get(id);
      return s ? get(s, r, c) : new CellError("#REF!");
    },
    range: (id, g) => {
      const s = byId.get(id);
      if (!s) return [];
      try {
        return block(s, g);
      } catch {
        return [];
      }
    },
  };
  cache.set(book, out);
  return out;
}

/** the cells a formula reads, for highlighting while it's typed */
export function refsIn(formula: string): string[] {
  if (!formula.startsWith("=")) return [];
  try {
    return tokenize(formula.slice(1))
      .filter((t) => t.t === "ref")
      .map((t) => t.v);
  } catch {
    return [];
  }
}

/** moves the relative references of a formula by (dr, dc): copy, fill, paste */
export function shiftFormula(f: string, dr: number, dc: number): string {
  if (!f.startsWith("=")) return f;
  return f.replace(/("[^"]*")|(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/g, (m, quoted, ac, col, ar, row) => {
    if (quoted) return m;
    const c = ac ? colIndex(col) : colIndex(col) + dc;
    const r = ar ? Number(row) : Number(row) + dr;
    if (c < 0 || r < 1) return "#REF!";
    return `${ac}${colName(c)}${ar}${r}`;
  });
}
