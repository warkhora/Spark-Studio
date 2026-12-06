/* Cloud sync: what to do with one item, given three versions of it:
     local   what's on this computer          (null = not here)
     remote  what's in the account            (GONE = deleted, undefined = never stored)
     base    the last version both agreed on  (undefined = never synced on this computer)
   Versions are content hashes. Pure, so it can be tested on its own. */

export const GONE = "gone";

export interface Versions {
  local: string | null;
  remote: string | undefined;
  base: string | undefined;
  /** when the user last changed / deleted it here, as seen by this computer */
  editedAt?: number;
  deletedAt?: number;
  remoteAt?: number;
}

export type Action =
  /** nothing on either side any more */
  | "forget"
  /** both sides match */
  | "agree"
  | "push"
  | "pushDelete"
  | "pull"
  | "pullDelete"
  /** different versions and no way to tell which is newer: keep both */
  | "both";

export function decide({ local, remote, base, editedAt, deletedAt, remoteAt = 0 }: Versions): Action {
  if (local === null) {
    if (remote === undefined) return "forget";
    if (remote === GONE) return "agree";
    // Only a deletion the user made counts. Data that just isn't here (new computer,
    // reset, restored backup) must never delete the account's copy.
    if (deletedAt === undefined) return "pull";
    if (base === undefined) return deletedAt > remoteAt ? "pushDelete" : "pull";
    return remote === base ? "pushDelete" : "pull"; // an edit made elsewhere beats the deletion
  }
  if (remote === undefined) return "push";
  if (local === remote) return "agree";
  if (base === undefined) return remote === GONE ? "push" : "both";
  if (local === base) return remote === GONE ? "pullDelete" : "pull";
  if (remote === base || remote === GONE) return "push"; // an edit made here beats a deletion elsewhere
  if (editedAt === undefined) return "both";
  return editedAt > remoteAt ? "push" : "pull";
}

/** JSON with sorted keys and no undefined, so equal content gives equal text */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** 53-bit content hash (cyrb53): tells versions apart, not for security */
export function hashOf(v: unknown): string {
  const s = canonical(v);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
