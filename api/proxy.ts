/* ============================================================
   Spark Studio — CORS proxy (Vercel Function, Node.js runtime).

   vercel.json rewrites /api/proxy/<route>/<path> → /api/proxy?__path=<route>/<path>
   (a plain `api/` file is matched by its literal name; no catch-all segments).

   /api/proxy/arena/<path>     → https://api.arena.ai/<path>
   /api/proxy/anthropic/<path> → https://api.anthropic.com/<path>
   /api/proxy/custom/<path>    → <x-spark-target base URL>/<path>   (custom presets that opt in)

   • Fixed hosts for arena/anthropic; custom targets must be public
     http(s) hosts (no localhost / private / link-local addresses).
     The joined URL is re-checked so the path can't switch hosts.
   • Only an allowlist of request headers is forwarded (auth + API
     version headers). Cookies, Origin and Vercel headers are dropped.
   • The upstream body is streamed back unbuffered (SSE stays live).
   • Nothing is logged or stored; keys only pass through.
   ============================================================ */

const UPSTREAMS: Record<string, string> = {
  arena: "https://api.arena.ai",
  anthropic: "https://api.anthropic.com",
};

const FORWARD_REQUEST_HEADERS = ["authorization", "x-api-key", "anthropic-version", "anthropic-beta", "content-type", "accept"];

const FORWARD_RESPONSE_HEADERS = [
  "content-type",
  "request-id",
  "x-request-id",
  "retry-after",
  "anthropic-ratelimit-requests-remaining",
  "anthropic-ratelimit-tokens-remaining",
];

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": FORWARD_REQUEST_HEADERS.join(", ") + ", x-spark-target, anthropic-dangerous-direct-browser-access",
  "access-control-max-age": "86400",
};

const json = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { type: "proxy_error", message } }), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

/** a custom target must be a public http(s) base URL */
export function publicBase(raw: string | null): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.search || u.hash) return null;
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h.includes(".") || h === "localhost" || /\.(localhost|local|internal)$/.test(h)) return null;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return null;
  }
  if (h.includes(":")) return null; // no IPv6 literals
  return u.toString().replace(/\/+$/, "");
}

export function resolveTarget(requestUrl: string, customBase: string | null = null): URL | null {
  const url = new URL(requestUrl);
  const params = new URLSearchParams(url.search);
  let route = params.get("__path");
  params.delete("__path");
  if (route == null) {
    const m = url.pathname.match(/^\/api\/proxy\/(.+)$/);
    if (!m) return null;
    route = m[1];
  }
  const m = route.replace(/^\/+/, "").match(/^([a-z]+)(\/.*)?$/);
  if (!m) return null;
  const base = m[1] === "custom" ? publicBase(customBase) : UPSTREAMS[m[1]];
  if (!base) return null;
  const rest = m[2] ?? "/";
  // refuse traversal / protocol-relative tricks outright
  if (rest.includes("..") || rest.startsWith("//") || rest.includes("\\") || rest.includes("@")) return null;
  const qs = params.toString();
  const target = new URL(base + rest + (qs ? `?${qs}` : ""));
  return target.origin === new URL(base).origin ? target : null;
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET" && request.method !== "POST") return json(405, "Method not allowed");

  const target = resolveTarget(request.url, request.headers.get("x-spark-target"));
  if (!target) {
    return json(
      404,
      "Unknown or disallowed proxy route. Use /api/proxy/arena/…, /api/proxy/anthropic/…, or /api/proxy/custom/… with a public x-spark-target base URL."
    );
  }

  const headers = new Headers();
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = request.headers.get(h);
    if (v) headers.set(h, v);
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === "POST" ? await request.arrayBuffer() : undefined,
      // client hits Stop → abort the upstream generation too
      signal: request.signal,
      redirect: "manual",
    });
  } catch (e) {
    if ((e as Error)?.name === "AbortError") return new Response(null, { status: 499, headers: CORS });
    return json(502, `Upstream unreachable: ${(e as Error)?.message ?? "network error"}`);
  }

  const out = new Headers(CORS);
  for (const h of FORWARD_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  // fetch() already decoded the body, so never forward content-encoding/length
  out.set("cache-control", "no-cache, no-transform");
  if ((out.get("content-type") ?? "").includes("text/event-stream")) out.set("x-accel-buffering", "no");

  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export default { fetch: handle };
