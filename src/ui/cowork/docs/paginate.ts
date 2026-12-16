/**
 * A4 pagination for Spark Docs.
 *
 * The document is one continuous flow of blocks laid over a stack of A4 sheets. After every
 * layout change we read the flow's natural layout (all pushes switched off), walk the blocks
 * the way a printer would, and write back two kinds of push:
 *  - a block that would cross into a page's bottom margin moves down to the next page's top
 *    margin (a margin-top on the block, through --push);
 *  - a long paragraph is split between lines instead: a float with a shape-outside polygon
 *    on its editable leaves the lines above the break alone and pushes the rest past the gap.
 * Both live on attributes React never manages, so re-renders don't wipe them, and they are
 * recomputed from scratch each pass, so deleting text flows lines back up.
 */

export const LINE = 15.5 * 1.65; // body font-size × line-height (cowork.css)
export const MARGIN_LINES = 3;
export const GAP = 28;

export type Geometry = { width: number; height: number; gap: number; top: number; bottom: number; side: number };

/** sheet size for the space the scroller has: A4 portrait (210 × 297), at most 794px wide (A4 at 96 dpi) */
export function geometry(avail: number): Geometry {
  const width = Math.round(Math.max(300, Math.min(794, avail - 48)));
  const height = Math.round((width * 297) / 210);
  const side = width >= 640 ? 72 : Math.max(22, Math.round(width * 0.075));
  const margin = Math.round(LINE * MARGIN_LINES);
  return { width, height, gap: GAP, top: margin, bottom: margin, side };
}

const pitch = (g: Geometry) => g.height + g.gap;
const pageOf = (g: Geometry, y: number) => Math.max(0, Math.floor(y / pitch(g)));
const contentTop = (g: Geometry, p: number) => p * pitch(g) + g.top;
const contentBottom = (g: Geometry, p: number) => p * pitch(g) + g.height - g.bottom;

type Line = { t: number; b: number };

/** the line boxes of an editable, relative to its content-box top */
function linesOf(ed: HTMLElement): Line[] {
  const cs = getComputedStyle(ed);
  const box = ed.getBoundingClientRect();
  const origin = box.top + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
  const lh = parseFloat(cs.lineHeight) || LINE;
  const r = document.createRange();
  r.selectNodeContents(ed);
  const out: Line[] = [];
  for (const rect of Array.from(r.getClientRects())) {
    if (rect.height === 0 && rect.width === 0) continue;
    const mid = rect.top + rect.height / 2 - origin;
    const lead = Math.max(0, (lh - rect.height) / 2);
    const t = rect.top - lead - origin;
    const b = rect.bottom + lead - origin;
    const same = out.find((l) => mid > l.t && mid < l.b);
    if (same) {
      same.t = Math.min(same.t, t);
      same.b = Math.max(same.b, b);
    } else out.push({ t, b });
  }
  return out.sort((a, b) => a.t - b.t);
}

const ownEditable = (block: HTMLElement) => {
  for (const ed of Array.from(block.querySelectorAll<HTMLElement>(".cw-editable"))) {
    if (ed.closest("[data-block]") === block && !ed.closest(".cw-gutter")) return ed;
  }
  return null;
};

type Push = { el: HTMLElement; margin: number };
type Split = { ed: HTMLElement; bands: [number, number][]; height: number };

/**
 * Lay the flow out on pages. Returns how many sheets it needs.
 * `flow` holds the title, then one child per block ([data-block]), then the end filler (.cw-page-end).
 */
export function paginate(flow: HTMLElement, g: Geometry): number {
  flow.setAttribute("data-measure", "");
  const origin = flow.getBoundingClientRect().top;
  const kids = Array.from(flow.children) as HTMLElement[];
  const end = kids.find((k) => k.classList.contains("cw-page-end")) ?? null;
  const items = kids.filter((k) => k !== end);
  const nat = items.map((el) => {
    const r = el.getBoundingClientRect();
    return { el, top: r.top - origin, bottom: r.bottom - origin };
  });
  // (natural layout is still in place: nothing is written until the walk is done)
  const eds = new Map<HTMLElement, { ed: HTMLElement; top: number; lines: Line[] } | null>();
  const edInfo = (block: HTMLElement) => {
    if (!eds.has(block)) {
      const ed = ownEditable(block);
      let info: { ed: HTMLElement; top: number; lines: Line[] } | null = null;
      if (ed && ed.textContent) {
        const cs = getComputedStyle(ed);
        const top = ed.getBoundingClientRect().top - origin + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
        info = { ed, top, lines: linesOf(ed) };
      }
      eds.set(block, info);
    }
    return eds.get(block) ?? null;
  };
  const pushes: Push[] = [];
  const splits: Split[] = [];

  let shift = 0;
  let prevBottom = g.top;
  let force = false;
  for (const it of nat) {
    const isBlock = it.el.hasAttribute("data-block");
    let top = it.top + shift;
    let bottom = it.bottom + shift;
    const p = pageOf(g, top);
    let target: number | null = null;

    if (isBlock && (top > contentBottom(g, p) - 1 || (force && top > contentTop(g, p) + 1))) target = contentTop(g, p + 1);
    force = false;

    if (target === null && isBlock && bottom > contentBottom(g, p) + 0.5) {
      // it crosses the bottom margin: split between lines when it's text, else move it down
      const info = edInfo(it.el);
      const firstFits = info && info.lines.length > 1 && info.top + shift + info.lines[0].b <= contentBottom(g, p) + 0.5;
      if (!firstFits) {
        const tall = bottom - top > g.height - g.top - g.bottom;
        if (!(tall && top <= contentTop(g, p) + 1)) target = contentTop(g, p + 1);
      }
    }

    if (target !== null) {
      const delta = target - top;
      pushes.push({ el: it.el, margin: Math.max(0, target - prevBottom) });
      shift += delta;
      top += delta;
      bottom += delta;
    }

    // split text that still runs past the bottom margin (possibly over several pages)
    if (isBlock && bottom > contentBottom(g, pageOf(g, top)) + 0.5) {
      const info = edInfo(it.el);
      if (info && info.lines.length > 1) {
        const bands: [number, number][] = [];
        let extra = 0;
        const edTop = info.top + (top - it.top); // the editable moves with its block
        info.lines.forEach((ln, i) => {
          const lt = edTop + extra + ln.t;
          const lb = edTop + extra + ln.b;
          const lp = pageOf(g, lt);
          if (i > 0 && (lb > contentBottom(g, lp) + 0.5 || lt > contentBottom(g, lp))) {
            const next = contentTop(g, lp + 1);
            const h = next - lt;
            if (h > 0) {
              // start the band 1px inside this line: touching the line above would push that one too
              bands.push([ln.t + extra + 1, h - 1]);
              extra += h;
            }
          }
        });
        if (bands.length) {
          const last = bands[bands.length - 1];
          splits.push({ ed: info.ed, bands, height: last[0] + last[1] });
          shift += extra;
          bottom += extra;
        }
      }
    }

    if (it.el.classList.contains("cw-b-pagebreak")) force = true;
    prevBottom = bottom;
  }

  flow.removeAttribute("data-measure");

  // write: pushes
  const pushed = new Set(pushes.map((x) => x.el));
  for (const el of Array.from(flow.querySelectorAll<HTMLElement>(":scope > [data-push]"))) {
    if (!pushed.has(el)) {
      el.removeAttribute("data-push");
      el.style.removeProperty("--push");
    }
  }
  for (const { el, margin } of pushes) {
    el.setAttribute("data-push", "");
    el.style.setProperty("--push", `${margin.toFixed(2)}px`);
  }
  // write: line splits
  const split = new Set(splits.map((x) => x.ed));
  for (const ed of Array.from(flow.querySelectorAll<HTMLElement>("[data-brk]"))) {
    if (!split.has(ed)) {
      ed.removeAttribute("data-brk");
      ed.style.removeProperty("--brk-h");
      ed.style.removeProperty("--brk-shape");
    }
  }
  for (const { ed, bands, height } of splits) {
    const pts = ["0 0"];
    for (const [y, h] of bands) pts.push(`0 ${y.toFixed(2)}px`, `100% ${y.toFixed(2)}px`, `100% ${(y + h).toFixed(2)}px`, `0 ${(y + h).toFixed(2)}px`);
    ed.setAttribute("data-brk", "");
    ed.style.setProperty("--brk-h", `${height.toFixed(2)}px`);
    ed.style.setProperty("--brk-shape", `polygon(${pts.join(", ")})`);
  }

  // pages: up to the one holding the last line; the end filler takes the rest of that page
  const pages = pageOf(g, Math.max(g.top, prevBottom - 1)) + 1;
  if (end) end.style.height = `${Math.max(48, contentBottom(g, pages - 1) - prevBottom)}px`;
  return pages;
}
