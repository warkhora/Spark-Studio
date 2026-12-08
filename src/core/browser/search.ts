/* Web search without a search service: the AI browser opens a search engine like anybody would and
   reads the list. An engine that wants to check for robots is left alone, and the next one is tried. */

import { BrowserError, type Browser } from "./browser";

interface Engine {
  name: string;
  url(q: string): string;
  each: string;
  fields: Record<"title" | "url" | "snippet", string>;
}

const ENGINES: Engine[] = [
  {
    name: "DuckDuckGo",
    url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
    each: ".result:not(.result--ad)",
    fields: { title: ".result__a", url: ".result__a@href", snippet: ".result__snippet" },
  },
  {
    name: "Bing",
    url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
    each: "li.b_algo",
    fields: { title: "h2", url: "h2 a@href", snippet: ".b_caption p, p" },
  },
  {
    name: "Brave",
    url: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
    each: "#results .snippet[data-type=web]",
    fields: { title: ".title", url: "a@href", snippet: ".generic-snippet, .snippet-description" },
  },
];

/** search engines link to themselves first */
export function realUrl(href: string): string {
  try {
    const u = new URL(href);
    const ddg = u.hostname.endsWith("duckduckgo.com") && u.searchParams.get("uddg");
    if (ddg) return ddg;
    const bing = u.hostname.endsWith("bing.com") && u.pathname.startsWith("/ck/") && u.searchParams.get("u");
    if (bing) return atob(bing.slice(2).replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    /* as it is */
  }
  return href;
}

export interface Hit {
  title: string;
  url: string;
  snippet: string;
}

export async function search(b: Browser, query: string): Promise<{ engine: string; hits: Hit[] }> {
  const why: string[] = [];
  for (const e of ENGINES) {
    try {
      await b.goto(e.url(query));
      const { rows } = await b.page<{ rows: Partial<Hit>[] }>({ do: "extract", each: e.each, fields: e.fields });
      const hits = rows
        .map((h) => ({ title: h.title ?? "", url: realUrl(h.url ?? ""), snippet: (h.snippet ?? "").slice(0, 300) }))
        .filter((h, i, all) => h.title && /^https?:/.test(h.url) && !/duckduckgo\.com\/y\.js|bing\.com\/aclick/.test(h.url) && all.findIndex((x) => x.url === h.url) === i)
        .slice(0, 10);
      if (hits.length) return { engine: e.name, hits };
      why.push(`${e.name}: no results`);
    } catch (err) {
      why.push(`${e.name}: ${(err as Error).message}`);
    }
  }
  throw new BrowserError(`No search engine gave results (${why.join("; ")}). They may want to check that a person is searching, which only the user can do, in the Browser panel. Or try other words.`);
}
