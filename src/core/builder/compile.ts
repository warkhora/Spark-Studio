/* ============================================================
   The website builder's compiler.

   Turns a session's files into a site a browser can open: every <script type="module">
   (and any .ts/.tsx/.jsx script) is bundled with esbuild, packages come from esm.sh at the
   version in package.json, CSS / CSS modules / JSON / SVG / images and Tailwind work, and
   each element is marked with the place in the source it comes from, so the inspector can
   edit it. Build errors come back as a list with file, line and column.

   esbuild runs as WebAssembly in a worker, so it needs no Node install and no native binary.
   ============================================================ */

import type { BuildOptions, Loader, Message, Plugin } from "esbuild-wasm";
import type { Files } from "../workspace/vfs";
import { annotateHtml } from "./sourceEdit";
import type { RawMap } from "./sourceMap";

export interface Problem {
  kind: "build" | "runtime" | "resource" | "console";
  text: string;
  file?: string;
  line?: number;
  column?: number;
  /** the offending line of source */
  code?: string;
}

export interface Site {
  /** path (from the site's root) → text */
  files: Record<string, string>;
  /** page shown first */
  entry: string;
  /** the site's root within the project: "" or "app/" */
  base: string;
  problems: Problem[];
  maps: Record<string, RawMap>;
}

type Esbuild = typeof import("esbuild-wasm");
let engine: Promise<Esbuild> | null = null;

/** load the compiler (once) */
export function loadCompiler(): Promise<Esbuild> {
  engine ??= (async () => {
    const [es, wasm] = await Promise.all([import("esbuild-wasm"), import("esbuild-wasm/esbuild.wasm?url")]);
    await es.initialize({ wasmURL: wasm.default, worker: true });
    return es;
  })().catch((e) => {
    engine = null;
    throw e;
  });
  return engine;
}

/** the HTML file a project opens with */
export function siteEntry(files: Files): string | null {
  if (files["index.html"]) return "index.html";
  const pages = Object.keys(files).filter((p) => /\.html?$/i.test(p) && !/(^|\/)(node_modules|dist|build|coverage)\//.test(p));
  pages.sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  return pages.find((p) => /(^|\/)index\.html$/.test(p)) ?? pages[0] ?? null;
}

interface Pkg {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
const parse = <T>(text: string | undefined): T | null => {
  try {
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
};

const FRAMEWORKS: [dep: string, name: string][] = [
  ["next", "Next.js"],
  ["nuxt", "Nuxt"],
  ["astro", "Astro"],
  ["@sveltejs/kit", "SvelteKit"],
  ["svelte", "Svelte"],
  ["vue", "Vue"],
  ["@angular/core", "Angular"],
  ["@remix-run/dev", "Remix"],
  ["solid-js", "Solid"],
  ["gatsby", "Gatsby"],
];

/** the framework, when a project's pages only exist while its own dev server runs */
export function needsDevServer(files: Files): string | null {
  const pkg = parse<Pkg>(files["package.json"]?.content);
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const found = FRAMEWORKS.find(([dep]) => deps[dep]);
  if (!found) return null;
  // e.g. Vue from a CDN, on plain pages, needs no build
  return found[0] === "solid-js" || !siteEntry(files) || Object.keys(files).some((p) => /\.(vue|svelte|astro)$/.test(p)) ? found[1] : null;
}

/* ---------------- paths ---------------- */

const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
function join(dir: string, rel: string): string {
  const out: string[] = [];
  for (const s of `${dir}${rel}`.split("/")) {
    if (!s || s === ".") continue;
    if (s === "..") out.pop();
    else out.push(s);
  }
  return out.join("/");
}

const EXT = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".json", ".css", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"];
const ASSET = /\.(png|jpe?g|gif|webp|avif|ico|bmp|svg|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm|glb|gltf|pdf)$/i;
const WEB_TEXT = /\.(html?|css|m?js|json|svg|txt|xml|webmanifest|csv|md|glsl|vert|frag)$/i;
const CODE = /\.(m?[jt]sx?|cjs)$/i;
const LOADERS: Record<string, Loader> = { ts: "ts", tsx: "tsx", mts: "ts", cts: "ts", js: "jsx", jsx: "jsx", mjs: "jsx", cjs: "jsx", json: "json", css: "css" };
const loaderOf = (p: string): Loader => LOADERS[p.split(".").pop()!.toLowerCase()] ?? "text";
const isTailwind = (css: string) => /@import\s+["']tailwindcss|@tailwind\s|@apply\s|@theme\b/.test(css);

/* ---------------- packages ---------------- */

const PINNED: Record<string, string> = { react: "19.2.0", "react-dom": "19.2.0" };

/** where a package is loaded from, at the version package.json asks for */
function packageUrls(files: Files, base: string): (spec: string) => string {
  const pkg = parse<Pkg>((files[`${base}package.json`] ?? files["package.json"])?.content);
  const want = { ...pkg?.devDependencies, ...pkg?.dependencies };
  const version = (name: string): string | undefined => {
    const v = String(want[name] ?? "")
      .replace(/^[\^~>=<\s]+/, "")
      .split(/\s/)[0];
    return /^\d/.test(v) ? v : PINNED[name];
  };
  const deps = `deps=react@${version("react")},react-dom@${version("react-dom")}`;
  return (spec) => {
    const m = /^(@[^/]+\/[^/]+|[^/]+)(\/.*)?$/.exec(spec);
    if (!m) return spec;
    const v = version(m[1]);
    // development builds say what went wrong, instead of "Minified React error #31"
    return `https://esm.sh/${m[1]}${v ? `@${v}` : ""}${m[2] ?? ""}?dev${m[1] === "react" ? "" : `&${deps}`}`;
  };
}

/** React's dev runtime, which also marks each DOM element with its place in the source */
const JSX_RUNTIME = `import * as R from "react/jsx-runtime";
export const Fragment = R.Fragment;
export function jsxDEV(type, props, key, isStatic, source) {
  if (typeof type === "string" && source && !(props && props["data-spark-src"])) props = { ...props, "data-spark-src": "j:" + source.fileName.replace(/^vfs:/, "") + ":" + source.lineNumber + ":" + source.columnNumber };
  return (isStatic ? R.jsxs : R.jsx)(type, props, key);
}`;

/** @/… and the paths of tsconfig.json */
function aliases(files: Files, base: string): (spec: string) => string | null {
  const raw = (files[`${base}tsconfig.app.json`] ?? files[`${base}tsconfig.json`] ?? files[`${base}jsconfig.json`])?.content;
  const cfg = parse<{ compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }>(
    raw
      ?.replace(/^\s*\/\/.*$/gm, "")
      .replace(/\/\*[^*]*\*\//g, "")
      .replace(/,(\s*[}\]])/g, "$1")
  );
  const root = cfg?.compilerOptions?.baseUrl ?? ".";
  const map: [string, string][] = Object.entries(cfg?.compilerOptions?.paths ?? {}).map(([k, v]) => [k.replace(/\*$/, ""), join("", `${root}/${String(v[0]).replace(/\*$/, "")}`)]);
  if (!map.some(([k]) => k === "@/")) map.push(["@/", Object.keys(files).some((p) => p.startsWith(`${base}src/`)) ? "src" : ""]);
  return (spec) => {
    for (const [k, to] of map) if (k && spec.startsWith(k)) return join(base, `${to}/${spec.slice(k.length)}`);
    return null;
  };
}

function projectPlugin(files: Files, base: string, inline: Record<string, string>, importMap: Set<string>): Plugin {
  const url = packageUrls(files, base);
  const alias = aliases(files, base);
  const read = (p: string) => inline[p] ?? files[p]?.content;
  const find = (p: string) => EXT.map((e) => p + e).find((c) => read(c) !== undefined) ?? null;
  const served = (p: string) => (p.startsWith(base) ? p.slice(base.length) : p).replace(/^public\//, "");
  return {
    name: "spark-project",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === "entry-point") return { path: join("", a.path), namespace: "vfs" };
        if (/^(https?:)?\/\/|^data:|^blob:/.test(a.path)) return { path: a.path, external: true };
        if (a.path === "react/jsx-dev-runtime" && a.namespace !== "jsx") return { path: "jsx", namespace: "jsx" };
        const [spec, query = ""] = a.path.split("?");
        const css = a.kind === "import-rule" || a.kind === "url-token";
        const from = a.namespace === "vfs" ? dirOf(a.importer.replace(/^vfs:/, "")) : base;
        const local = spec.startsWith(".") ? join(from, spec) : spec.startsWith("/") ? join(base, spec) : css ? join(from, spec) : alias(spec);
        if (a.kind === "url-token") return { path: spec.startsWith("#") ? a.path : `/${served(local ?? spec)}`, external: true };
        if (local !== null) {
          const hit = find(local);
          if (/\braw\b/.test(query) && hit) return { path: hit, namespace: "raw" };
          if (/\burl\b/.test(query) || ASSET.test(spec)) return { path: served(hit ?? local), namespace: "asset" };
          if (hit) return { path: hit, namespace: "vfs" };
          if (a.kind === "import-rule" && !/^[./]/.test(spec)) return { path: url(spec).replace(/\?.*$/, ""), external: true };
          return { errors: [{ text: `Can't find "${a.path}"` }] };
        }
        if (importMap.has(spec) || [...importMap].some((k) => k.endsWith("/") && spec.startsWith(k))) return { path: a.path, external: true };
        if (/\.css$/.test(spec) || spec.startsWith("@fontsource")) return { path: spec, namespace: "pkg-css" };
        if (/^(node|virtual):/.test(spec)) return { errors: [{ text: `"${spec}" doesn't exist in a browser` }] };
        return { path: url(spec), external: true };
      });
      b.onLoad({ filter: /.*/, namespace: "jsx" }, () => ({ contents: JSX_RUNTIME, loader: "js" }));
      b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: read(a.path) ?? "", loader: "text" }));
      b.onLoad({ filter: /.*/, namespace: "asset" }, (a) => ({ contents: `export default ${JSON.stringify(`/${a.path}`)}`, loader: "js" }));
      b.onLoad({ filter: /.*/, namespace: "pkg-css" }, (a) => ({
        contents: `const l=document.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(url(a.path).replace(/\?.*$/, ""))};document.head.append(l);`,
        loader: "js",
      }));
      b.onLoad({ filter: /.*/, namespace: "vfs" }, (a) => {
        const text = read(a.path);
        if (text === undefined) return { errors: [{ text: `Can't find ${a.path}` }] };
        if (/\.(s[ac]ss|less|styl)$/i.test(a.path)) return { errors: [{ text: `${a.path} needs a CSS preprocessor. Start the project's dev server, or use plain CSS.` }] };
        if (/\.(vue|svelte|astro)$/i.test(a.path)) return { errors: [{ text: `${a.path} needs its framework's compiler. Start the project's dev server to preview it.` }] };
        if (/\.module\.css$/i.test(a.path)) return { contents: text, loader: "local-css" };
        if (/\.css$/i.test(a.path) && isTailwind(text))
          return { contents: `const s=document.createElement("style");s.type="text/tailwindcss";s.textContent=${JSON.stringify(tailwindCss(text))};document.head.append(s);`, loader: "js" };
        return { contents: text, loader: loaderOf(a.path) };
      });
    },
  };
}

/* ---------------- Tailwind ---------------- */

/** v3 directives → what v4's in-browser build understands */
const tailwindCss = (css: string) => {
  let n = 0;
  return css.replace(/@tailwind\s+\w+\s*;/g, () => (n++ ? "" : '@import "tailwindcss";'));
};

/** Tailwind for the project's pages, as a script tag ("" when it isn't used) */
async function tailwindHead(es: Esbuild, files: Files, base: string): Promise<string> {
  const pkg = parse<Pkg>((files[`${base}package.json`] ?? files["package.json"])?.content);
  const dep = { ...pkg?.dependencies, ...pkg?.devDependencies }.tailwindcss;
  const css = Object.entries(files).some(([p, f]) => p.startsWith(base) && p.endsWith(".css") && isTailwind(f.content));
  if (!css && !dep) return "";
  const config = ["ts", "js", "cjs", "mjs"].map((e) => `${base}tailwind.config.${e}`).find((p) => files[p]);
  if (!(dep ? /^[\^~]?3\b/.test(dep) : config)) return `<script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>`;
  let theme = "";
  if (config)
    try {
      const stub: Plugin = {
        name: "stub",
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => ({ path: a.path, namespace: "stub" }));
          b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports=new Proxy(function(){return{}},{get:(t,k)=>k==='__esModule'?false:{}})", loader: "js" }));
        },
      };
      const r = await es.build({ stdin: { contents: files[config].content, loader: "ts", sourcefile: config }, bundle: true, write: false, format: "iife", globalName: "__tw", plugins: [stub], logLevel: "silent" });
      theme = `<script>${r.outputFiles[0].text.replace(/<\/script/gi, "<\\/script")};try{const c=__tw.default||__tw;tailwind.config={darkMode:c.darkMode,theme:c.theme}}catch(e){}</script>`;
    } catch {
      /* the default theme */
    }
  return `<script src="https://cdn.tailwindcss.com/3.4.17"></script>${theme}`;
}

/* ---------------- compile ---------------- */

const buildProblem = (m: Message): Problem => ({
  kind: "build",
  text: m.text,
  ...(m.location ? { file: m.location.file.replace(/^vfs:/, ""), line: m.location.line, column: m.location.column + 1, code: m.location.lineText.trim().slice(0, 200) } : {}),
});

const attrOf = (attrs: string, name: string) =>
  new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
    .exec(attrs)
    ?.slice(1)
    .find((v) => v !== undefined);

/** put markup at the very start of <head> */
export function injectHead(html: string, markup: string): string {
  if (/<head[\s>]/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => h + markup);
  if (/<html[\s>]/i.test(html)) return html.replace(/<html[^>]*>/i, (h) => `${h}<head>${markup}</head>`);
  if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, (d) => d + markup);
  return markup + html;
}

/** Create React App and friends: the page has no script tag, the bundler adds one */
const IMPLIED_ENTRIES = ["src/index.tsx", "src/index.jsx", "src/index.js", "src/main.tsx", "src/main.jsx", "src/main.ts", "src/main.js", "src/index.ts"];

/** compile the whole site; null when there is no page to show */
export async function compileSite(files: Files, opts: { head: string; annotate?: boolean }): Promise<Site | null> {
  const start = siteEntry(files);
  if (!start) return null;
  const es = await loadCompiler();
  // public/index.html: the project around it is the site
  const base = /(^|\/)public\/index\.html$/.test(start) ? start.slice(0, -"public/index.html".length) : dirOf(start);
  const site: Site = { files: {}, entry: start.slice(base.length), base, problems: [], maps: {} };
  const jsxSource = /"jsxImportSource"\s*:\s*"([^"]+)"/.exec(files[`${base}tsconfig.json`]?.content ?? "")?.[1] ?? "react";

  for (const [p, f] of Object.entries(files)) if (p.startsWith(base) && WEB_TEXT.test(p) && !/(^|\/)(\.|node_modules\/)/.test(p)) site.files[p.slice(base.length)] = f.content;

  const inline: Record<string, string> = {};
  const entries = new Map<string, string>(); // output name → source path
  const importMap = new Set<string>();
  const classic: string[] = [];
  const pages = Object.keys(site.files).filter((p) => /\.html?$/i.test(p));
  const scriptsOf = new Map<string, string[]>();
  const tailwind = await tailwindHead(es, files, base);

  for (const page of pages) {
    const scripts: string[] = [];
    const resolve = (ref: string) => {
      const clean = ref.replace(/%PUBLIC_URL%/, "").split(/[?#]/)[0];
      const p = clean.startsWith("/") ? join(base, clean) : join(dirOf(base + page), clean);
      return files[p] ? p : null;
    };
    const bundle = (path: string) => {
      const name = path.slice(base.length).replace(/\.[^.]+$/, "").replace(/[^\w/-]/g, "_");
      entries.set(name, path);
      scripts.push(name);
      return `<script type="module" src="/__spark/${name}.js"></script>`;
    };
    let html = opts.annotate ? annotateHtml(site.files[page], base + page) : site.files[page];
    let n = 0;
    html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string, body: string) => {
      const type = (attrOf(attrs, "type") ?? "").toLowerCase();
      const src = attrOf(attrs, "src");
      if (type === "importmap") {
        for (const k of Object.keys(parse<{ imports?: Record<string, string> }>(body)?.imports ?? {})) importMap.add(k);
        return tag;
      }
      if (type && !/^(module|text\/javascript|application\/javascript)$/.test(type)) return tag;
      if (src) {
        const p = resolve(src);
        if (!p) return tag;
        if (type === "module" || /\.(tsx?|jsx)$/i.test(p)) return bundle(p);
        classic.push(p);
        return tag;
      }
      if (type !== "module" || !body.trim()) return tag;
      const p = `${base}${page.replace(/\.html?$/i, "")}__inline${++n}.js`;
      inline[p] = body;
      return bundle(p);
    });
    if (!/<script/i.test(html)) {
      const main = /id=["'](root|app)["']/.test(html) ? IMPLIED_ENTRIES.map((p) => base + p).find((p) => files[p]) : undefined;
      if (main) {
        const tag = bundle(main);
        html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${tag}</body>`) : html + tag;
      }
    }
    if (tailwind)
      html = html.replace(/<link\b([^>]*)>/gi, (tag, attrs: string) => {
        const p = /stylesheet/i.test(attrOf(attrs, "rel") ?? "") ? resolve(attrOf(attrs, "href") ?? "") : null;
        return p && isTailwind(files[p].content) ? `<style type="text/tailwindcss">${tailwindCss(files[p].content)}</style>` : tag;
      });
    scriptsOf.set(page, scripts);
    site.files[page] = html.replace(/%PUBLIC_URL%/g, "");
  }

  if (entries.size) {
    const options: BuildOptions & { write: false } = {
      entryPoints: [...entries].map(([out, path]) => ({ in: path, out })),
      bundle: true,
      splitting: true,
      format: "esm",
      outdir: "/__spark",
      write: false,
      sourcemap: "external",
      sourcesContent: false,
      jsx: "automatic",
      jsxImportSource: jsxSource,
      jsxDev: jsxSource === "react" && !!opts.annotate,
      target: "es2022",
      define: {
        "process.env.NODE_ENV": '"development"',
        "process.env.PUBLIC_URL": '""',
        "import.meta.env": JSON.stringify({ MODE: "development", DEV: true, PROD: false, SSR: false, BASE_URL: "/" }),
        "import.meta.hot": "undefined",
      },
      tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      logLevel: "silent",
      plugins: [projectPlugin(files, base, inline, importMap)],
    };
    try {
      const r = await es.build(options);
      for (const w of r.warnings) if (/import-is-undefined|assign-to-constant|assign-to-import/.test(w.id)) site.problems.push(buildProblem(w));
      for (const f of r.outputFiles) {
        const p = `__spark/${f.path.replaceAll(String.fromCharCode(92), "/").split("/__spark/").pop()}`;
        if (p.endsWith(".map")) {
          const m = parse<RawMap>(f.text);
          if (m) site.maps[p.slice(0, -4)] = { ...m, sources: m.sources.map((x) => x.replace(/^.*vfs:/, "")) };
        } else site.files[p] = f.text;
      }
      for (const [page, scripts] of scriptsOf) {
        const links = scripts.filter((x) => site.files[`__spark/${x}.css`]).map((x) => `<link rel="stylesheet" href="/__spark/${x}.css">`);
        if (links.length) site.files[page] = /<\/head>/i.test(site.files[page]) ? site.files[page].replace(/<\/head>/i, `${links.join("")}</head>`) : links.join("") + site.files[page];
      }
    } catch (e) {
      const errors = (e as { errors?: Message[] }).errors;
      if (!errors) throw e;
      site.problems.push(...errors.slice(0, 20).map(buildProblem));
    }
  }
  site.problems.push(...(await syntax(es, files, classic)));
  for (const page of pages) site.files[page] = injectHead(site.files[page], opts.head + tailwind);
  return site;
}

async function syntax(es: Esbuild, files: Files, paths: string[]): Promise<Problem[]> {
  const out: Problem[] = [];
  for (const p of new Set(paths)) {
    try {
      const r = await es.transform(files[p].content, { loader: loaderOf(p), sourcefile: p, jsx: "preserve", logLevel: "silent" });
      for (const w of r.warnings) if (w.id === "css-syntax-error") out.push(buildProblem(w));
    } catch (e) {
      out.push(...((e as { errors?: Message[] }).errors ?? []).slice(0, 5).map(buildProblem));
    }
    if (out.length > 20) break;
  }
  return out;
}

/** files that checkSyntax can say something about */
export const checkable = (path: string) => CODE.test(path) || /\.css$|(^|\/)package\.json$/i.test(path);

/** projects without a page (a Node script, a library): does every changed file at least parse? */
export async function checkSyntax(files: Files, paths: string[]): Promise<Problem[]> {
  const es = await loadCompiler();
  const here = paths.filter((p) => files[p]);
  const out = await syntax(
    es,
    files,
    here.filter((p) => CODE.test(p) || /\.css$/i.test(p))
  );
  for (const p of here.filter((x) => /(^|\/)package\.json$/.test(x)))
    try {
      JSON.parse(files[p].content);
    } catch (e) {
      out.push({ kind: "build", file: p, text: (e as Error).message });
    }
  return out;
}

/** "src/App.tsx:12:5 — message", for the agent and the problems list */
export function formatProblem(p: Problem): string {
  const where = p.file ? `${p.file}${p.line ? `:${p.line}${p.column ? `:${p.column}` : ""}` : ""} — ` : "";
  return `${where}${p.text}${p.code ? `\n    ${p.code}` : ""}`;
}
