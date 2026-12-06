/* ============================================================
   Spark Studio — web page reader (Vercel Function, Node.js runtime).

   GET /api/fetch-page?url=<url>                → readable page
       { url, title, text (markdown), headings[], links[], meta, truncated }
   GET /api/fetch-page?url=<url>&mode=design    → visual design tokens
       { palette[], backgrounds[], cssVariables[], fonts[], radii[], shadows[],
         breakpoints[], layout{}, themeColor }
   GET /api/fetch-page?url=<url>&mode=image     → { dataUrl, mime, bytes } (≤ 3 MB, for vision models)

   Guards: http(s) only, public hostnames only (no localhost / private /
   link-local IP literals), redirects followed manually and re-validated,
   timeouts, read caps, and a same-origin check for browser callers.
   ============================================================ */

const UA = "SparkStudio/2.2 (+https://sparkstudioai.vercel.app; page reader for the AI agent)";
const MAX_HTML = 3_000_000;
const MAX_CSS = 1_000_000;
const MAX_IMAGE = 3_000_000;
const MAX_CHARS = 28_000;

const CORS: Record<string, string> = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

/* ---------------- URL safety ---------------- */

export function isPublicUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || (!h.includes(".") && !h.includes(":"))) return null;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null;
  }
  if (h.includes(":") && (h === "::1" || h === "::" || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith("::ffff:"))) return null;
  return u;
}

function crossSiteBrowserRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host && request.headers.get("host") !== new URL(origin).host;
  } catch {
    return true;
  }
}

/** fetch a public URL, following redirects manually and re-validating each hop */
async function fetchPublic(start: URL, accept: string, ms = 12_000): Promise<{ res: Response; url: URL }> {
  let current = start;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(current, { headers: { "user-agent": UA, accept }, redirect: "manual", signal: AbortSignal.timeout(ms) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) {
      const next = isPublicUrl(new URL(loc, current).toString());
      if (!next) throw new Error("Redirected to a non-public address.");
      current = next;
      continue;
    }
    return { res, url: current };
  }
  throw new Error("Too many redirects.");
}

async function readCapped(res: Response, cap: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= cap) {
      await reader.cancel();
      break;
    }
  }
  const all = new Uint8Array(Math.min(size, cap));
  let o = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, all.length - o);
    if (take <= 0) break;
    all.set(c.subarray(0, take), o);
    o += take;
  }
  return all;
}
const readText = async (res: Response, cap: number) => new TextDecoder().decode(await readCapped(res, cap));

/* ---------------- HTML → readable markdown ---------------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (ENTITIES[k] != null) return ENTITIES[k];
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16) || 32);
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10) || 32);
    return m;
  });
const strip = (s: string) => decode(s.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

function metaContent(html: string, key: string): string | undefined {
  const re = new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  const v = tag?.match(/content=["']([^"']*)["']/i)?.[1];
  return v ? decode(v).trim() : undefined;
}

export function readable(html: string, base: URL) {
  const title = strip(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const meta = {
    description: metaContent(html, "description") ?? metaContent(html, "og:description"),
    ogTitle: metaContent(html, "og:title"),
    ogImage: metaContent(html, "og:image"),
    siteName: metaContent(html, "og:site_name"),
    lang: html.match(/<html[^>]+lang=["']([^"']+)/i)?.[1],
    canonical: html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)/i)?.[1],
  };
  let body = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|iframe|canvas|form|button|select)\b[\s\S]*?<\/\1>/gi, "");
  const main = body.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  if (main && strip(main).length > 400) body = main;
  else body = body.replace(/<(nav|footer|aside)\b[\s\S]*?<\/\1>/gi, "");

  const headings = [...body.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({ level: Number(m[1]), text: strip(m[2]) })).filter((h) => h.text).slice(0, 60);
  const links: { text: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const m of body.matchAll(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const url = new URL(decode(m[1]), base).toString();
      const text = strip(m[2]);
      if (!text || seen.has(url) || !/^https?:/.test(url)) continue;
      seen.add(url);
      links.push({ text: text.slice(0, 120), url });
      if (links.length >= 80) break;
    } catch {
      /* skip */
    }
  }

  const text = decode(
    body
      .replace(/<h([1-6])[^>]*>/gi, (_m, l: string) => `\n\n${"#".repeat(Number(l))} `)
      .replace(/<\/h[1-6]>/gi, "\n")
      .replace(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
        const t = strip(inner);
        try {
          return t ? `[${t}](${new URL(decode(href), base).toString()})` : "";
        } catch {
          return t;
        }
      })
      .replace(/<(strong|b)>/gi, "**")
      .replace(/<\/(strong|b)>/gi, "**")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<pre[^>]*>/gi, "\n```\n")
      .replace(/<\/pre>/gi, "\n```\n")
      .replace(/<code[^>]*>/gi, "`")
      .replace(/<\/code>/gi, "`")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|section|tr|table|ul|ol|blockquote)>/gi, "\n\n")
      .replace(/<(td|th)[^>]*>/gi, " | ")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, meta, headings, links, text };
}

/* ---------------- design tokens ---------------- */

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

function normColor(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
    if (h.length === 6 || h.length === 8) return `#${h.slice(0, 6)}`;
    return null;
  }
  m = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (m) return toHex(+m[1], +m[2], +m[3]);
  m = s.match(/^hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%/);
  if (m) {
    const [h, sat, l] = [+m[1] / 360, +m[2] / 100, +m[3] / 100];
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const a = sat * Math.min(l, 1 - l);
      return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return toHex(f(0), f(8), f(4));
  }
  return null;
}

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;
const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

export function designTokens(html: string, css: string) {
  const palette = new Map<string, number>();
  const backgrounds = new Map<string, number>();
  const fonts = new Map<string, number>();
  const radii = new Map<string, number>();
  const shadows = new Map<string, number>();
  const breakpoints = new Map<string, number>();
  const vars: { name: string; value: string }[] = [];
  const all = `${css}\n${[...html.matchAll(/style=["']([^"']+)["']/gi)].map((m) => m[1]).join(";")}`;

  for (const m of all.matchAll(COLOR_RE)) {
    const c = normColor(m[0]);
    if (c) bump(palette, c);
  }
  for (const m of all.matchAll(/background(?:-color)?\s*:\s*([^;}]+)/gi)) {
    for (const c of m[1].match(COLOR_RE) ?? []) {
      const n = normColor(c);
      if (n) bump(backgrounds, n);
    }
  }
  for (const m of all.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const v = m[1].trim().replace(/\s*!important/, "");
    if (!/var\(/.test(v)) bump(fonts, v.slice(0, 120));
  }
  for (const m of html.matchAll(/fonts\.googleapis\.com\/css2?\?([^"']+)/gi)) {
    for (const fam of m[1].matchAll(/family=([^&:;]+)/g)) bump(fonts, `${decodeURIComponent(fam[1]).replace(/\+/g, " ")} (Google Fonts)`);
  }
  for (const m of all.matchAll(/border-radius\s*:\s*([^;}]+)/gi)) bump(radii, m[1].trim().slice(0, 40));
  for (const m of all.matchAll(/box-shadow\s*:\s*([^;}]+)/gi)) if (!/^none/i.test(m[1].trim())) bump(shadows, m[1].trim().slice(0, 100));
  for (const m of all.matchAll(/@media[^{]*\((?:min|max)-width\s*:\s*([\d.]+(?:px|em|rem))/gi)) bump(breakpoints, m[1]);
  const seenVar = new Set<string>();
  for (const m of all.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) {
    if (seenVar.has(m[1])) continue;
    seenVar.add(m[1]);
    vars.push({ name: m[1], value: m[2].trim().slice(0, 80) });
    if (vars.length >= 60) break;
  }

  const count = (re: RegExp) => (html.match(re) ?? []).length;
  const layout = {
    landmarks: {
      header: count(/<header\b/gi),
      nav: count(/<nav\b/gi),
      main: count(/<main\b/gi),
      section: count(/<section\b/gi),
      article: count(/<article\b/gi),
      aside: count(/<aside\b/gi),
      footer: count(/<footer\b/gi),
    },
    elements: { buttons: count(/<button\b/gi), forms: count(/<form\b/gi), images: count(/<img\b/gi), svgs: count(/<svg\b/gi), inputs: count(/<input\b/gi) },
    css: {
      flex: (all.match(/display\s*:\s*(?:inline-)?flex/gi) ?? []).length,
      grid: (all.match(/display\s*:\s*(?:inline-)?grid/gi) ?? []).length,
      maxWidths: top(new Map((all.match(/max-width\s*:\s*[\d.]+(?:px|rem|em|ch)/gi) ?? []).map((v) => [v.replace(/max-width\s*:\s*/i, ""), 1] as [string, number])), 6).map((x) => x.value),
    },
    // utility-class frameworks leave fingerprints in class names
    framework: /class="[^"]*\b(?:flex|grid|px-\d|text-(?:sm|lg|xl))\b/.test(html) ? "utility classes (likely Tailwind)" : /class="[^"]*\b(?:container|row|col-(?:md|lg)-\d)\b/.test(html) ? "Bootstrap-style grid" : "custom CSS",
  };

  return {
    themeColor: metaContent(html, "theme-color"),
    palette: top(palette, 16),
    backgrounds: top(backgrounds, 8),
    cssVariables: vars,
    fonts: top(fonts, 8),
    radii: top(radii, 8),
    shadows: top(shadows, 5),
    breakpoints: top(breakpoints, 8).map((b) => b.value),
    layout,
  };
}

/* ---------------- handler ---------------- */

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET") return json(405, { error: "Use GET /api/fetch-page?url=…" });
  if (crossSiteBrowserRequest(request)) return json(403, { error: "Cross-site requests are not allowed." });
  const params = new URL(request.url).searchParams;
  const mode = params.get("mode") ?? "page";
  const start = isPublicUrl(params.get("url") ?? "");
  if (!start) return json(400, { error: "Provide a public http(s) URL." });

  try {
    if (mode === "image") {
      const { res, url } = await fetchPublic(start, "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5");
      if (!res.ok) return json(502, { error: `Upstream returned ${res.status}` });
      const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!/^image\/(png|jpeg|jpg|gif|webp)$/.test(mime)) {
        return json(415, { error: mime === "image/svg+xml" ? "SVG isn't supported by vision models — use fetch_webpage to read its markup." : `Not a supported image type: ${mime || "unknown"} (png, jpeg, gif, webp).` });
      }
      const len = Number(res.headers.get("content-length") ?? 0);
      if (len > MAX_IMAGE) return json(413, { error: `Image too large (${len} bytes, max ${MAX_IMAGE}).` });
      const bytes = await readCapped(res, MAX_IMAGE + 1);
      if (bytes.byteLength > MAX_IMAGE) return json(413, { error: `Image too large (max ${MAX_IMAGE} bytes).` });
      return json(200, { url: url.toString(), mime, bytes: bytes.byteLength, dataUrl: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}` });
    }

    const { res, url } = await fetchPublic(start, "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5");
    if (!res.ok) return json(502, { error: `Upstream returned ${res.status}` });
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!/html|xml|text\/|json|markdown/.test(type)) return json(415, { error: `Unsupported content type: ${type || "unknown"}` });
    const raw = await readText(res, MAX_HTML);

    if (mode === "design") {
      if (!/html/.test(type)) return json(415, { error: "Design inspection needs an HTML page." });
      let css = [...raw.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
      const sheets = [...raw.matchAll(/<link\b[^>]*rel=["'][^"']*stylesheet[^"']*["'][^>]*>/gi)]
        .map((m) => m[0].match(/href=["']([^"']+)["']/i)?.[1])
        .filter((h): h is string => !!h)
        .slice(0, 6);
      const fetched: string[] = [];
      await Promise.all(
        sheets.map(async (href) => {
          const u = isPublicUrl(new URL(decode(href), url).toString());
          if (!u) return;
          try {
            const r = await fetchPublic(u, "text/css,*/*;q=0.1", 8000);
            if (r.res.ok) {
              css += `\n${await readText(r.res, MAX_CSS)}`;
              fetched.push(r.url.toString());
            }
          } catch {
            /* skip unreachable stylesheet */
          }
        })
      );
      return json(200, { url: url.toString(), title: strip(raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""), stylesheets: fetched, ...designTokens(raw, css) });
    }

    if (/html|xml/.test(type)) {
      const r = readable(raw, url);
      const truncated = r.text.length > MAX_CHARS;
      return json(200, { url: url.toString(), title: r.title, meta: r.meta, headings: r.headings, links: r.links, text: truncated ? r.text.slice(0, MAX_CHARS) : r.text, truncated, contentType: type });
    }
    const text = raw.trim();
    return json(200, { url: url.toString(), title: "", meta: {}, headings: [], links: [], text: text.slice(0, MAX_CHARS), truncated: text.length > MAX_CHARS, contentType: type });
  } catch (e) {
    return json(502, { error: `Could not fetch: ${(e as Error).message}` });
  }
}

export default { fetch: handle };
