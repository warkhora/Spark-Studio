/* Spark Mods: what a mod is, and what it may change.

   A mod is a small folder: manifest.json plus a few HTML, CSS and JS files. It changes Spark in
   two ways only:
   • declaratively, through its manifest: a short allowlist of theme tokens (colours, spacing,
     glass), where the sidebar sits, and how much conversation history is sent;
   • through frames: an animated background behind the app and floating widgets. Each frame is a
     sandboxed iframe with an opaque origin, a Content-Security-Policy with no network at all, and
     one way out: the SparkModAPI bridge (postMessage), which the host checks call by call.

   A mod never runs in Spark's own page, so it can't reach Electron IPC (the main process only
   answers the top frame), files, keys, sign-in tokens, other accounts' data, or the
   Marketplace's Verified and Official marks. */

import type { HistoryLevel } from "../agent/context";

export const MOD_MANIFEST = "manifest.json";
export const MOD_LIMITS = { files: 40, bytes: 400_000, widgets: 4, name: 40, description: 600, storage: 64_000 };

export type Anchor = "top-left" | "top-right" | "bottom-left" | "bottom-right";
const ANCHORS: Anchor[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

export interface ModWidget {
  id: string;
  title: string;
  file: string;
  anchor: Anchor;
  width: number;
  height: number;
}

export interface ModManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  /** an HTML file drawn behind the whole app */
  background?: string;
  widgets: ModWidget[];
  /** allowlisted CSS custom properties, already checked */
  tokens: Record<string, string>;
  layout: { sidebar?: "left" | "right" };
  pacing: { history?: HistoryLevel };
}

export interface Mod {
  manifest: ModManifest;
  /** path → text; only the mod's own files */
  files: Record<string, string>;
}

/* ---------------- tokens ---------------- */

const COLOR_TOKENS = ["bg", "surface", "raised", "hover", "panel", "line", "line-strong", "fg", "muted", "faint", "dim", "spark", "ok", "bad", "warn", "info"].map((n) => `--color-${n}`);
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\(\s*[0-9.+\-%\s,/deg]+\))$/i;
const num = (v: string, unit: string, min: number, max: number) => {
  const m = new RegExp(`^(\\d+(?:\\.\\d+)?)${unit}$`).exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return n >= min && n <= max ? `${n}${unit}` : null;
};

/** every token a mod may set, and how its value is checked */
export const TOKEN_RULES: Record<string, (v: string) => string | null> = {
  ...Object.fromEntries(COLOR_TOKENS.map((k) => [k, (v: string) => (COLOR.test(v.trim()) ? v.trim() : null)])),
  "--glass-tint": (v) => (COLOR.test(v.trim()) ? v.trim() : null),
  "--glass-blur": (v) => num(v, "px", 0, 40),
  "--glass-clear": (v) => num(v, "", 0, 1),
  "--glass-light": (v) => num(v, "", 0, 1),
  /** Tailwind's spacing unit: the density of the whole UI */
  "--spacing": (v) => num(v, "rem", 0.18, 0.32),
};

/** the tokens that pass, and what was refused */
export function checkTokens(raw: unknown): { tokens: Record<string, string>; refused: string[] } {
  const tokens: Record<string, string> = {};
  const refused: string[] = [];
  if (!raw || typeof raw !== "object") return { tokens, refused };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    const rule = Object.prototype.hasOwnProperty.call(TOKEN_RULES, k) ? TOKEN_RULES[k] : undefined;
    const ok = !rule ? null : typeof v === "string" && v.length < 80 ? rule(v) : typeof v === "number" ? rule(String(v)) : null;
    if (ok) tokens[k] = ok;
    else refused.push(k);
  }
  return { tokens, refused };
}

/** the stylesheet the host puts on the page: values are checked, so they can't break out */
export const tokensCss = (tokens: Record<string, string>) =>
  Object.keys(tokens).length ? `:root:root{${Object.entries(tokens).map(([k, v]) => `${k}:${v} !important`).join(";")}}` : "";

/* ---------------- reading a mod ---------------- */

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const clampN = (v: unknown, min: number, max: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v))) : def);
const PATH = /^[a-z0-9_\-./]+$/i;
const safePath = (p: string) => p.length <= 120 && PATH.test(p) && !p.split("/").some((s) => s === ".." || s === "" || s === "__proto__");
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "mod";

export const isModFiles = (files: Record<string, { content: string } | string>): boolean => {
  const m = files[MOD_MANIFEST];
  const text = typeof m === "string" ? m : m?.content;
  return !!text && /"spark"\s*:\s*"mod"/.test(text);
};

/** checks a mod's files; throws a sentence a person can act on */
export function readMod(input: Record<string, string>): Mod {
  const files: Record<string, string> = {};
  let bytes = 0;
  for (const [p, text] of Object.entries(input)) {
    const path = p.replace(/^\.?\//, "");
    if (typeof text !== "string" || !safePath(path) || !/\.(json|html|css|js|svg|txt|md)$/i.test(path)) continue;
    files[path] = text;
    bytes += text.length;
  }
  if (Object.keys(files).length > MOD_LIMITS.files) throw new Error(`A mod can have at most ${MOD_LIMITS.files} files.`);
  if (bytes > MOD_LIMITS.bytes) throw new Error(`A mod can be at most ${MOD_LIMITS.bytes / 1000} KB.`);
  const text = files[MOD_MANIFEST];
  if (!text) throw new Error("A mod needs a manifest.json.");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error("manifest.json isn't valid JSON.");
  }
  if (raw.spark !== "mod") throw new Error('manifest.json needs "spark": "mod".');
  const name = str(raw.name, MOD_LIMITS.name);
  if (!name) throw new Error("manifest.json needs a name.");
  const has = (f: unknown) => typeof f === "string" && /\.html$/i.test(f) && files[f.replace(/^\.?\//, "")] !== undefined;
  const widgets: ModWidget[] = (Array.isArray(raw.widgets) ? raw.widgets : [])
    .filter((w): w is Record<string, unknown> => !!w && typeof w === "object" && has((w as { file?: unknown }).file))
    .slice(0, MOD_LIMITS.widgets)
    .map((w, i) => ({
      id: slug(str(w.id, 40) || `widget-${i + 1}`),
      title: str(w.title, 40) || name,
      file: String(w.file).replace(/^\.?\//, ""),
      anchor: ANCHORS.includes(w.anchor as Anchor) ? (w.anchor as Anchor) : "bottom-right",
      width: clampN(w.width, 120, 480, 260),
      height: clampN(w.height, 48, 420, 140),
    }));
  const glass = (raw.glass && typeof raw.glass === "object" ? raw.glass : {}) as Record<string, unknown>;
  const { tokens } = checkTokens({
    ...(raw.tokens as object),
    ...(glass.blur !== undefined ? { "--glass-blur": `${glass.blur}px` } : {}),
    ...(glass.clear !== undefined ? { "--glass-clear": String(glass.clear) } : {}),
    ...(glass.light !== undefined ? { "--glass-light": String(glass.light) } : {}),
    ...(typeof glass.tint === "string" ? { "--glass-tint": glass.tint } : {}),
  });
  const layout = (raw.layout && typeof raw.layout === "object" ? raw.layout : {}) as Record<string, unknown>;
  const pacing = (raw.pacing && typeof raw.pacing === "object" ? raw.pacing : {}) as Record<string, unknown>;
  const manifest: ModManifest = {
    id: slug(str(raw.id, 40) || name),
    name,
    version: str(raw.version, 20) || "1.0",
    description: str(raw.description, MOD_LIMITS.description),
    ...(has(raw.background) ? { background: String(raw.background).replace(/^\.?\//, "") } : {}),
    widgets,
    tokens,
    layout: layout.sidebar === "left" || layout.sidebar === "right" ? { sidebar: layout.sidebar } : {},
    pacing: pacing.history === "full" || pacing.history === "standard" || pacing.history === "low" ? { history: pacing.history } : {},
  };
  if (!manifest.background && !widgets.length && !Object.keys(tokens).length && !manifest.layout.sidebar && !manifest.pacing.history)
    throw new Error("This mod doesn't change anything yet: give it a background, a widget, tokens, a layout or pacing.");
  return { manifest, files };
}

/** what the mod changes, in words, for the Mods Manager and the Marketplace */
export function modSummary(m: ModManifest): string[] {
  const out: string[] = [];
  if (m.background) out.push("Animated background");
  if (m.widgets.length) out.push(m.widgets.length === 1 ? `Widget: ${m.widgets[0].title}` : `${m.widgets.length} widgets`);
  if (Object.keys(m.tokens).length) out.push(`${Object.keys(m.tokens).length} theme tokens`);
  if (m.layout.sidebar) out.push(`Sidebar on the ${m.layout.sidebar}`);
  if (m.pacing.history) out.push(`Conversation history: ${m.pacing.history}`);
  return out;
}

/* ---------------- frames ---------------- */

/** no network, no plugins, no forms, nothing but inline code and data: pictures */
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** the SparkModAPI inside a frame: a frozen object that only posts messages to the host */
const BRIDGE = `(function(){
var seq=0,waits={},subs={},P=parent;
function call(op,args){return new Promise(function(ok,no){var id=++seq;waits[id]={ok:ok,no:no};P.postMessage({__sparkMod:1,id:id,op:op,args:args||[]},"*");});}
addEventListener("message",function(e){if(e.source!==P)return;var d=e.data;if(!d||d.__sparkHost!==1)return;
if(d.id&&waits[d.id]){var w=waits[d.id];delete waits[d.id];if(d.error)w.no(new Error(d.error));else w.ok(d.value);}
else if(d.event&&subs[d.event]){subs[d.event].slice().forEach(function(f){try{f(d.value)}catch(_){}});}});
var api={version:1,
toast:function(text,kind){return call("toast",[String(text),kind])},
setTokens:function(map){return call("setTokens",[map])},
resetTokens:function(){return call("resetTokens")},
getState:function(){return call("getState")},
resize:function(w,h){return call("resize",[w,h])},
storage:Object.freeze({get:function(k){return call("storage.get",[String(k)])},set:function(k,v){return call("storage.set",[String(k),v])},remove:function(k){return call("storage.remove",[String(k)])}}),
on:function(ev,f){ev=String(ev);(subs[ev]=subs[ev]||[]).push(f);if(subs[ev].length===1)call("subscribe",[ev]);return function(){subs[ev]=(subs[ev]||[]).filter(function(x){return x!==f})}}};
Object.defineProperty(window,"spark",{value:Object.freeze(api)});
Object.defineProperty(window,"SparkModAPI",{value:window.spark});
})();`;

const esc = (s: string) => s.replace(/<\/(script|style)/gi, "<\\/$1");

/** one of the mod's HTML files as a srcdoc: its own scripts and styles inlined, nothing fetched */
export function frameDoc(mod: Mod, file: string, kind: "background" | "widget"): string {
  let html = mod.files[file] ?? "";
  html = html.replace(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi, (_, src: string) => {
    const t = mod.files[src.replace(/^\.?\//, "")];
    return t === undefined ? "" : `<script>${esc(t)}</script>`;
  });
  html = html.replace(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi, (tag, href: string) => {
    if (!/stylesheet/i.test(tag)) return "";
    const t = mod.files[href.replace(/^\.?\//, "")];
    return t === undefined ? "" : `<style>${esc(t)}</style>`;
  });
  // the policy must come first: a later one can only add limits
  html = html.replace(/<meta[^>]+http-equiv[^>]*>/gi, "");
  const base = kind === "background" ? "html,body{margin:0;height:100%;overflow:hidden;background:transparent}" : "html,body{margin:0;background:transparent;color:#ececee;font:13px/1.4 system-ui,sans-serif}";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${BRIDGE}</script><style>${base}</style></head><body>${html.replace(/<!doctype[^>]*>/i, "")}</body></html>`;
}
