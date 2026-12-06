/* ============================================================
   Spark Studio — web search (Vercel Function, Node.js runtime).

   GET /api/search?q=<query>&n=<1-10>&freshness=<noLimit|oneDay|oneWeek|oneMonth|oneYear>

   Primary engine: LangSearch Web Search API (server-side; the key never
   reaches the browser bundle). Prefer setting LANGSEARCH_API_KEY in the
   Vercel project's environment variables; without it, the key is read from
   the git-ignored server-secrets/langsearch.key (bundled by vercel.json).

   If LangSearch fails, falls back to free official APIs (DuckDuckGo
   Instant Answers, Wikipedia) so a search never hard-fails.

   Abuse guard: browser requests from other sites are refused (same-origin
   check), so third-party pages can't spend this key's quota. Direct
   server-to-server calls can't be fully prevented here — add a Vercel
   Firewall rate-limit rule on /api/search for that.
   ============================================================ */

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** server-secrets/ is git-ignored and never part of the website bundle or the desktop app */
function fileKey(): string {
  try {
    return readFileSync(join(process.cwd(), "server-secrets", "langsearch.key"), "utf8").trim();
  } catch {
    return "";
  }
}
const LANGSEARCH_KEY = process.env.LANGSEARCH_API_KEY || fileKey();

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  summary?: string;
  siteName?: string;
  datePublished?: string;
  domain: string;
  favicon: string;
}

// honest client identification — no browser impersonation
const UA = "SparkStudio/2.2 (+https://sparkstudioai.vercel.app; web search tool)";
const FRESHNESS = new Set(["noLimit", "oneDay", "oneWeek", "oneMonth", "oneYear"]);

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", ...extra } });

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'", "#x2F": "/" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (ENTITIES[k] != null) return ENTITIES[k];
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16) || 32);
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10) || 32);
    return m;
  });
}
const clean = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

function toResult(title: string, url: string, snippet: string, extra: Partial<SearchResult> = {}): SearchResult | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  // strip common tracking params so the agent cites clean URLs
  for (const p of [...u.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/.test(p)) u.searchParams.delete(p);
  const domain = u.hostname.replace(/^www\./, "");
  return {
    title: title || domain,
    url: u.toString(),
    snippet: snippet.replace(/\s+/g, " ").trim().slice(0, 500),
    domain,
    favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`,
    ...extra,
  };
}

const timeout = (ms: number) => AbortSignal.timeout(ms);

/* ---------------- LangSearch ---------------- */

async function langsearch(q: string, n: number, freshness: string): Promise<SearchResult[]> {
  const res = await fetch("https://api.langsearch.com/v1/web-search", {
    method: "POST",
    headers: { authorization: `Bearer ${LANGSEARCH_KEY}`, "content-type": "application/json", "user-agent": UA },
    body: JSON.stringify({ query: q, freshness, summary: true, count: n }),
    signal: timeout(12000),
  });
  if (!res.ok) throw new Error(`langsearch HTTP ${res.status}`);
  type Page = { name?: string; url?: string; snippet?: string; summary?: string; siteName?: string; datePublished?: string };
  const d = (await res.json()) as { code?: number; msg?: string; data?: { webPages?: { value?: Page[] } } };
  if (d.code != null && d.code !== 200) throw new Error(`langsearch code ${d.code}${d.msg ? `: ${d.msg}` : ""}`);
  return (d.data?.webPages?.value ?? [])
    .map((p) =>
      p.url
        ? toResult(p.name ?? "", p.url, p.snippet ?? p.summary ?? "", {
            summary: p.summary && p.summary !== p.snippet ? p.summary.slice(0, 1500) : undefined,
            siteName: p.siteName || undefined,
            datePublished: p.datePublished || undefined,
          })
        : null
    )
    .filter((r): r is SearchResult => !!r);
}

/* ---------------- free fallbacks (official public APIs) ---------------- */

async function duckduckgoInstant(q: string, n: number): Promise<SearchResult[]> {
  const res = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`, {
    headers: { "user-agent": UA, accept: "application/json" },
    signal: timeout(5000),
  });
  if (!res.ok) throw new Error(`ddg instant ${res.status}`);
  type Topic = { FirstURL?: string; Text?: string; Topics?: Topic[] };
  const d = (await res.json()) as { AbstractURL?: string; AbstractText?: string; Heading?: string; Results?: Topic[]; RelatedTopics?: Topic[] };
  const out: SearchResult[] = [];
  if (d.AbstractURL && d.AbstractText) {
    const r = toResult(d.Heading ?? "", d.AbstractURL, d.AbstractText);
    if (r) out.push(r);
  }
  const flat = (list: Topic[] = []): Topic[] => list.flatMap((t) => (t.Topics ? flat(t.Topics) : [t]));
  for (const t of [...flat(d.Results), ...flat(d.RelatedTopics)]) {
    if (!t.FirstURL || !t.Text) continue;
    let title = "";
    try {
      title = decodeURIComponent(new URL(t.FirstURL).pathname.split("/").pop() ?? "").replace(/_/g, " ");
    } catch {
      /* fall through */
    }
    const snippet = title && t.Text.startsWith(title) ? t.Text.slice(title.length).trim() : t.Text;
    const r = toResult(title || t.Text.slice(0, 60), t.FirstURL, snippet);
    if (r) out.push(r);
    if (out.length >= n) break;
  }
  return out;
}

async function wikipedia(q: string, n: number): Promise<SearchResult[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=${n}&srsearch=${encodeURIComponent(q)}`;
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: timeout(5000) });
  if (!res.ok) throw new Error(`wikipedia ${res.status}`);
  const data = (await res.json()) as { query?: { search?: { title: string; snippet: string }[] } };
  return (data.query?.search ?? [])
    .map((s) => toResult(s.title, `https://en.wikipedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, "_"))}`, clean(s.snippet)))
    .filter((r): r is SearchResult => !!r);
}

export async function search(q: string, n: number, freshness = "noLimit") {
  const errors: string[] = [];
  try {
    const results = await langsearch(q, n, freshness);
    if (results.length) return { engine: "LangSearch", results: dedupe(results).slice(0, n), errors };
    errors.push("LangSearch: no results");
  } catch (e) {
    errors.push(`LangSearch: ${(e as Error).message}`);
  }
  const settled = await Promise.allSettled([duckduckgoInstant(q, n), wikipedia(q, Math.min(n, 4))]);
  const names = ["DuckDuckGo Instant Answers", "Wikipedia"];
  const merged: SearchResult[] = [];
  const used: string[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value.length) {
      merged.push(...r.value);
      used.push(names[i]);
    } else if (r.status === "rejected") errors.push(`${names[i]}: ${(r.reason as Error)?.message ?? r.reason}`);
  });
  if (merged.length) return { engine: `Fallback (${used.join(" · ")})`, results: dedupe(merged).slice(0, n), errors };
  return { engine: "none", results: [] as SearchResult[], errors };
}

function dedupe(list: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  return list.filter((r) => {
    const k = r.url.replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** refuse browser requests that come from another site (protects the search quota) */
export function crossSiteBrowserRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host !== new URL(request.url).host && request.headers.get("host") !== new URL(origin).host;
    } catch {
      return true;
    }
  }
  return false;
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "GET") return json(405, { error: "Use GET /api/search?q=…" });
  if (crossSiteBrowserRequest(request)) return json(403, { error: "Cross-site requests are not allowed." });
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 400);
  if (!q) return json(400, { error: "Missing ?q=" });
  const n = Math.min(10, Math.max(1, Number(url.searchParams.get("n")) || 8));
  const f = url.searchParams.get("freshness") ?? "noLimit";
  const r = await search(q, n, FRESHNESS.has(f) ? f : "noLimit");
  if (!r.results.length) return json(502, { query: q, engine: r.engine, results: [], error: "All search engines failed", details: r.errors });
  return json(200, { query: q, engine: r.engine, results: r.results, ...(r.errors.length ? { warnings: r.errors } : {}) }, { "cache-control": "public, s-maxage=300, stale-while-revalidate=1800" });
}

export default { fetch: handle };
