/* Checkpoints: what every file was before Spark changed it, message by message, so that any of it
   can be undone. It covers the file tools; what a command did (a build, git, a script) isn't
   known here. */

export interface FileChange {
  /** null: it wasn't there */
  before: string | null;
  after: string | null;
}

export interface Checkpoint {
  /** the user's message that led to it */
  id: string;
  label: string;
  at: number;
  files: Record<string, FileChange>;
}

const MAX_CHECKPOINTS = 60;
const MAX_CHARS = 12_000_000;
const MAX_FILE = 1_500_000;

/** in the checkpoint of message `id`, `path` went from `before` to `after` */
export function recordChange(list: Checkpoint[], id: string, label: string, path: string, before: string | null, after: string | null): Checkpoint[] {
  if (before === after || (before?.length ?? 0) > MAX_FILE) return list;
  const at = list.findIndex((c) => c.id === id);
  const cp = at >= 0 ? list[at] : { id, label: label.replace(/\s+/g, " ").trim().slice(0, 100), at: Date.now(), files: {} };
  const known = Object.hasOwn(cp.files, path) ? cp.files[path] : null;
  const change = { before: known ? known.before : before, after };
  const files = { ...cp.files, [path]: change };
  // back to how it was
  if (change.before === after) delete files[path];
  const next = at >= 0 ? list.map((c, i) => (i === at ? { ...cp, files } : c)) : [...list, { ...cp, files }];
  return trim(next);
}

const sizeOf = (c: Checkpoint) => Object.values(c.files).reduce((n, f) => n + (f.before?.length ?? 0) + (f.after?.length ?? 0), 0);

/** the oldest go first */
function trim(list: Checkpoint[]): Checkpoint[] {
  let out = list.slice(-MAX_CHECKPOINTS);
  let total = out.reduce((n, c) => n + sizeOf(c), 0);
  while (out.length > 1 && total > MAX_CHARS) {
    total -= sizeOf(out[0]);
    out = out.slice(1);
  }
  return out;
}

/** all the changes since (and with) message `id`; of the whole conversation without one */
export function changesSince(list: Checkpoint[], id?: string): Record<string, FileChange> {
  const from = id ? list.findIndex((c) => c.id === id) : 0;
  const out: Record<string, FileChange> = {};
  if (from < 0) return out;
  for (const c of list.slice(from))
    for (const [p, f] of Object.entries(c.files)) out[p] = { before: Object.hasOwn(out, p) ? out[p].before : f.before, after: f.after };
  for (const [p, f] of Object.entries(out)) if (f.before === f.after) delete out[p];
  return out;
}

/** the same for several messages, of which some may not have changed anything */
export function changesSinceAny(list: Checkpoint[], ids: ReadonlySet<string>): Record<string, FileChange> {
  const first = list.find((c) => ids.has(c.id));
  return first ? changesSince(list, first.id) : {};
}

export const without = (list: Checkpoint[], ids: ReadonlySet<string>): Checkpoint[] => list.filter((c) => !ids.has(c.id));

export interface FileAccess {
  /** null: it isn't there */
  read(path: string): Promise<string | null>;
  write(path: string, content: string): Promise<{ ok: boolean; error?: string }>;
  remove(path: string): Promise<{ ok: boolean; error?: string }>;
}

/** Put files back. A file that was changed by somebody else in the meantime is left alone unless
    `force`. Says what each file was before, for a redo. */
export async function restore(changes: Record<string, FileChange>, io: FileAccess, force = false): Promise<{ done: Record<string, FileChange>; skipped: string[]; failed: string[] }> {
  const done: Record<string, FileChange> = {};
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const [path, c] of Object.entries(changes)) {
    const now = await io.read(path);
    if (now === c.before) continue;
    if (!force && now !== c.after) {
      skipped.push(path);
      continue;
    }
    const r = c.before === null ? await io.remove(path) : await io.write(path, c.before);
    if (r.ok) done[path] = { before: now, after: c.before };
    else failed.push(path);
  }
  return { done, skipped, failed };
}
