/* localStorage persistence with size guards. Every access is wrapped:
   private windows / quota errors must never break the app. */

let frozen = false;
/** stop this page from writing (a backup is being restored; a reload follows). Returns an undo. */
export function freezeStorage(): () => void {
  frozen = true;
  return () => {
    frozen = false;
  };
}

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown, maxBytes = 4_500_000): boolean {
  if (frozen) return true;
  try {
    const raw = JSON.stringify(value);
    if (raw.length > maxBytes) return false;
    localStorage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string): void {
  if (frozen) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const KEYS = {
  settings: "spark.v2.settings",
  sessions: "spark.v2.sessions",
  active: "spark.v2.active",
  files: "spark.v2.files",
  ledger: "spark.v2.ledger",
  spend: "spark.v2.spend",
  lifetime: "spark.v2.lifetime",
  artifacts: "spark.v2.artifacts",
} as const;
