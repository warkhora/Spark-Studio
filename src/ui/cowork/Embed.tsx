/* A live piece of a Spark Sheet inside a document or a slide: one of its charts, or a range as a table.
   It reads the sheet as it is now, so it changes when the sheet does. A Spark Motion animation
   plays here live, frame by frame. */

import { parseRange } from "@/core/cowork/formula";
import { chartFor, display, sheetByName } from "@/core/cowork/sheets";
import type { BookData, Embed, MotionData } from "@/core/cowork/types";
import { openFile, useCowork } from "@/state/cowork";
import { Chart, type ChartColors } from "./Chart";
import { MotionPlayer } from "./motion/Player";

export function EmbedView({ embed, width, height, colors, font, onOpen = true }: { embed: Embed; width: number; height: number; colors: ChartColors; font?: string; onOpen?: boolean }) {
  const f = useCowork((s) => s.files[embed.file]);
  if (f?.kind === "motion") {
    const m = f.data as MotionData;
    // small copies (thumbnails) hold still; the rest play
    return (
      <div className="relative overflow-hidden rounded-md" style={{ width, height }}>
        <MotionPlayer data={m} width={width} height={height} playing={width >= 220} />
        {onOpen && (
          <button onClick={() => openFile(f.id)} className="cw-embed-link" title={`Open ${f.title}`}>
            {f.title}
          </button>
        )}
      </div>
    );
  }
  if (!f || f.kind !== "sheet")
    return (
      <div className="grid h-full place-items-center rounded-lg border border-dashed text-[12px]" style={{ width, height, borderColor: colors.grid, color: colors.muted }}>
        The linked spreadsheet isn't here.
      </div>
    );
  const book = f.data as BookData;
  const sheet = sheetByName(book, embed.sheet) ?? book.sheets[0];
  const chart = embed.chart ? book.sheets.flatMap((s) => (s.charts ?? []).map((c) => ({ c, s }))).find((x) => x.c.id === embed.chart) : undefined;
  const link = onOpen ? (
    <button onClick={() => openFile(f.id)} className="cw-embed-link" title={`Open ${f.title}`}>
      {f.title}
    </button>
  ) : null;
  if (chart) {
    return (
      <div className="relative" style={{ width, height }}>
        <Chart data={chartFor(book, chart.s, chart.c.range, chart.c.type)} width={width} height={height} title={chart.c.title} colors={colors} font={font} stacked={chart.c.stacked} />
        {link}
      </div>
    );
  }
  const g = parseRange(embed.range ?? "A1:D6", sheet.rows) ?? { r1: 0, c1: 0, r2: 5, c2: 3 };
  const rows = Array.from({ length: Math.min(40, g.r2 - g.r1 + 1) }, (_, i) => g.r1 + i);
  const cols = Array.from({ length: Math.min(12, g.c2 - g.c1 + 1) }, (_, i) => g.c1 + i);
  return (
    <div className="relative overflow-hidden" style={{ width, maxHeight: height }}>
      <table className="cw-embed-table" style={{ color: colors.fg, borderColor: colors.grid, fontFamily: font }}>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r}>
              {cols.map((c) => {
                const t = display(book, sheet, r, c);
                const Cell = i === 0 ? "th" : "td";
                return (
                  <Cell key={c} style={{ borderColor: colors.grid, textAlign: /^[-$€£¥]?[\d,.]+%?$/.test(t) ? "right" : "left" }}>
                    {t}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {link}
    </div>
  );
}
