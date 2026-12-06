/* Just enough of a source-map reader to turn "bundle.js:210:14" back into "src/App.tsx:12:5". */

export interface RawMap {
  sources: string[];
  mappings: string;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const decoded = new WeakMap<RawMap, number[][][]>();

function decode(map: RawMap): number[][][] {
  let lines = decoded.get(map);
  if (lines) return lines;
  let src = 0;
  let line = 0;
  let col = 0;
  lines = map.mappings.split(";").map((row) => {
    let gen = 0;
    const out: number[][] = [];
    for (const seg of row.split(",")) {
      if (!seg) continue;
      const f: number[] = [];
      let v = 0;
      let shift = 0;
      for (const ch of seg) {
        const d = B64.indexOf(ch);
        v |= (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          f.push(v & 1 ? -(v >> 1) : v >> 1);
          v = shift = 0;
        }
      }
      gen += f[0];
      if (f.length < 4) continue;
      src += f[1];
      line += f[2];
      col += f[3];
      out.push([gen, src, line, col]);
    }
    return out;
  });
  decoded.set(map, lines);
  return lines;
}

/** 1-based line and column in the bundle → the same in the source */
export function originalPosition(map: RawMap, line: number, column: number): { source: string; line: number; column: number } | null {
  const row = decode(map)[line - 1];
  if (!row?.length) return null;
  let hit = row[0];
  for (const seg of row) {
    if (seg[0] > column - 1) break;
    hit = seg;
  }
  return { source: map.sources[hit[1]] ?? "", line: hit[2] + 1, column: hit[3] + 1 };
}
