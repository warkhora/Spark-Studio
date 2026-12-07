/* What a program wrote to the terminal, as lines of colored text. */

export interface Seg {
  t: string;
  /** "0"–"15" of the 16 colors, or a CSS color */
  c?: string;
  bold?: boolean;
  dim?: boolean;
  under?: boolean;
}

type Style = Omit<Seg, "t">;

const cube = (n: number) => {
  if (n < 16) return String(n);
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v} ${v} ${v})`;
  }
  const i = n - 16;
  const v = (x: number) => (x ? 55 + x * 40 : 0);
  return `rgb(${v(Math.floor(i / 36))} ${v(Math.floor(i / 6) % 6)} ${v(i % 6)})`;
};

function sgr(codes: number[], s: Style): Style {
  let st = { ...s };
  for (let i = 0; i < codes.length; i++) {
    const n = codes[i];
    if (n === 0) st = {};
    else if (n === 1) st.bold = true;
    else if (n === 2) st.dim = true;
    else if (n === 4) st.under = true;
    else if (n === 22) st.bold = st.dim = undefined;
    else if (n === 24) st.under = undefined;
    else if (n >= 30 && n <= 37) st.c = String(n - 30);
    else if (n >= 90 && n <= 97) st.c = String(n - 82);
    else if (n === 39) st.c = undefined;
    else if (n === 38 || n === 48) {
      const color = codes[i + 1] === 5 ? cube(codes[i + 2] ?? 0) : codes[i + 1] === 2 ? `rgb(${codes[i + 2] ?? 0} ${codes[i + 3] ?? 0} ${codes[i + 4] ?? 0})` : undefined;
      i += codes[i + 1] === 5 ? 2 : 4;
      if (n === 38) st.c = color;
    }
  }
  return st;
}

// eslint-disable-next-line no-control-regex
const TOKEN = /\u001b\[([0-9;?]*)[ -/]*([@-~])|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]|\r\n|\n|\r|[\u0000-\u0008\u000b\u000c\u000e-\u001a]|[^\u0000-\u0008\u000a-\u001b]+|\u001b/g;

const same = (a: Style, b: Style) => a.c === b.c && a.bold === b.bold && a.dim === b.dim && a.under === b.under;

/** colored lines; carriage returns and "up a line" overwrite, as progress bars expect */
export function parseAnsi(text: string): Seg[][] {
  const lines: Seg[][] = [[]];
  let row = 0;
  let style: Style = {};
  /** the next text replaces this line */
  let fresh = false;
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0];
    if (m[2]) {
      const n = Number(m[1]?.split(";")[0]) || 1;
      if (m[2] === "m") style = sgr((m[1] || "0").split(";").map(Number), style);
      else if (m[2] === "A") row = Math.max(0, row - n);
      else if (m[2] === "B") row = Math.min(lines.length - 1, row + n);
      else if (m[2] === "K") lines[row] = fresh || m[1] === "2" ? [] : lines[row];
      else if (m[2] === "J") lines.length = row + 1;
      else if (m[2] === "G") fresh = true;
      continue;
    }
    if (t === "\n" || t === "\r\n") {
      row++;
      if (row >= lines.length) lines.push([]);
      fresh = false;
    } else if (t === "\r") fresh = true;
    else if (t.charCodeAt(0) >= 32 || t.startsWith("\t")) {
      if (fresh) lines[row] = [];
      fresh = false;
      const line = lines[row];
      const last = line[line.length - 1];
      if (last && same(last, style)) last.t += t;
      else line.push({ t, ...style });
    }
  }
  while (lines.length && !lines[lines.length - 1].some((s) => s.t.trim())) lines.pop();
  return lines;
}

export const plainText = (text: string): string =>
  parseAnsi(text)
    .map((l) => l.map((s) => s.t).join(""))
    .join("\n");
