/* @file and @folder in a message: what's in them goes along with it. */

const MAX_FILE = 12_000;
const MAX_ALL = 40_000;
const MAX_LISTED = 80;

/** how well `query` fits `path`; 0 = not at all */
export function fuzzy(query: string, path: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  const base = p.replace(/\/$/, "").lastIndexOf("/") + 1;
  const name = p.slice(base);
  if (name.startsWith(q)) return 1000 - name.length;
  const inName = name.indexOf(q);
  if (inName >= 0) return 800 - inName - name.length;
  const inPath = p.indexOf(q);
  if (inPath >= 0) return 600 - inPath - p.length / 10;
  // the letters in order; better when they're together, at the start of words, and in the name
  let score = 0;
  let last = -2;
  for (let i = 0, at = 0; i < q.length; i++) {
    const hit = p.indexOf(q[i], at);
    if (hit < 0) return 0;
    score += (hit === last + 1 ? 8 : 0) + (hit === 0 || /[/._-]/.test(p[hit - 1]) ? 6 : 0) + (hit >= base ? 3 : 0) + 1;
    last = hit;
    at = hit + 1;
  }
  return score - p.length / 20;
}

/** "src/", "src/ui/"… of a list of files */
export function foldersOf(paths: string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) for (let i = p.indexOf("/"); i >= 0; i = p.indexOf("/", i + 1)) out.add(p.slice(0, i + 1));
  return [...out];
}

/** files and folders (ending in "/") for what was typed after the @ */
export function suggest(query: string, paths: string[], max = 10): string[] {
  if (!query) {
    const top = new Set(paths.map((p) => (p.includes("/") ? p.slice(0, p.indexOf("/") + 1) : p)));
    return [...top].sort((a, b) => Number(b.endsWith("/")) - Number(a.endsWith("/")) || a.localeCompare(b)).slice(0, max);
  }
  return [...foldersOf(paths), ...paths]
    .map((p) => ({ p, s: fuzzy(query, p) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.length - b.p.length)
    .slice(0, max)
    .map((x) => x.p);
}

/** the mention being typed, when the cursor is in one */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const m = /(?:^|[\s(])@(?:"([^"\n]*)|([^\s"@]*))$/.exec(text.slice(0, cursor));
  return m ? { start: text.slice(0, cursor).lastIndexOf("@"), query: m[1] ?? m[2] ?? "" } : null;
}

export const mention = (path: string) => (/[\s"]/.test(path) ? `@"${path}"` : `@${path}`);

/** the paths mentioned in a message that are there */
export function mentionsIn(text: string, paths: string[]): string[] {
  const files = new Set(paths);
  const dirs = new Set(foldersOf(paths));
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|[\s(])@(?:"([^"\n]+)"|([^\s"@]+))/g)) {
    const raw = (m[1] ?? m[2]).replace(/\\/g, "/").replace(/^\.?\//, "");
    // "look at @src/app.ts." ends a sentence
    for (const p of [raw, raw.replace(/[.,;:!?)\]'’]+$/, "")]) {
      const hit = files.has(p) ? p : dirs.has(p) ? p : dirs.has(`${p}/`) ? `${p}/` : null;
      if (hit) {
        out.add(hit);
        break;
      }
    }
  }
  return [...out];
}

const fence = (s: string) => "`".repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));

/** the message with the mentioned files under it. Long ones are named instead: reading the right
    part of a file is cheaper than sending all of it. */
export async function withMentions(text: string, paths: string[], read: (path: string) => Promise<string | null>, canRead = true): Promise<string> {
  const parts: string[] = [];
  let left = MAX_ALL;
  for (const p of mentionsIn(text, paths)) {
    if (p.endsWith("/")) {
      const inside = paths.filter((x) => x.startsWith(p));
      parts.push(`Folder ${p}\n${inside.slice(0, MAX_LISTED).join("\n")}${inside.length > MAX_LISTED ? `\n… ${inside.length} files in all` : ""}`);
      continue;
    }
    const body = await read(p);
    if (body === null) continue;
    const max = Math.min(left, canRead ? MAX_FILE : MAX_ALL);
    if (body.length > max && canRead) {
      parts.push(`File ${p} (${body.split("\n").length} lines: read the parts you need)`);
      continue;
    }
    const shown = body.slice(0, max);
    left -= shown.length;
    const f = fence(shown);
    parts.push(`File ${p}${shown.length < body.length ? " (the beginning)" : ""}\n${f}\n${shown}\n${f}`);
  }
  return parts.length ? `${text}\n\n---\nMentioned above:\n\n${parts.join("\n\n")}` : text;
}
