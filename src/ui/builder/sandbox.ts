/* Compile → serve → run: what the visible preview, the agent's preview tools and
   auto-verify all share. In the desktop app sites are served from preview://…; in a
   browser the older single-page assembler (previewBuild.ts) is used. */

import { compileSite, siteEntry, type Problem, type Site } from "@/core/builder/compile";
import { originalPosition } from "@/core/builder/sourceMap";
import { desktop } from "@/core/platform";
import type { Files } from "@/core/workspace/vfs";
import { bootScript, buildPreview, readPreviewStorage } from "../previewBuild";
import { inspectorScript } from "./frameScript";

export interface Target {
  /** unique per preview ("view:<session>", "probe:<session>") */
  key: string;
  storageKey: string;
  files: Files;
  /** show this dev server instead of the files */
  server: string | null;
  /** the connected folder, for images and fonts */
  root: string | null;
}

export interface Built {
  /** where to point the frame … */
  url: string | null;
  /** … or (in a browser) what to put in it */
  html: string | null;
  site: Site | null;
  problems: Problem[];
  ms: number;
}

const lines = (s: string) => s.split("\n").length - 1;

/** null when there's nothing to show */
export async function buildTarget(t: Target): Promise<Built | null> {
  const started = performance.now();
  const done = (b: Omit<Built, "ms">): Built => ({ ...b, ms: Math.round(performance.now() - started) });
  const head = bootScript(readPreviewStorage(t.storageKey), { overlay: false }) + inspectorScript();
  if (t.server && desktop) return done({ url: `${await desktop.proxyPreview(t.key, t.server, head)}/`, html: null, site: null, problems: [] });
  if (!siteEntry(t.files)) return null;
  if (!desktop) return done({ url: null, html: buildPreview(t.files, t.storageKey), site: null, problems: [] });
  const site = await compileSite(t.files, { head, annotate: true });
  if (!site) return null;
  const origin = await desktop.publishPreview(t.key, { files: site.files, entry: site.entry, root: t.root, base: site.base });
  return done({ url: `${origin}/${site.entry === "index.html" ? "" : site.entry}`, html: null, site, problems: site.problems });
}

/* ---------------- what the running page reports ---------------- */

export interface ConsoleItem {
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  at: number;
  /** an uncaught error or a file that didn't load */
  err?: { kind: "runtime" | "resource"; msg: string; file?: string; line?: number; col?: number };
}

const HEAD_LINES = new WeakMap<Site, number>();

/** noise that isn't the site's fault */
const IGNORE = /favicon|\[vite\]|React DevTools|ResizeObserver loop|cdn\.tailwindcss\.com should not be used|Script error\.?$/i;
/** often caused by the sandbox itself (no origin, so many APIs refuse it): worth showing, not worth failing over */
const SANDBOX = /failed to fetch|networkerror|load failed|sandboxed|cross-origin|service worker|not allowed by the user agent/i;

/** turn a console message into a problem, pointing at the source rather than the bundle */
export function problemOf(item: ConsoleItem, site: Site | null): Problem | null {
  if (item.level !== "error" || IGNORE.test(item.text)) return null;
  const e = item.err;
  if (!e) return { kind: "console", text: item.text.slice(0, 800) };
  if (e.kind === "resource") {
    // other people's servers being down isn't a bug in the site
    const path = /^preview:\/\/[^/]+\/(.*)$/.exec(e.file ?? "")?.[1];
    return path === undefined ? null : { kind: "resource", text: `${e.msg}: /${path}` };
  }
  const p: Problem = { kind: "runtime", text: e.msg.slice(0, 800) };
  const path = /^preview:\/\/[^/]+\/([^?#]*)/.exec(e.file ?? "")?.[1];
  if (path === undefined || !site || !e.line) return p;
  const map = site.maps[path];
  const at = map ? originalPosition(map, e.line, e.col ?? 1) : null;
  if (at) return { ...p, file: at.source, line: at.line, column: at.column };
  const file = path || site.entry;
  if (/\.html?$/i.test(file)) {
    let n = HEAD_LINES.get(site);
    if (n === undefined) HEAD_LINES.set(site, (n = lines(bootScript({}, { overlay: false }) + inspectorScript())));
    return e.line > n ? { ...p, file: site.base + file, line: e.line - n } : p;
  }
  return { ...p, file: site.base + file, line: e.line, column: e.col };
}

/** problems worth sending the agent back to work for */
export const isSerious = (p: Problem) => !SANDBOX.test(p.text) && !(p.kind === "console" && /^Warning:|unique "key" prop|DOMDocumentURL/i.test(p.text));

export function uniqueProblems(list: Problem[]): Problem[] {
  const seen = new Set<string>();
  return list.filter((p) => {
    // React logs the same error it throws
    const k = `${p.file ?? ""}:${p.line ?? ""}:${p.text.replace(/^Uncaught (Error: )?/, "").slice(0, 90)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** sandbox WITHOUT allow-same-origin: preview code must never reach Spark's own storage (API keys) */
export const PREVIEW_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads";
export const PREVIEW_ALLOW = "autoplay; fullscreen; gamepad; clipboard-write; web-share";
