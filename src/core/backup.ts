/* Moving Spark Studio's data between places: everything lives in localStorage under
   spark.v2.*, so a backup is a JSON file of those entries. It contains API keys.
   Store-free: the website uses it too, for people moving from the web version. */

import { freezeStorage } from "@/state/persist";

const PREFIX = "spark.v2.";
const FORMAT = "spark-studio-backup";

function entries(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) out[k] = localStorage.getItem(k) ?? "";
    }
  } catch {
    /* storage blocked */
  }
  return out;
}

/** is there anything worth moving: a provider key or a conversation? */
export function hasWorkspaceData(): boolean {
  try {
    const providers = JSON.parse(localStorage.getItem(`${PREFIX}settings`) ?? "{}").providers ?? {};
    if (Object.values(providers).some((p) => !!(p as { apiKey?: string } | null)?.apiKey)) return true;
    const sessions = JSON.parse(localStorage.getItem(`${PREFIX}sessions`) ?? "[]");
    return Array.isArray(sessions) && sessions.some((s) => s?.messages?.length || s?.buddy);
  } catch {
    return false;
  }
}

export function downloadBackup(): void {
  const blob = new Blob([JSON.stringify({ format: FORMAT, version: 1, exportedAt: new Date().toISOString(), data: entries() })], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `spark-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** replaces everything stored here with the backup; the caller reloads the page */
export async function restoreBackup(file: File): Promise<{ sessions: number }> {
  let data: Record<string, string>;
  try {
    const j = JSON.parse(await file.text());
    if (j.format !== FORMAT || typeof j.data !== "object" || !j.data) throw new Error();
    data = Object.fromEntries(Object.entries(j.data as Record<string, unknown>).filter((e): e is [string, string] => e[0].startsWith(PREFIX) && typeof e[1] === "string"));
    JSON.parse(data[`${PREFIX}settings`] ?? "{}");
  } catch {
    throw new Error("That isn't a Spark Studio backup file.");
  }
  // folder handles belong to the browser they came from
  delete data[`${PREFIX}recentFolders`];
  const before = entries();
  const release = freezeStorage();
  try {
    for (const k of Object.keys(before)) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
  } catch {
    for (const k of Object.keys(entries())) localStorage.removeItem(k);
    for (const [k, v] of Object.entries(before)) localStorage.setItem(k, v);
    release();
    throw new Error("The backup doesn't fit in this app's storage.");
  }
  let sessions = 0;
  try {
    sessions = JSON.parse(data[`${PREFIX}sessions`] ?? "[]").length;
  } catch {
    /* count only */
  }
  return { sessions };
}
