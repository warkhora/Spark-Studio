/* What changed between two texts, line by line. */

export interface DiffLine {
  kind: " " | "+" | "-";
  text: string;
  /** line numbers, from 1 */
  old?: number;
  now?: number;
}

/** how different two texts may be before it's not worth finding the smallest difference */
const MAX_EDITS = 2000;

/** Myers' algorithm on the part that differs */
function edits(a: string[], b: string[]): ("=" | "+" | "-")[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_EDITS);
  const trace: Int32Array[] = [];
  const v = new Int32Array(2 * max + 3);
  const o = max + 1;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(o - d - 1, o + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[o + k - 1] < v[o + k + 1]) ? v[o + k + 1] : v[o + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[o + k] = x;
      if (x >= n && y >= m) {
        // back along the way it was found
        const out: ("=" | "+" | "-")[] = [];
        let cx = n;
        let cy = m;
        for (let e = d; e > 0; e--) {
          const t = trace[e];
          const at = (kk: number) => t[kk + e + 1];
          const kk = cx - cy;
          const pk = kk === -e || (kk !== e && at(kk - 1) < at(kk + 1)) ? kk + 1 : kk - 1;
          const px = at(pk);
          const py = px - pk;
          while (cx > px && cy > py) {
            out.push("=");
            cx--;
            cy--;
          }
          out.push(cx === px ? "+" : "-");
          cx = px;
          cy = py;
        }
        for (; cx > 0; cx--) out.push("=");
        return out.reverse();
      }
    }
  }
  return null;
}

const linesOf = (s: string | null): string[] => {
  if (!s) return [];
  const l = s.replace(/\r\n/g, "\n").split("\n");
  if (l.at(-1) === "") l.pop();
  return l;
};

/** every line of both; null stands for a file that isn't there */
export function diffLines(before: string | null, after: string | null): DiffLine[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  const same = () => out.push({ kind: " ", text: a[i], old: ++i, now: ++j });
  const gone = () => out.push({ kind: "-", text: a[i], old: ++i });
  const fresh = () => out.push({ kind: "+", text: b[j], now: ++j });
  while (i < s) same();
  const ops = edits(a.slice(s, ea), b.slice(s, eb));
  if (ops) for (const op of ops) (op === "=" ? same : op === "+" ? fresh : gone)();
  else {
    while (i < ea) gone();
    while (j < eb) fresh();
  }
  while (i < a.length) same();
  return out;
}

/** only what changed, with a few lines around it */
export function hunks(lines: DiffLine[], context = 3): DiffLine[][] {
  const out: DiffLine[][] = [];
  let last = -1;
  lines.forEach((l, at) => {
    if (l.kind === " ") return;
    const from = Math.max(0, at - context);
    const to = Math.min(lines.length, at + context + 1);
    if (out.length && from <= last) out[out.length - 1].push(...lines.slice(last, to));
    else out.push(lines.slice(from, to));
    last = to;
  });
  return out;
}

export function countChanges(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === "+") added++;
    else if (l.kind === "-") removed++;
  }
  return { added, removed };
}

/** as text: "@@ line 12 @@", "+ new", "- old", "  same" */
export const diffText = (before: string | null, after: string | null, context = 2): string =>
  hunks(diffLines(before, after), context)
    .map((h) => [`@@ line ${h[0].now ?? h[0].old} @@`, ...h.map((l) => `${l.kind} ${l.text}`)].join("\n"))
    .join("\n");
