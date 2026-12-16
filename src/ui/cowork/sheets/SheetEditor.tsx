/* Spark Sheets: the grid, a formula bar with autocomplete, number formats, conditional
   formatting, freezing, sorting and filtering, live charts over the grid, and sheet tabs. */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addr, colName, compute, FUNCTION_HELP, parseAddr, parseRange, rangeText, shiftFormula, type Range, type Value } from "@/core/cowork/formula";
import { chartFor, condStyle, display, parseCsv, sortRange, usedRange, writeRows } from "@/core/cowork/sheets";
import { blankSheet } from "@/core/cowork/templates";
import { newId, type BookData, type Cell, type CellStyle, type ChartType, type CondRule, type NumberFormat, type Sheet, type SheetChart } from "@/core/cowork/types";
import { canRedo, canUndo, change, redo, setFocus, undo, useCowork } from "@/state/cowork";
import { useStore } from "@/state/store";
import { IconDownload, IconRedo, IconSpark, IconUndo, IconX } from "../../icons";
import { cx } from "../../primitives";
import { Chart } from "../Chart";
import { Menu } from "../Menu";

import { GlassDropdown } from "../../pickers";
const ROW_H = 26;
const COL_W = 104;
const HEAD_W = 46;
const FUNCS = Object.keys(FUNCTION_HELP).sort();
const lastSheet = new Map<string, string>();

type Pos = { r: number; c: number };

export default function SheetEditor({ id }: { id: string }) {
  const f = useCowork((s) => s.files[id]);
  if (!f || f.kind !== "sheet" || !f.data.sheets.length) return null;
  return <SheetInner id={id} book={f.data} title={f.title} />;
}

function SheetInner({ id, book, title }: { id: string; book: BookData; title: string }) {
  const toast = useStore((s) => s.toast);
  const [sheetId, setSheetIdState] = useState(() => lastSheet.get(id) ?? book.sheets[0]?.id);
  const setSheetId = (sid: string) => (lastSheet.set(id, sid), setSheetIdState(sid));
  const sheet = book.sheets.find((s) => s.id === sheetId) ?? book.sheets[0]!;
  const [anchor, setAnchor] = useState<Pos>({ r: 0, c: 0 });
  const [head, setHead] = useState<Pos>({ r: 0, c: 0 });
  const [editing, setEditing] = useState<{ value: string; from: "cell" | "bar" } | null>(null);
  const [ac, setAc] = useState(0);
  const [filterCol, setFilterCol] = useState<number | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 600 });
  const editRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLInputElement>(null);
  const cursor = useCowork((s) => (s.cursor?.file === id && Date.now() - s.cursor.at < 8000 ? s.cursor : null));

  const g: Range = { r1: Math.min(anchor.r, head.r), c1: Math.min(anchor.c, head.c), r2: Math.max(anchor.r, head.r), c2: Math.max(anchor.c, head.c) };
  const comp = compute(book);

  useEffect(() => {
    if (!book.sheets.some((s) => s.id === sheetId) && book.sheets[0]) setSheetId(book.sheets[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.sheets, sheetId]);
  useEffect(() => {
    setFocus({ file: id, target: `${sheet.name}!${rangeText(g)}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, sheet?.name, g.r1, g.c1, g.r2, g.c2]);
  useEffect(() => () => setFocus(null), []);
  // follow the partner to the sheet it's changing
  useEffect(() => {
    if (!cursor) return;
    const target = book.sheets.find((s) => s.id === cursor.target || cursor.target.startsWith(`${s.name}!`) || (s.charts ?? []).some((c) => c.id === cursor.target));
    if (target && target.id !== sheet?.id) setSheetId(target.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const on = () => setView({ top: el.scrollTop, h: el.clientHeight });
    on();
    el.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(el);
    return () => (el.removeEventListener("scroll", on), ro.disconnect());
  }, []);

  const editBook = useCallback((fn: (b: BookData) => BookData, opts?: Parameters<typeof change>[2]) => change<BookData>(id, fn, opts), [id]);
  const editSheet = useCallback(
    (fn: (s: Sheet) => Sheet, opts?: Parameters<typeof change>[2]) => {
      const sid = sheet?.id;
      if (sid) editBook((b) => ({ ...b, sheets: b.sheets.map((s) => (s.id === sid ? fn(s) : s)) }), opts);
    },
    [editBook, sheet?.id]
  );
  const setCells = (patches: Record<string, Partial<Cell> | null>, opts?: Parameters<typeof change>[2]) =>
    editSheet((s) => {
      const cells = { ...s.cells };
      let rows = s.rows;
      let cols = s.cols;
      for (const [k, v] of Object.entries(patches)) {
        const p = parseAddr(k);
        if (p) {
          rows = Math.max(rows, p.r + 20);
          cols = Math.max(cols, Math.min(200, p.c + 2));
        }
        if (v === null) delete cells[k];
        else {
          const next = { ...cells[k], ...v } as Cell;
          if (!next.v && !next.s && !next.f) delete cells[k];
          else cells[k] = next;
        }
      }
      return { ...s, cells, rows, cols };
    }, opts);

  /* ---------------- rows on screen (filters, virtual scrolling) ---------------- */

  const hidden = useMemo(() => {
    const out = new Set<number>();
    const fl = sheet.filters;
    if (!fl || !Object.keys(fl).length) return out;
    const u = usedRange(sheet);
    for (let r = 1; r <= u.r2; r++)
      for (const [c, vals] of Object.entries(fl))
        if (vals.length && vals.includes(display(book, sheet, r, Number(c)))) {
          out.add(r);
          break;
        }
    return out;
  }, [book, sheet]);
  const freezeR = sheet.freeze?.rows ?? 0;
  const freezeC = sheet.freeze?.cols ?? 0;
  const visibleRows = useMemo(() => Array.from({ length: sheet.rows }, (_, r) => r).filter((r) => !hidden.has(r)), [sheet.rows, hidden]);
  const bodyRows = visibleRows.filter((r) => r >= freezeR);
  const first = Math.max(0, Math.floor((view.top - (freezeR + 1) * ROW_H) / ROW_H) - 6);
  const count = Math.ceil(view.h / ROW_H) + 14;
  const shown = bodyRows.slice(first, first + count);
  const colW = (c: number) => sheet.colW?.[c] ?? COL_W;
  const colLeft = useMemo(() => {
    const out = [HEAD_W];
    for (let c = 0; c < sheet.cols; c++) out.push(out[c] + (sheet.colW?.[c] ?? COL_W));
    return out;
  }, [sheet.cols, sheet.colW]);
  const totalW = colLeft[sheet.cols];

  /* ---------------- editing ---------------- */

  const cellAt = (p: Pos) => sheet.cells[addr(p.r, p.c)];
  const startEdit = (value?: string, from: "cell" | "bar" = "cell") => {
    setEditing({ value: value ?? cellAt(anchor)?.v ?? "", from });
    setAc(0);
    requestAnimationFrame(() => {
      const el = from === "bar" ? barRef.current : editRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  };
  const commit = (move?: Pos) => {
    if (!editing) return;
    const v = editing.value;
    const k = addr(anchor.r, anchor.c);
    if (v !== (sheet.cells[k]?.v ?? "")) setCells({ [k]: v ? { v } : sheet.cells[k]?.s || sheet.cells[k]?.f ? { v: "" } : null });
    setEditing(null);
    if (move) select({ r: Math.max(0, anchor.r + move.r), c: Math.max(0, Math.min(sheet.cols - 1, anchor.c + move.c)) });
    scroller.current?.focus({ preventScroll: true });
  };
  const select = (p: Pos, extend = false) => {
    const q = { r: Math.max(0, Math.min(sheet.rows - 1, p.r)), c: Math.max(0, Math.min(sheet.cols - 1, p.c)) };
    if (extend) setHead(q);
    else {
      setAnchor(q);
      setHead(q);
    }
    // keep it on screen
    const el = scroller.current;
    if (el) {
      const y = (visibleRows.indexOf(q.r) + 1) * ROW_H;
      if (y < el.scrollTop + (freezeR + 1) * ROW_H) el.scrollTop = Math.max(0, y - (freezeR + 1) * ROW_H);
      else if (y + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_H - el.clientHeight + 16;
      const x = colLeft[q.c];
      const xr = colLeft[q.c + 1];
      const frozenW = colLeft[freezeC];
      if (x < el.scrollLeft + frozenW) el.scrollLeft = Math.max(0, x - frozenW);
      else if (xr > el.scrollLeft + el.clientWidth) el.scrollLeft = xr - el.clientWidth + 16;
    }
  };

  /* ---------------- autocomplete for functions ---------------- */

  const fx = editing?.value.startsWith("=") ? editing.value : "";
  const word = /([A-Za-z]{1,12})$/.exec(fx)?.[1] ?? "";
  const matches = fx && word ? FUNCS.filter((n) => n.startsWith(word.toUpperCase()) && n !== word.toUpperCase()).slice(0, 8) : [];
  const inside = (() => {
    if (!fx) return null;
    let depth = 0;
    for (let i = fx.length - 1; i >= 0; i--) {
      if (fx[i] === ")") depth++;
      else if (fx[i] === "(") {
        if (depth === 0) return /([A-Za-z]+)$/.exec(fx.slice(0, i))?.[1]?.toUpperCase() ?? null;
        depth--;
      }
    }
    return null;
  })();
  const takeFunction = (name: string) => {
    if (!editing) return;
    setEditing({ ...editing, value: editing.value.slice(0, editing.value.length - word.length) + name + "(" });
    setAc(0);
  };
  const refMode = !!fx && /[=(,+\-*/^&<>:]$/.test(fx);

  const editKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setAc((ac + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
      return;
    }
    if (matches.length && e.key === "Tab") {
      e.preventDefault();
      takeFunction(matches[ac] ?? matches[0]);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      commit({ r: e.shiftKey ? -1 : 1, c: 0 });
    } else if (e.key === "Tab") {
      e.preventDefault();
      commit({ r: 0, c: e.shiftKey ? -1 : 1 });
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEditing(null);
      scroller.current?.focus({ preventScroll: true });
    }
  };

  /* ---------------- clipboard, clearing, filling ---------------- */

  const rangeValues = (r: Range) => Array.from({ length: r.r2 - r.r1 + 1 }, (_, i) => Array.from({ length: r.c2 - r.c1 + 1 }, (_, j) => sheet.cells[addr(r.r1 + i, r.c1 + j)]?.v ?? ""));
  const copied = useRef<{ g: Range; sheet: string; cells: Record<string, Cell> } | null>(null);
  const copy = async (cut = false) => {
    const tsv = rangeValues(g)
      .map((row) => row.map((v) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join("\t"))
      .join("\n");
    copied.current = { g, sheet: sheet.id, cells: Object.fromEntries(Object.entries(sheet.cells).filter(([k]) => inRange(k, g))) };
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      /* the in-app copy still works */
    }
    if (cut) clear(`Cut ${rangeText(g)}`);
  };
  const paste = async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      /* fall back to the in-app copy */
    }
    const mine = copied.current;
    const tsvOfMine = mine ? rangeValues(mine.g).map((r) => r.join("\t")).join("\n") : null;
    if (mine && (!text || text.replace(/\r/g, "").trim() === tsvOfMine?.trim())) {
      // formulas move with the paste, and formats come too
      const patches: Record<string, Cell | null> = {};
      const src = book.sheets.find((s) => s.id === mine.sheet);
      for (let r = mine.g.r1; r <= mine.g.r2; r++)
        for (let c = mine.g.c1; c <= mine.g.c2; c++) {
          const cell = src?.cells[addr(r, c)] ?? mine.cells[addr(r, c)];
          const to = addr(anchor.r + r - mine.g.r1, anchor.c + c - mine.g.c1);
          patches[to] = cell ? { ...cell, v: shiftFormula(cell.v, anchor.r - mine.g.r1, anchor.c - mine.g.c1) } : null;
        }
      setCells(patches, { label: `Pasted into ${addr(anchor.r, anchor.c)}` });
      return;
    }
    if (!text) return;
    const rows = text.includes("\t") || !text.includes(",") ? text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((l) => l.split("\t")) : parseCsv(text);
    editSheet((s) => writeRows(s, addr(anchor.r, anchor.c), rows), { label: `Pasted ${rows.length} row${rows.length === 1 ? "" : "s"}` });
  };
  const clear = (label = `Cleared ${rangeText(g)}`) => {
    const patches: Record<string, null> = {};
    for (const k of Object.keys(sheet.cells)) if (inRange(k, g)) patches[k] = null;
    if (Object.keys(patches).length) setCells(patches, { label });
  };
  const fill = (to: Range) => {
    // repeat the selection (numbers in a column continue their step)
    const src = g;
    const h = src.r2 - src.r1 + 1;
    const w = src.c2 - src.c1 + 1;
    const patches: Record<string, Cell | null> = {};
    const down = to.r2 > src.r2;
    for (let r = to.r1; r <= to.r2; r++)
      for (let c = to.c1; c <= to.c2; c++) {
        if (r >= src.r1 && r <= src.r2 && c >= src.c1 && c <= src.c2) continue;
        const sr = src.r1 + ((((r - src.r1) % h) + h) % h);
        const sc = src.c1 + ((((c - src.c1) % w) + w) % w);
        const cell = sheet.cells[addr(sr, sc)];
        if (!cell) {
          patches[addr(r, c)] = null;
          continue;
        }
        let v = shiftFormula(cell.v, r - sr, c - sc);
        // a numeric series
        const line = down ? Array.from({ length: h }, (_, i) => comp.get(sheet.id, src.r1 + i, c)) : Array.from({ length: w }, (_, j) => comp.get(sheet.id, r, src.c1 + j));
        if (!cell.v.startsWith("=") && line.length >= 2 && line.every((x) => typeof x === "number")) {
          const nums = line as number[];
          const step = nums[nums.length - 1] - nums[nums.length - 2];
          const k = down ? r - src.r2 : c - src.c2;
          v = String(+(nums[nums.length - 1] + step * k).toPrecision(12));
        }
        patches[addr(r, c)] = { ...cell, v };
      }
    setCells(patches, { label: `Filled ${rangeText(to)}` });
    setAnchor({ r: to.r1, c: to.c1 });
    setHead({ r: to.r2, c: to.c2 });
  };

  /* ---------------- styles and formats on the selection ---------------- */

  const styleSel = (fn: (c: Cell) => Cell, label?: string) => {
    const patches: Record<string, Cell> = {};
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= Math.min(g.c2, sheet.cols - 1); c++) patches[addr(r, c)] = fn(sheet.cells[addr(r, c)] ?? { v: "" });
    setCells(patches, { label });
  };
  const cur = cellAt(anchor);
  const setStyle = (p: Partial<CellStyle>, label?: string) => styleSel((c) => ({ ...c, s: clean({ ...c.s, ...p }) }), label);
  const setFormat = (f: NumberFormat | undefined, label?: string) => styleSel((c) => ({ ...c, f }), label);
  const toggle = (k: "b" | "i" | "u") => setStyle({ [k]: !cur?.s?.[k] || undefined });

  /* ---------------- keys ---------------- */

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || (e.target as HTMLElement).closest("input,textarea,select")) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    const move = (dr: number, dc: number) => {
      e.preventDefault();
      const from = e.shiftKey ? head : anchor;
      let r = from.r;
      let c = from.c;
      if (mod) {
        // to the edge of the data
        const u = usedRange(sheet);
        if (dr) r = dr > 0 ? u.r2 : 0;
        if (dc) c = dc > 0 ? u.c2 : 0;
      } else {
        if (dr) {
          let i = visibleRows.indexOf(r) + dr;
          i = Math.max(0, Math.min(visibleRows.length - 1, i));
          r = visibleRows[i];
        }
        c += dc;
      }
      select({ r, c }, e.shiftKey);
    };
    if (mod && k.toLowerCase() === "z") return (e.preventDefault(), e.shiftKey ? redo(id) : undo(id));
    if (mod && k.toLowerCase() === "y") return (e.preventDefault(), redo(id));
    if (mod && k.toLowerCase() === "c") return void copy();
    if (mod && k.toLowerCase() === "x") return void copy(true);
    if (mod && k.toLowerCase() === "v") return (e.preventDefault(), void paste());
    if (mod && k.toLowerCase() === "a") {
      e.preventDefault();
      const u = usedRange(sheet);
      setAnchor({ r: 0, c: 0 });
      setHead({ r: u.r2, c: u.c2 });
      return;
    }
    if (mod && k.toLowerCase() === "b") return (e.preventDefault(), toggle("b"));
    if (mod && k.toLowerCase() === "i") return (e.preventDefault(), toggle("i"));
    if (mod && k.toLowerCase() === "u") return (e.preventDefault(), toggle("u"));
    if (mod && k.toLowerCase() === "d") {
      e.preventDefault();
      if (g.r2 > g.r1) {
        const src = { ...g, r2: g.r1 };
        const patches: Record<string, Cell | null> = {};
        for (let r = g.r1 + 1; r <= g.r2; r++) for (let c = src.c1; c <= src.c2; c++) {
          const cell = sheet.cells[addr(g.r1, c)];
          patches[addr(r, c)] = cell ? { ...cell, v: shiftFormula(cell.v, r - g.r1, 0) } : null;
        }
        setCells(patches, { label: `Filled down ${rangeText(g)}` });
      }
      return;
    }
    if (k === "ArrowDown") return move(1, 0);
    if (k === "ArrowUp") return move(-1, 0);
    if (k === "ArrowRight") return move(0, 1);
    if (k === "ArrowLeft") return move(0, -1);
    if (k === "Enter") return (e.preventDefault(), startEdit());
    if (k === "F2") return (e.preventDefault(), startEdit());
    if (k === "Tab") return (e.preventDefault(), select({ r: anchor.r, c: anchor.c + (e.shiftKey ? -1 : 1) }));
    if (k === "Delete" || k === "Backspace") return (e.preventDefault(), clear());
    if (k === "PageDown" || k === "PageUp") {
      e.preventDefault();
      const n = Math.floor(view.h / ROW_H) - 2;
      return select({ r: anchor.r + (k === "PageDown" ? n : -n), c: anchor.c }, e.shiftKey);
    }
    if (k.length === 1 && !mod && !e.altKey) {
      e.preventDefault();
      startEdit(k);
    }
  };

  /* ---------------- mouse ---------------- */

  const dragging = useRef<"select" | "fill" | null>(null);
  const [fillTo, setFillTo] = useState<Range | null>(null);
  const cellDown = (e: React.MouseEvent, p: Pos) => {
    if (e.button !== 0) return;
    if (editing && refMode) {
      // a formula being typed: the click adds a reference
      e.preventDefault();
      setEditing({ ...editing, value: editing.value + addr(p.r, p.c) });
      requestAnimationFrame(() => (editing.from === "bar" ? barRef : editRef).current?.focus());
      return;
    }
    if (editing) commit();
    e.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    select(p, e.shiftKey);
    dragging.current = "select";
  };
  const cellEnter = (p: Pos) => {
    if (dragging.current === "select") setHead(p);
    if (dragging.current === "fill") {
      const down = Math.abs(p.r - g.r2) >= Math.abs(p.c - g.c2);
      setFillTo(down ? { r1: g.r1, c1: g.c1, r2: Math.max(g.r2, p.r), c2: g.c2 } : { r1: g.r1, c1: g.c1, r2: g.r2, c2: Math.max(g.c2, p.c) });
    }
  };
  useEffect(() => {
    const up = () => {
      if (dragging.current === "fill" && fillTo) fill(fillTo);
      dragging.current = null;
      setFillTo(null);
    };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  });
  const resizeCol = (e: React.MouseEvent, c: number) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = colW(c);
    let w = w0;
    const move = (ev: MouseEvent) => {
      w = Math.max(36, Math.min(600, w0 + ev.clientX - x0));
      const th = scroller.current?.querySelector<HTMLElement>(`[data-col="${c}"]`);
      if (th) th.style.width = `${w}px`;
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      if (w !== w0) editSheet((s) => ({ ...s, colW: { ...s.colW, [c]: w } }), { label: `Resized column ${colName(c)}` });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  /* ---------------- whole-sheet actions ---------------- */

  const sortBy = (desc: boolean) => {
    const u = usedRange(sheet);
    const range = g.r2 > g.r1 ? { ...g, c1: Math.min(g.c1, u.c1), c2: Math.max(g.c2, u.c2) } : { r1: looksLikeHeader(book, sheet) ? 1 : 0, c1: 0, r2: u.r2, c2: u.c2 };
    editSheet((s) => sortRange(book, s, range, anchor.c, desc), { label: `Sorted by ${colName(anchor.c)} ${desc ? "Z→A" : "A→Z"}` });
  };
  const addChart = (type: ChartType) => {
    const range = g.r2 > g.r1 || g.c2 > g.c1 ? g : usedRange(sheet);
    const left = colLeft[Math.min(sheet.cols, range.c2 + 2)] ?? 600;
    const ch: SheetChart = { id: newId(), type, range: rangeText(range), title: `${sheet.cells[addr(range.r1, range.c1 + 1)]?.v ?? ""}`.slice(0, 40) || undefined, x: left, y: (range.r1 + 1) * ROW_H, w: 460, h: 280 };
    editSheet((s) => ({ ...s, charts: [...(s.charts ?? []), ch] }), { label: `Added a ${type} chart of ${ch.range}`, target: ch.id });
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
      await io.exportFile(f, fmt, sheet.id);
    } catch (e) {
      toast(`Export failed: ${(e as Error).message}`, "error");
    }
  };

  /* ---------------- render ---------------- */

  const stats = useMemo(() => {
    const nums: number[] = [];
    let filled = 0;
    if ((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > 200_000) return null;
    for (let r = g.r1; r <= g.r2; r++)
      for (let c = g.c1; c <= g.c2; c++) {
        const v = comp.get(sheet.id, r, c);
        if (v !== null && v !== "") filled++;
        if (typeof v === "number") nums.push(v);
      }
    if (!nums.length) return filled > 1 ? { count: filled } : null;
    const sum = nums.reduce((a, b) => a + b, 0);
    return { count: filled, nums: nums.length, sum, avg: sum / nums.length, min: Math.min(...nums), max: Math.max(...nums) };
  }, [comp, sheet.id, g.r1, g.c1, g.r2, g.c2]);

  const renderCell = (r: number, c: number) => {
    const k = addr(r, c);
    const cell = sheet.cells[k];
    const v: Value = cell ? comp.get(sheet.id, r, c) : null;
    const text = cell ? display(book, sheet, r, c) : "";
    const cs = cell?.v ? condStyle(book, sheet, r, c) : null;
    const s = cell?.s;
    const inSel = r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
    const isAnchor = r === anchor.r && c === anchor.c;
    const inFill = fillTo && r >= fillTo.r1 && r <= fillTo.r2 && c >= fillTo.c1 && c <= fillTo.c2;
    const err = typeof text === "string" && text.startsWith("#") && v !== null && typeof v === "object";
    const sticky = c < freezeC;
    return (
      <td
        key={c}
        data-cell={addr(r, c)}
        className={cx("cw-cell", inSel && "cw-cell-sel", isAnchor && "cw-cell-anchor", inFill && "cw-cell-fill", sticky && "cw-sticky-col", c === freezeC - 1 && "cw-freeze-edge-c")}
        style={{
          left: sticky ? colLeft[c] : undefined,
          background: cs?.bg ?? s?.bg,
          color: err ? "var(--color-bad)" : (cs?.color ?? s?.color),
          fontWeight: cs?.b || s?.b ? 600 : undefined,
          fontStyle: s?.i ? "italic" : undefined,
          textDecoration: s?.u ? "underline" : undefined,
          textAlign: s?.align ?? (typeof v === "number" || err ? "right" : typeof v === "boolean" ? "center" : "left"),
        }}
        onMouseDown={(e) => cellDown(e, { r, c })}
        onMouseEnter={() => cellEnter({ r, c })}
        onDoubleClick={() => startEdit()}
        title={err ? errorHelp(text) : undefined}
      >
        {isAnchor && editing?.from === "cell" ? (
          <input ref={editRef} value={editing.value} onChange={(e) => (setEditing({ ...editing, value: e.target.value }), setAc(0))} onKeyDown={editKeys} onBlur={() => !refMode && setTimeout(() => commit(), 0)} className="cw-cell-input" spellCheck={false} aria-label={`Edit ${k}`} />
        ) : (
          text
        )}
        {r === g.r2 && c === g.c2 && !editing && <span className="cw-fill-handle" onMouseDown={(e) => (e.stopPropagation(), e.preventDefault(), (dragging.current = "fill"))} title="Drag to fill" />}
      </td>
    );
  };

  const row = (r: number, frozen: boolean) => (
    <tr key={r} style={frozen ? { top: (visibleRows.indexOf(r) + 1) * ROW_H } : undefined} className={cx(frozen && "cw-sticky-row", r === freezeR - 1 && "cw-freeze-edge-r")}>
      <th className={cx("cw-rowhead", r >= g.r1 && r <= g.r2 && "cw-head-on")} onMouseDown={(e) => (e.preventDefault(), scroller.current?.focus({ preventScroll: true }), e.shiftKey ? setHead({ r, c: sheet.cols - 1 }) : (setAnchor({ r, c: 0 }), setHead({ r, c: sheet.cols - 1 })))}>
        {r + 1}
      </th>
      {Array.from({ length: sheet.cols }, (_, c) => renderCell(r, c))}
    </tr>
  );

  const frozenRows = visibleRows.filter((r) => r < freezeR);
  const topPad = first * ROW_H;
  const bottomPad = Math.max(0, (bodyRows.length - first - shown.length) * ROW_H);
  const activeFilters = Object.entries(sheet.filters ?? {}).filter(([, v]) => v.length);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* toolbar */}
      <div className="cw-toolbar" role="toolbar" aria-label="Spreadsheet" onMouseDown={(e) => (e.target as HTMLElement).closest("button") && e.preventDefault()}>
        <button className="cw-tool" onClick={() => undo(id)} disabled={!canUndo(id)} title="Undo (Ctrl+Z)" aria-label="Undo">
          <IconUndo size={14} />
        </button>
        <button className="cw-tool" onClick={() => redo(id)} disabled={!canRedo(id)} title="Redo (Ctrl+Y)" aria-label="Redo">
          <IconRedo size={14} />
        </button>
        <span className="cw-sep" />
        <GlassDropdown
          className="cw-select w-[118px]"
          value={cur?.f?.type ?? "auto"}
          onChange={(e) => {
            const t = e.target.value as NumberFormat["type"];
            setFormat(t === "auto" ? undefined : { type: t, dp: t === "percent" ? 0 : t === "number" || t === "currency" ? 2 : undefined, currency: t === "currency" ? (cur?.f?.currency ?? "$") : undefined }, `Formatted ${rangeText(g)} as ${t}`);
          }}
          aria-label="Number format"
        >
          <option value="auto">Automatic</option>
          <option value="number">Number</option>
          <option value="currency">Currency</option>
          <option value="percent">Percent</option>
          <option value="date">Date</option>
          <option value="text">Plain text</option>
        </GlassDropdown>
        {cur?.f?.type === "currency" && (
          <GlassDropdown className="cw-select w-[58px]" value={cur.f.currency ?? "$"} onChange={(e) => setFormat({ ...cur.f!, currency: e.target.value })} aria-label="Currency">
            {["$", "€", "£", "¥", "NOK", "SEK", "DKK", "CHF", "INR", "AUD", "CAD"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </GlassDropdown>
        )}
        <button className="cw-tool text-[11px]" title="Fewer decimals" onClick={() => styleSel((c) => ({ ...c, f: { type: c.f?.type && c.f.type !== "auto" ? c.f.type : "number", ...c.f, dp: Math.max(0, (c.f?.dp ?? 2) - 1) } }))}>
          .0
        </button>
        <button className="cw-tool text-[11px]" title="More decimals" onClick={() => styleSel((c) => ({ ...c, f: { type: c.f?.type && c.f.type !== "auto" ? c.f.type : "number", ...c.f, dp: Math.min(10, (c.f?.dp ?? 2) + 1) } }))}>
          .00
        </button>
        <span className="cw-sep" />
        <button className={cx("cw-tool font-bold", cur?.s?.b && "cw-tool-on")} onClick={() => toggle("b")} aria-label="Bold" title="Bold (Ctrl+B)">
          B
        </button>
        <button className={cx("cw-tool italic", cur?.s?.i && "cw-tool-on")} onClick={() => toggle("i")} aria-label="Italic" title="Italic (Ctrl+I)">
          I
        </button>
        <button className={cx("cw-tool underline", cur?.s?.u && "cw-tool-on")} onClick={() => toggle("u")} aria-label="Underline" title="Underline (Ctrl+U)">
          U
        </button>
        <Swatch label="Text colour" glyph="A" value={cur?.s?.color} onPick={(color) => setStyle({ color })} />
        <Swatch label="Fill colour" glyph="▇" value={cur?.s?.bg} onPick={(bg) => setStyle({ bg })} fill />
        {(["left", "center", "right"] as const).map((a) => (
          <button key={a} className={cx("cw-tool", cur?.s?.align === a && "cw-tool-on")} onClick={() => setStyle({ align: cur?.s?.align === a ? undefined : a })} aria-label={`Align ${a}`} title={`Align ${a}`}>
            <AlignGlyph a={a} />
          </button>
        ))}
        <span className="cw-sep" />
        <button className={cx("cw-tool px-2 text-[12.5px]", rulesOpen && "cw-tool-on")} onClick={() => setRulesOpen(!rulesOpen)} title="Conditional formatting">
          Rules{sheet.cond?.length ? ` ${sheet.cond.length}` : ""}
        </button>
        <Menu label="Sort">
          {(close) => (
            <>
              <button className="cw-menu-item" onClick={() => (close(), sortBy(false))}>
                Sort by {colName(anchor.c)}, A → Z
              </button>
              <button className="cw-menu-item" onClick={() => (close(), sortBy(true))}>
                Sort by {colName(anchor.c)}, Z → A
              </button>
              <button className="cw-menu-item" onClick={() => (close(), setFilterCol(anchor.c))}>
                Filter column {colName(anchor.c)}…
              </button>
              {activeFilters.length > 0 && (
                <button className="cw-menu-item" onClick={() => (close(), editSheet((s) => ({ ...s, filters: undefined }), { label: "Cleared filters" }))}>
                  Clear all filters
                </button>
              )}
            </>
          )}
        </Menu>
        <Menu label="Freeze">
          {(close) => (
            <>
              {[0, 1, 2, 3].map((n) => (
                <button key={`r${n}`} className={cx("cw-menu-item", freezeR === n && "text-fg")} onClick={() => (close(), editSheet((s) => ({ ...s, freeze: { rows: n, cols: freezeC } }), { label: n ? `Froze ${n} row${n > 1 ? "s" : ""}` : "Unfroze rows" }))}>
                  {freezeR === n ? "✓ " : ""}
                  {n ? `${n} row${n > 1 ? "s" : ""}` : "No rows"}
                </button>
              ))}
              <div className="my-1 h-px bg-line" />
              {[0, 1, 2].map((n) => (
                <button key={`c${n}`} className={cx("cw-menu-item", freezeC === n && "text-fg")} onClick={() => (close(), editSheet((s) => ({ ...s, freeze: { rows: freezeR, cols: n } }), { label: n ? `Froze ${n} column${n > 1 ? "s" : ""}` : "Unfroze columns" }))}>
                  {freezeC === n ? "✓ " : ""}
                  {n ? `${n} column${n > 1 ? "s" : ""}` : "No columns"}
                </button>
              ))}
            </>
          )}
        </Menu>
        <Menu label="Chart">
          {(close) =>
            (["bar", "line", "area", "pie", "doughnut", "scatter"] as ChartType[]).map((t) => (
              <button key={t} className="cw-menu-item" onClick={() => (close(), addChart(t))}>
                {t[0].toUpperCase() + t.slice(1)} chart of {g.r2 > g.r1 || g.c2 > g.c1 ? rangeText(g) : "the data"}
              </button>
            ))
          }
        </Menu>
        <Menu
          label={
            <>
              <IconSpark size={13} className="text-spark" /> Spark
            </>
          }
        >
          {(close) =>
            [
              ["Analyze trends & anomalies", `Analyze ${sheet.name}!${g.r2 > g.r1 ? rangeText(g) : rangeText(usedRange(sheet))} in “${title}” (id ${id}): trends, outliers and what stands out. Keep it short.`],
              ["Write a formula…", `In “${title}” (id ${id}), sheet ${sheet.name}, write a formula in ${addr(anchor.r, anchor.c)} that `],
              ["Fix errors in formulas", `Find and fix any formula errors in “${title}” (id ${id}) and tell me what was wrong.`],
              ["Highlight what matters", `Add conditional formatting to “${title}” (id ${id}), sheet ${sheet.name}, that makes the important numbers stand out.`],
              ["Chart the selection", `Make the clearest chart for ${sheet.name}!${rangeText(g)} in “${title}” (id ${id}).`],
              ["Fill with sample data", `Fill “${title}” (id ${id}), sheet ${sheet.name}, with a realistic sample dataset that fits its headers (or invent a useful one), with totals.`],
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
              <button className="cw-menu-item" onClick={() => (close(), void doExport("xlsx"))}>
                Excel workbook (.xlsx)
              </button>
              <button className="cw-menu-item" onClick={() => (close(), void doExport("csv"))}>
                This sheet as .csv
              </button>
            </>
          )}
        </Menu>
      </div>

      {/* formula bar */}
      <div className="cw-fbar">
        <input
          className="cw-namebox"
          key={rangeText(g)}
          defaultValue={rangeText(g)}
          aria-label="Go to cell"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const r = parseRange(e.currentTarget.value.toUpperCase(), sheet.rows);
            if (r) {
              setAnchor({ r: r.r1, c: r.c1 });
              setHead({ r: r.r2, c: r.c2 });
              scroller.current?.focus();
            }
          }}
        />
        <span className="cw-fx">fx</span>
        <div className="relative min-w-0 flex-1">
          <input
            ref={barRef}
            value={editing ? editing.value : (cur?.v ?? "")}
            onFocus={() => !editing && startEdit(undefined, "bar")}
            onChange={(e) => (setEditing({ value: e.target.value, from: editing?.from ?? "bar" }), setAc(0))}
            onKeyDown={editKeys}
            onBlur={() => editing?.from === "bar" && !refMode && setTimeout(() => commit(), 0)}
            className="cw-fbar-input"
            spellCheck={false}
            aria-label="Cell contents"
            placeholder="Type a value, or = for a formula"
          />
          {editing && (matches.length > 0 || inside) && (
            <div className="cw-float cw-ac" onMouseDown={(e) => e.preventDefault()}>
              {matches.map((n, i) => (
                <button key={n} className={cx("cw-ac-item", i === ac && "cw-ac-on")} onClick={() => takeFunction(n)}>
                  <b>{n}</b>
                  <span>{FUNCTION_HELP[n].replace(/^[A-Z]+/, "")}</span>
                </button>
              ))}
              {!matches.length && inside && FUNCTION_HELP[inside] && <div className="cw-ac-sig">{FUNCTION_HELP[inside]}</div>}
              {matches.length > 0 && <div className="cw-ac-sig">Tab to insert · ↑↓ to choose</div>}
            </div>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={scroller} className="cw-grid-scroll relative min-w-0 flex-1 overflow-auto outline-none" tabIndex={0} onKeyDown={onKeyDown} aria-label={`${sheet.name} grid`}>
          <table className="cw-table-grid" style={{ width: totalW }}>
            <colgroup>
              <col style={{ width: HEAD_W }} />
              {Array.from({ length: sheet.cols }, (_, c) => (
                <col key={c} data-col={c} style={{ width: colW(c) }} />
              ))}
            </colgroup>
            <thead>
              <tr className="cw-sticky-row" style={{ top: 0 }}>
                <th className="cw-corner" onMouseDown={(e) => (e.preventDefault(), setAnchor({ r: 0, c: 0 }), setHead({ r: sheet.rows - 1, c: sheet.cols - 1 }))} />
                {Array.from({ length: sheet.cols }, (_, c) => (
                  <th
                    key={c}
                    className={cx("cw-colhead", c >= g.c1 && c <= g.c2 && "cw-head-on", c < freezeC && "cw-sticky-col")}
                    style={{ left: c < freezeC ? colLeft[c] : undefined }}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      scroller.current?.focus({ preventScroll: true });
                      if (e.shiftKey) setHead({ r: sheet.rows - 1, c });
                      else {
                        setAnchor({ r: 0, c });
                        setHead({ r: sheet.rows - 1, c });
                      }
                    }}
                  >
                    {colName(c)}
                    {sheet.filters?.[c]?.length ? (
                      <button className="cw-filter-on" onMouseDown={(e) => (e.stopPropagation(), setFilterCol(c))} title="Filtered">
                        ▼
                      </button>
                    ) : null}
                    <span className="cw-col-resize" onMouseDown={(e) => resizeCol(e, c)} />
                  </th>
                ))}
              </tr>
              {frozenRows.map((r) => row(r, true))}
            </thead>
            <tbody>
              {topPad > 0 && (
                <tr style={{ height: topPad }}>
                  <td colSpan={sheet.cols + 1} />
                </tr>
              )}
              {shown.map((r) => row(r, false))}
              {bottomPad > 0 && (
                <tr style={{ height: bottomPad }}>
                  <td colSpan={sheet.cols + 1} />
                </tr>
              )}
            </tbody>
          </table>
          {(sheet.charts ?? []).map((ch) => (
            <FloatingChart key={ch.id} ch={ch} book={book} sheet={sheet} spark={cursor?.target === ch.id} onChange={(next, label) => editSheet((s) => ({ ...s, charts: (s.charts ?? []).map((x) => (x.id === ch.id ? next : x)) }), label ? { label, target: ch.id } : { coalesce: `chart:${ch.id}` })} onRemove={() => editSheet((s) => ({ ...s, charts: (s.charts ?? []).filter((x) => x.id !== ch.id) }), { label: "Removed a chart" })} />
          ))}
          {cursor && !(sheet.charts ?? []).some((c) => c.id === cursor.target) && <span className="cw-spark-cursor sticky left-2 top-2 !absolute">Spark · {cursor.label}</span>}
        </div>
        {rulesOpen && <RulesPanel sheet={sheet} sel={rangeText(g)} onClose={() => setRulesOpen(false)} onChange={(cond, label) => editSheet((s) => ({ ...s, cond }), { label })} />}
        {filterCol !== null && <FilterPanel book={book} sheet={sheet} col={filterCol} onClose={() => setFilterCol(null)} onChange={(vals) => editSheet((s) => ({ ...s, filters: { ...s.filters, [filterCol]: vals } }), { label: `Filtered column ${colName(filterCol)}` })} />}
      </div>

      {/* tabs and the quick summary */}
      <div className="cw-sheet-tabs">
        {book.sheets.map((s) => (
          <SheetTab
            key={s.id}
            s={s}
            on={s.id === sheet.id}
            only={book.sheets.length === 1}
            onPick={() => (setSheetId(s.id), setAnchor({ r: 0, c: 0 }), setHead({ r: 0, c: 0 }))}
            onRename={(name) => editBook((b) => ({ ...b, sheets: b.sheets.map((x) => (x.id === s.id ? { ...x, name } : x)) }), { label: `Renamed a sheet to ${name}` })}
            onDuplicate={() => {
              const copy = { ...structuredClone(s), id: newId(), name: `${s.name} copy` };
              editBook((b) => ({ ...b, sheets: [...b.sheets, copy] }), { label: `Duplicated ${s.name}` });
              setSheetId(copy.id);
            }}
            onDelete={() => editBook((b) => ({ ...b, sheets: b.sheets.filter((x) => x.id !== s.id) }), { label: `Deleted ${s.name}` })}
          />
        ))}
        <button
          className="cw-tool px-2 text-[13px]"
          title="Add a sheet"
          onClick={() => {
            const n = blankSheet(`Sheet ${book.sheets.length + 1}`);
            editBook((b) => ({ ...b, sheets: [...b.sheets, n] }), { label: "Added a sheet" });
            setSheetId(n.id);
          }}
        >
          +
        </button>
        <span className="flex-1" />
        {activeFilters.length > 0 && <span className="text-spark">{hidden.size} rows hidden by filters</span>}
        {stats && (
          <span className="cw-stats">
            {"sum" in stats && stats.sum !== undefined ? (
              <>
                <span>Sum {fmtNum(stats.sum)}</span>
                <span>Average {fmtNum(stats.avg!)}</span>
                <span>Min {fmtNum(stats.min!)}</span>
                <span>Max {fmtNum(stats.max!)}</span>
                <span>Count {stats.count}</span>
              </>
            ) : (
              <span>Count {stats.count}</span>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

const fmtNum = (n: number) => (Math.abs(n) >= 1e6 ? n.toExponential(3) : n.toLocaleString("en-US", { maximumFractionDigits: 4 }));
const clean = <T extends object>(o: T): T | undefined => {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false && v !== "")) as T;
  return Object.keys(out).length ? out : undefined;
};
const inRange = (k: string, g: Range) => {
  const p = parseAddr(k);
  return !!p && p.r >= g.r1 && p.r <= g.r2 && p.c >= g.c1 && p.c <= g.c2;
};
const looksLikeHeader = (book: BookData, s: Sheet) => {
  const comp = compute(book);
  const u = usedRange(s);
  let text = 0;
  let numsBelow = 0;
  for (let c = 0; c <= u.c2; c++) {
    if (typeof comp.get(s.id, 0, c) === "string") text++;
    if (typeof comp.get(s.id, 1, c) === "number") numsBelow++;
  }
  return text > 0 && (numsBelow > 0 || text === u.c2 + 1);
};
function errorHelp(code: string): string {
  return (
    {
      "#DIV/0!": "Divided by zero",
      "#REF!": "Refers to a cell that isn't there",
      "#NAME?": "Unknown function or name",
      "#VALUE!": "The wrong kind of value",
      "#N/A": "Not found",
      "#CYCLE!": "The formula refers to itself",
      "#NUM!": "The number is out of range",
      "#ERROR!": "The formula can't be read",
    } as Record<string, string>
  )[code] ?? "Error";
}

function AlignGlyph({ a }: { a: "left" | "center" | "right" }) {
  const lines = a === "left" ? [[3, 12], [3, 9], [3, 11]] : a === "center" ? [[2, 12], [4, 8], [3, 10]] : [[2, 12], [6, 8], [4, 10]];
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      {lines.map(([x, w], i) => (
        <rect key={i} x={x} y={3 + i * 4} width={w} height={1.6} rx={0.8} fill="currentColor" />
      ))}
    </svg>
  );
}

const PALETTE = ["", "#fde68a", "#bbf7d0", "#bfdbfe", "#fecaca", "#e9d5ff", "#fed7aa", "#e5e7eb", "#15803d", "#b91c1c", "#1d4ed8", "#a16207", "#7c3aed", "#111827"];

function Swatch({ label, glyph, value, onPick, fill }: { label: string; glyph: string; value?: string; onPick: (v: string | undefined) => void; fill?: boolean }) {
  return (
    <Menu
      label={
        <span className="flex flex-col items-center leading-none" title={label}>
          <span className={fill ? "text-[11px]" : "text-[12.5px] font-semibold"}>{glyph}</span>
          <span className="mt-0.5 h-[3px] w-3.5 rounded-sm" style={{ background: value || "var(--color-line-strong)" }} />
        </span>
      }
    >
      {(close) => (
        <div className="grid w-[188px] grid-cols-7 gap-1 p-1">
          {PALETTE.map((c) => (
            <button key={c || "none"} className="cw-swatch !size-6" style={{ background: c || "transparent" }} title={c || "None"} aria-label={c || "None"} onClick={() => (close(), onPick(c || undefined))}>
              {!c && "×"}
            </button>
          ))}
          <input type="color" className="cw-color col-span-7 !w-full" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#888888"} onChange={(e) => onPick(e.target.value)} aria-label="Custom colour" />
        </div>
      )}
    </Menu>
  );
}

/* ---------------- a chart over the grid ---------------- */

function FloatingChart({ ch, book, sheet, spark, onChange, onRemove }: { ch: SheetChart; book: BookData; sheet: Sheet; spark: boolean; onChange: (c: SheetChart, label?: string) => void; onRemove: () => void }) {
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [edit, setEdit] = useState(false);
  const b = box ?? ch;
  const data = useMemo(() => chartFor(book, sheet, ch.range, ch.type), [book, sheet, ch.range, ch.type]);
  const drag = (e: React.MouseEvent, mode: "move" | "size") => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let next = { x: ch.x, y: ch.y, w: ch.w, h: ch.h };
    const move = (ev: MouseEvent) => {
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      next = mode === "move" ? { ...next, x: Math.max(0, ch.x + dx), y: Math.max(0, ch.y + dy) } : { ...next, w: Math.max(220, ch.w + dx), h: Math.max(160, ch.h + dy) };
      setBox(next);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setBox(null);
      if (next.x !== ch.x || next.y !== ch.y || next.w !== ch.w || next.h !== ch.h) onChange({ ...ch, ...next }, mode === "move" ? "Moved a chart" : "Resized a chart");
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
  return (
    <div className={cx("cw-chart-float", spark && "cw-el-spark")} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="cw-chart-bar" onMouseDown={(e) => drag(e, "move")}>
        <span className="truncate">{ch.title || `${ch.type} · ${ch.range}`}</span>
        <button className="cw-mini" onMouseDown={(e) => e.stopPropagation()} onClick={() => setEdit(!edit)} title="Chart settings">
          ⚙
        </button>
        <button className="cw-mini" onMouseDown={(e) => e.stopPropagation()} onClick={onRemove} title="Remove chart" aria-label="Remove chart">
          <IconX size={10} />
        </button>
      </div>
      {edit ? (
        <div className="space-y-2 p-3 text-[12px]" onMouseDown={(e) => e.stopPropagation()}>
          <label className="cw-field">
            <span>Type</span>
            <GlassDropdown value={ch.type} onChange={(e) => onChange({ ...ch, type: e.target.value as ChartType }, "Changed a chart's type")} className="cw-select">
              {(["bar", "line", "area", "pie", "doughnut", "scatter"] as ChartType[]).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </GlassDropdown>
          </label>
          <label className="cw-field">
            <span>Data range</span>
            <input defaultValue={ch.range} onBlur={(e) => parseRange(e.target.value) && onChange({ ...ch, range: e.target.value.toUpperCase() }, `Charted ${e.target.value.toUpperCase()}`)} className="cw-input" />
          </label>
          <label className="cw-field">
            <span>Title</span>
            <input defaultValue={ch.title ?? ""} onBlur={(e) => onChange({ ...ch, title: e.target.value || undefined }, "Renamed a chart")} className="cw-input" />
          </label>
          {ch.type === "bar" && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={!!ch.stacked} onChange={(e) => onChange({ ...ch, stacked: e.target.checked || undefined }, "Changed a chart")} /> Stacked
            </label>
          )}
          <button className="cw-btn w-full" onClick={() => setEdit(false)}>
            Done
          </button>
        </div>
      ) : (
        <div className="relative flex-1">
          <Chart data={data} width={b.w - 2} height={b.h - 30} title={ch.title} stacked={ch.stacked} colors={{ fg: "var(--color-fg)", muted: "var(--color-faint)", grid: "var(--color-line)" }} />
          <span className="cw-chart-size" onMouseDown={(e) => drag(e, "size")} />
        </div>
      )}
    </div>
  );
}

/* ---------------- conditional formatting ---------------- */

const OPS: [CondRule["op"], string][] = [
  [">", "Greater than"],
  ["<", "Less than"],
  [">=", "At least"],
  ["<=", "At most"],
  ["=", "Equal to"],
  ["!=", "Not equal to"],
  ["between", "Between"],
  ["contains", "Text contains"],
  ["empty", "Is empty"],
  ["notEmpty", "Isn't empty"],
  ["scale", "Colour scale (low red → high green)"],
];
const STYLES: { name: string; style: CondRule["style"] }[] = [
  { name: "Green", style: { bg: "#bbf7d0", color: "#14532d" } },
  { name: "Red", style: { bg: "#fecaca", color: "#7f1d1d" } },
  { name: "Yellow", style: { bg: "#fde68a", color: "#713f12" } },
  { name: "Blue", style: { bg: "#bfdbfe", color: "#1e3a8a" } },
  { name: "Bold", style: { b: true } },
];

function RulesPanel({ sheet, sel, onClose, onChange }: { sheet: Sheet; sel: string; onClose: () => void; onChange: (c: CondRule[], label: string) => void }) {
  const rules = sheet.cond ?? [];
  const [draft, setDraft] = useState<CondRule>({ id: newId(), range: sel, op: ">", value: "", style: STYLES[0].style });
  useEffect(() => setDraft((d) => ({ ...d, range: sel })), [sel]);
  const needs = !["empty", "notEmpty", "scale"].includes(draft.op);
  return (
    <aside className="cw-side-panel w-[280px]">
      <div className="flex items-center px-3 pb-2">
        <div className="cw-panel-title flex-1 !p-0">Conditional formatting</div>
        <button className="cw-mini" onClick={onClose} aria-label="Close">
          <IconX size={11} />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
        {rules.map((r) => (
          <div key={r.id} className="cw-comment flex items-center gap-2">
            <span className="grid size-6 flex-none place-items-center rounded text-[11px] font-semibold" style={r.op === "scale" ? { background: "linear-gradient(90deg,#f87171,#facc15,#4ade80)" } : { background: r.style.bg, color: r.style.color, fontWeight: r.style.b ? 700 : 400 }}>
              A
            </span>
            <span className="min-w-0 flex-1 text-[12px]">
              <b>{r.range}</b> · {OPS.find((o) => o[0] === r.op)?.[1].toLowerCase()} {r.value ?? ""}
              {r.op === "between" ? ` and ${r.value2 ?? ""}` : ""}
            </span>
            <button className="cw-mini" onClick={() => onChange(rules.filter((x) => x.id !== r.id), "Removed a formatting rule")} aria-label="Remove rule">
              <IconX size={10} />
            </button>
          </div>
        ))}
        <form
          className="cw-comment space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!parseRange(draft.range)) return;
            onChange([...rules, { ...draft, range: draft.range.toUpperCase() }], `Added a formatting rule on ${draft.range.toUpperCase()}`);
            setDraft({ ...draft, id: newId(), value: "", value2: "" });
          }}
        >
          <div className="text-[12px] font-medium">New rule</div>
          <label className="cw-field">
            <span>Cells</span>
            <input value={draft.range} onChange={(e) => setDraft({ ...draft, range: e.target.value })} className="cw-input" />
          </label>
          <label className="cw-field">
            <span>When</span>
            <GlassDropdown value={draft.op} onChange={(e) => setDraft({ ...draft, op: e.target.value as CondRule["op"] })} className="cw-select">
              {OPS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </GlassDropdown>
          </label>
          {needs && (
            <div className="flex gap-1.5">
              <input value={draft.value ?? ""} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder="Value" className="cw-input min-w-0 flex-1" />
              {draft.op === "between" && <input value={draft.value2 ?? ""} onChange={(e) => setDraft({ ...draft, value2: e.target.value })} placeholder="and" className="cw-input min-w-0 flex-1" />}
            </div>
          )}
          {draft.op !== "scale" && (
            <div className="flex flex-wrap gap-1">
              {STYLES.map((s) => (
                <button type="button" key={s.name} onClick={() => setDraft({ ...draft, style: s.style })} className={cx("h-6 rounded px-2 text-[11.5px]", JSON.stringify(draft.style) === JSON.stringify(s.style) && "ring-2 ring-tint/40")} style={{ background: s.style.bg ?? "transparent", color: s.style.color, fontWeight: s.style.b ? 700 : 400, border: s.style.bg ? undefined : "1px solid var(--color-line-strong)" }}>
                  {s.name}
                </button>
              ))}
            </div>
          )}
          <button type="submit" className="cw-btn cw-btn-primary w-full" disabled={needs && !draft.value}>
            Add rule
          </button>
        </form>
      </div>
    </aside>
  );
}

/* ---------------- filtering a column ---------------- */

function FilterPanel({ book, sheet, col, onClose, onChange }: { book: BookData; sheet: Sheet; col: number; onClose: () => void; onChange: (hidden: string[]) => void }) {
  const u = usedRange(sheet);
  const values = useMemo(() => {
    const m = new Map<string, number>();
    for (let r = 1; r <= u.r2; r++) {
      const v = display(book, sheet, r, col);
      m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [book, sheet, col, u.r2]);
  const off = new Set(sheet.filters?.[col] ?? []);
  const [q, setQ] = useState("");
  return (
    <aside className="cw-side-panel w-[240px]">
      <div className="flex items-center px-3 pb-2">
        <div className="cw-panel-title flex-1 !p-0">Filter column {colName(col)}</div>
        <button className="cw-mini" onClick={onClose} aria-label="Close">
          <IconX size={11} />
        </button>
      </div>
      <div className="flex gap-1 px-3 pb-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search values" className="cw-input min-w-0 flex-1" />
      </div>
      <div className="flex gap-1 px-3 pb-2">
        <button className="cw-btn flex-1" onClick={() => onChange([])}>
          Show all
        </button>
        <button className="cw-btn flex-1" onClick={() => onChange(values.map((v) => v[0]))}>
          Hide all
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {values
          .filter(([v]) => !q || v.toLowerCase().includes(q.toLowerCase()))
          .map(([v, n]) => (
            <label key={v} className="flex h-7 items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={!off.has(v)} onChange={(e) => onChange(e.target.checked ? [...off].filter((x) => x !== v) : [...off, v])} />
              <span className="min-w-0 flex-1 truncate">{v === "" ? <i className="text-faint">(empty)</i> : v}</span>
              <span className="text-[11px] text-faint">{n}</span>
            </label>
          ))}
        <p className="pt-2 text-[11px] leading-relaxed text-faint">The first row is treated as headers and always stays visible.</p>
      </div>
    </aside>
  );
}

/* ---------------- a sheet tab ---------------- */

function SheetTab({ s, on, only, onPick, onRename, onDuplicate, onDelete }: { s: Sheet; on: boolean; only: boolean; onPick: () => void; onRename: (n: string) => void; onDuplicate: () => void; onDelete: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  return (
    <div className="relative">
      {renaming ? (
        <input autoFocus defaultValue={s.name} onBlur={(e) => (setRenaming(false), e.target.value.trim() && e.target.value.trim() !== s.name && onRename(e.target.value.trim().slice(0, 60)))} onKeyDown={(e) => (e.key === "Enter" ? e.currentTarget.blur() : e.key === "Escape" && setRenaming(false))} className="cw-input h-7 w-28" />
      ) : (
        <button className={cx("cw-sheet-tab", on && "cw-sheet-tab-on")} onClick={onPick} onDoubleClick={() => setRenaming(true)} onContextMenu={(e) => (e.preventDefault(), setMenu(true))} title="Double-click to rename, right-click for more">
          {s.name}
        </button>
      )}
      {menu && (
        <div className="cw-float bottom-9 left-0 w-40 p-1" onMouseLeave={() => setMenu(false)} style={{ position: "absolute" }}>
          <button className="cw-menu-item" onClick={() => (setMenu(false), setRenaming(true))}>
            Rename
          </button>
          <button className="cw-menu-item" onClick={() => (setMenu(false), onDuplicate())}>
            Duplicate
          </button>
          <button className="cw-menu-item hover:!text-bad" disabled={only} onClick={() => (setMenu(false), onDelete())}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
