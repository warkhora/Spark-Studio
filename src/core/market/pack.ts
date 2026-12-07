/* What goes to the Marketplace and comes back: which files, how they're packed, and what is
   never taken along. Anything that comes from there was made by a stranger: paths are checked,
   sizes are limited, and files that would instruct the agent are left out. */

import { SCENE_FILE } from "@/sandbox3d/types";
import { normalizeCustomTheme, type CustomTheme } from "../theme";
import { normPath, type Files } from "../workspace/vfs";

export type MarketType = "project" | "skill" | "theme";
export type ProjectKind = "website" | "app" | "3d";

export interface MarketItem {
  id: string;
  type: MarketType;
  kind?: ProjectKind;
  theme?: CustomTheme;
  title: string;
  description: string;
  tags: string[];
  version: string;
  authorUid: string;
  authorName: string;
  /** small picture (data URL), or "" */
  thumb: string;
  hasCover: boolean;
  files: number;
  bytes: number;
  chunks: number;
  createdAt: number;
  updatedAt: number;
}

export const TAGS = ["Website", "App", "Game", "3D", "Portfolio", "Dashboard", "Landing page", "Tool", "Writing", "Coding", "Design", "Research", "Data", "Productivity"];
export const LIMITS = { title: 80, description: 6000, tags: 6, version: 20, author: 40, chunk: 700_000, chunks: 8, files: 600, unpacked: 25_000_000 };

/* ---------------- what is published ---------------- */

const NEVER = /(^|\/)(node_modules|\.git|\.next|dist-ssr|\.cache|\.turbo|\.vercel|\.idea|\.vscode|coverage)(\/|$)|(^|\/)\.env(\.(?!example)|$)|\.(pem|key|p12|pfx|keystore)$|(^|\/)(id_rsa|id_ed25519|\.npmrc|\.netrc|\.DS_Store|credentials\.json|service-?account.*\.json)$/i;
/** they would tell somebody else's agent what to do */
const INSTRUCTIONS = /(^|\/)(\.claude|\.spark|\.cursor)\/|(^|\/)(CLAUDE|SPARK|AGENTS)\.md$/i;

const SECRET = [
  /\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{24,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{20,}/,
  /\bgsk_[A-Za-z0-9]{30,}/,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/,
  /\bsbp_[a-f0-9]{30,}/,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{32,}/,
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["'][A-Za-z0-9+/_=.-]{16,}["']/i,
];

export interface Publishable {
  files: Record<string, string>;
  bytes: number;
  /** look like they hold a password or key; left out until the user says otherwise */
  suspicious: string[];
  skipped: string[];
}

export function publishable(files: Files): Publishable {
  const out: Publishable = { files: {}, bytes: 0, suspicious: [], skipped: [] };
  for (const path of Object.keys(files).sort()) {
    if (NEVER.test(path) || INSTRUCTIONS.test(path)) {
      out.skipped.push(path);
      continue;
    }
    const text = files[path].content;
    if (SECRET.some((r) => r.test(text))) out.suspicious.push(path);
    out.files[path] = text;
    out.bytes += text.length;
  }
  return out;
}

export function kindOfProject(files: Files): ProjectKind {
  if (files[SCENE_FILE]) return "3d";
  return files["package.json"] || Object.keys(files).some((p) => /\.(tsx|jsx|vue|svelte)$/.test(p)) ? "app" : "website";
}

/* ---------------- packing ---------------- */

async function bytesOf(stream: ReadableStream<Uint8Array<ArrayBuffer>>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let n = 0;
  const r = stream.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > limit) {
      await r.cancel();
      throw new Error("It's too big.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** gzip + base64, cut into pieces that fit in a document */
export async function pack(value: unknown): Promise<string[]> {
  const bytes = await bytesOf(new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("gzip")), 50_000_000);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const text = btoa(bin);
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += LIMITS.chunk) chunks.push(text.slice(i, i + LIMITS.chunk));
  if (chunks.length > LIMITS.chunks) throw new Error(`This project is too big to publish: ${(text.length / 1e6).toFixed(1)} MB packed, and at most ${((LIMITS.chunk * LIMITS.chunks) / 1e6).toFixed(1)} MB fit.`);
  return chunks;
}

export async function unpack(chunks: string[]): Promise<unknown> {
  const bin = atob(chunks.join(""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const out = await bytesOf(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), LIMITS.unpacked);
  return JSON.parse(new TextDecoder().decode(out));
}

/** a stranger's files, made safe to put in a workspace */
export function safeFiles(value: unknown): Files {
  const raw = (value as { files?: unknown } | null)?.files;
  if (!raw || typeof raw !== "object") throw new Error("This project can't be read.");
  const now = Date.now();
  const out: Files = {};
  for (const [p, text] of Object.entries(raw).slice(0, LIMITS.files)) {
    const path = normPath(p);
    if (!path || typeof text !== "string" || path.length > 300 || /[:*?"<>|\u0000-\u001f]/.test(path) || NEVER.test(path) || INSTRUCTIONS.test(path) || path.split("/").some((s) => s === "__proto__")) continue;
    out[path] = { content: text, updatedAt: now };
  }
  if (!Object.keys(out).length) throw new Error("This project is empty.");
  return out;
}

export const skillText = (value: unknown): string => {
  const t = (value as { skill?: unknown } | null)?.skill;
  if (typeof t !== "string" || !t.trim()) throw new Error("This skill can't be read.");
  return t.slice(0, 250_000);
};

/* ---------------- a listing ---------------- */

/** the ids of themes that came from the Marketplace */
export const SHARED_THEME = "custom:market-";

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const time = (v: unknown) => (v && typeof (v as { toMillis?: unknown }).toMillis === "function" ? (v as { toMillis: () => number }).toMillis() : Date.now());
const PICTURE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const picture = (v: unknown) => (typeof v === "string" && PICTURE.test(v) ? v : "");

export function readItem(id: string, d: Record<string, unknown>): MarketItem | null {
  if ((d.type !== "project" && d.type !== "skill" && d.type !== "theme") || typeof d.title !== "string" || typeof d.authorUid !== "string") return null;
  const theme = d.type === "theme" ? normalizeCustomTheme({ ...(d.theme as object | null), id: `${SHARED_THEME}${id}`, name: d.title.trim() }) : null;
  if (d.type === "theme" && !theme) return null;
  return {
    id,
    type: d.type,
    ...(theme ? { theme } : {}),
    kind: d.kind === "website" || d.kind === "app" || d.kind === "3d" ? d.kind : undefined,
    title: str(d.title, LIMITS.title),
    description: str(d.description, LIMITS.description),
    tags: (Array.isArray(d.tags) ? d.tags : []).filter((t): t is string => typeof t === "string").slice(0, LIMITS.tags).map((t) => t.slice(0, 30)),
    version: str(d.version, LIMITS.version),
    authorUid: d.authorUid,
    authorName: str(d.authorName, LIMITS.author) || "Someone",
    thumb: picture(d.thumb),
    hasCover: d.hasCover === true,
    files: num(d.files),
    bytes: num(d.bytes),
    chunks: Math.min(LIMITS.chunks, Math.max(0, Math.round(num(d.chunks)))),
    createdAt: time(d.createdAt),
    updatedAt: time(d.updatedAt),
  };
}
