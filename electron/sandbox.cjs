/* The website builder's sandbox: preview://<random>/ shows either a site the page compiled
   (its files live in memory) or the user's own dev server, relayed.

   • Every preview gets an unguessable host name, and its frame has an opaque origin
     (sandboxed without allow-same-origin), so previews can't reach the app or each other.
   • From a connected folder only images, fonts and media are served. Never dotfiles or
     source: a preview runs AI-written code and must not be able to read e.g. ".env".
   • Only servers on this computer can be relayed. */

const { randomBytes } = require("node:crypto");
const path = require("node:path");

const MIME = {
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", json: "application/json", map: "application/json",
  svg: "image/svg+xml", xml: "application/xml", txt: "text/plain", md: "text/plain", webmanifest: "application/manifest+json",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", bmp: "image/bmp",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm", glb: "model/gltf-binary", pdf: "application/pdf",
};
const ASSET = new Set(["svg", "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "bmp", "woff", "woff2", "ttf", "otf", "mp3", "wav", "ogg", "mp4", "webm", "glb"]);
const extOf = (p) => path.posix.extname(p).slice(1).toLowerCase();
const typeOf = (p) => {
  const t = MIME[extOf(p)] ?? "application/octet-stream";
  return /^text\/|json|xml|javascript/.test(t) ? `${t}; charset=utf-8` : t;
};

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d{2,5}$/i;
const DROP_REQUEST = new Set(["host", "origin", "referer", "connection", "accept-encoding", "cookie", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest"]);
const DROP_RESPONSE = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie", "content-security-policy", "x-frame-options", "cross-origin-embedder-policy", "cross-origin-opener-policy", "cross-origin-resource-policy", "access-control-allow-origin"]);
const MAX_SITES = 24;

function createSandbox({ fetch, readAsset }) {
  /** key (which preview) → host; host → site */
  const hosts = new Map();
  const sites = new Map();

  function open(key, site) {
    let host = hosts.get(key);
    if (!host) {
      host = `p${randomBytes(16).toString("hex")}`;
      hosts.set(key, host);
      while (hosts.size > MAX_SITES) {
        const oldest = hosts.keys().next().value;
        sites.delete(hosts.get(oldest));
        hosts.delete(oldest);
      }
    }
    sites.set(host, site);
    return `preview://${host}`;
  }

  const reply = (status, body, type) => new Response(body, { status, headers: { "content-type": type, "cache-control": "no-store", "access-control-allow-origin": "*" } });

  async function serve(site, pathname) {
    const p = pathname.replace(/^\/+/, "").replace(/\/+$/, "");
    const tries = p ? [p, `public/${p}`, `${p}/index.html`, `${p}.html`] : [site.entry, "index.html"];
    for (const t of tries) if (t && Object.hasOwn(site.files, t)) return reply(200, site.files[t], typeOf(t));
    if (p && site.root && ASSET.has(extOf(p))) {
      for (const rel of [[site.base, p], [site.base, "public", p]]) {
        const buf = await readAsset(site.root, rel.join("/").split("/").filter(Boolean));
        if (buf) return reply(200, buf, typeOf(p));
      }
    }
    // client-side routes: the app's own page
    if (!extOf(p) && site.entry && site.files[site.entry]) return reply(200, site.files[site.entry], "text/html; charset=utf-8");
    return reply(404, `Not found: /${p}`, "text/plain; charset=utf-8");
  }

  async function relay(site, request, url) {
    const headers = {};
    request.headers.forEach((v, k) => !DROP_REQUEST.has(k) && (headers[k] = v));
    headers.origin = site.target;
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    let res;
    try {
      res = await fetch(`${site.target}${url.pathname}${url.search}`, { method: request.method, headers, body, credentials: "omit" });
    } catch (e) {
      return reply(502, `The dev server at ${site.target} isn't answering (${e.message}).`, "text/plain; charset=utf-8");
    }
    const out = new Headers();
    res.headers.forEach((v, k) => !DROP_RESPONSE.has(k.toLowerCase()) && out.set(k, v));
    out.set("access-control-allow-origin", "*");
    out.set("cache-control", "no-store");
    const empty = res.status === 204 || res.status === 304;
    if (!/text\/html/i.test(res.headers.get("content-type") ?? "")) return new Response(empty ? null : res.body, { status: res.status, headers: out });
    const html = await res.text();
    return new Response(/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + site.head) : site.head + html, { status: res.status, headers: out });
  }

  return {
    /** files: { path: text } already compiled; root/base: the connected folder, for images */
    publish(key, { files, entry, root, base } = {}) {
      const clean = {};
      for (const [k, v] of Object.entries(files ?? {})) if (typeof v === "string") clean[k] = v;
      return open(String(key), { files: clean, entry: typeof entry === "string" ? entry : null, root: typeof root === "string" ? root : null, base: typeof base === "string" ? base : "" });
    },
    /** show a dev server running on this computer; `head` is added to its pages */
    proxy(key, target, head) {
      const t = String(target).replace(/\/+$/, "");
      if (!LOCAL.test(t)) throw new Error("Only a server on this computer can be shown here.");
      return open(String(key), { target: t, head: String(head ?? "") });
    },
    async handle(request) {
      const url = new URL(request.url);
      const site = sites.get(url.host);
      if (!site) return reply(404, "This preview is closed.", "text/plain");
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return reply(400, "bad path", "text/plain");
      }
      return site.target ? relay(site, request, url) : serve(site, pathname);
    },
  };
}

module.exports = { createSandbox };
