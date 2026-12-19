/* 1-click connectors through Composio (v7.8): the page's half.

   Composio keeps the GitHub, Google, Notion, Linear and Discord credentials. Spark's server
   (api/composio.ts) holds the Composio key and adds nothing but the key: each request names this
   install's secret user id and the connected account, and Composio adds that account's sign-in.
   The desktop app keeps the user id encrypted (safeStorage); the web version keeps it in this
   browser's storage. */

import { apiFetch, desktop } from "../platform";

export type Toolkit = "github" | "gmail" | "googledrive" | "notion" | "linear" | "discord";
export interface ComposioAccount {
  id: string;
  toolkit: Toolkit;
  status: string;
}

export class ComposioError extends Error {
  constructor(message: string, readonly code = "") {
    super(message);
  }
}

const KEY = "spark.composio.user";
let userP: Promise<string> | null = null;

function makeId(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return `spark_${btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

/** this install's Composio user id */
export function composioUser(): Promise<string> {
  userP ??= (async () => {
    const bridge = desktop?.composio;
    if (bridge) {
      const r = await bridge.user();
      if (!r.ok) throw new ComposioError(r.error, r.code);
      return r.data;
    }
    let id = localStorage.getItem(KEY) ?? "";
    if (!/^spark_[A-Za-z0-9_-]{32,64}$/.test(id)) localStorage.setItem(KEY, (id = makeId()));
    return id;
  })();
  userP.catch(() => (userP = null));
  return userP;
}

async function call<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch("/api/composio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new ComposioError(j.message || `Spark's connector service answered ${res.status}.`, j.error || String(res.status));
  return j as T;
}

let readyP: Promise<boolean> | null = null;
/** whether Spark's server has Composio set up */
export function composioReady(): Promise<boolean> {
  readyP ??= apiFetch("/api/composio")
    .then((r) => (r.ok ? r.json() : { ready: false }))
    .then((j: { ready?: boolean }) => !!j.ready)
    .catch(() => false);
  readyP.then((ok) => !ok && setTimeout(() => (readyP = null), 30_000));
  return readyP;
}

export async function composioAccounts(signal?: AbortSignal): Promise<ComposioAccount[]> {
  const r = await call<{ accounts: ComposioAccount[] }>({ action: "status", user: await composioUser() }, signal);
  return r.accounts;
}

/** opens the service's sign-in in the browser; resolves with the connected account once it's active */
export async function composioConnect(toolkit: Toolkit): Promise<string> {
  const bridge = desktop?.composio;
  if (bridge) {
    const r = await bridge.connect(toolkit);
    if (!r.ok) throw new ComposioError(r.error, r.code);
    return r.data.account;
  }
  // the web version: a sign-in window, and the status checked until it's done
  const user = await composioUser();
  const popup = window.open("about:blank", "spark-connect", "width=560,height=720");
  try {
    const callback = location.origin === "https://sparkstudioai.vercel.app" ? `${location.origin}/?composio_done=1` : undefined;
    const link = await call<{ url: string; account: string }>({ action: "link", user, toolkit, callback });
    if (popup) popup.location.href = link.url;
    else window.open(link.url, "_blank", "noopener");
    const until = Date.now() + 10 * 60_000;
    let afterClose = 0;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 2500));
      const a = (await composioAccounts().catch(() => [])).find((x) => x.id === link.account);
      if (a?.status === "ACTIVE") return link.account;
      if (a && /FAILED|EXPIRED|INACTIVE/.test(a.status)) throw new ComposioError(`Sign-in didn't finish (${a.status.toLowerCase()}).`);
      // closed without finishing: a couple more looks, then give up
      if (popup?.closed && ++afterClose > 3) throw new ComposioError("The sign-in window was closed.");
    }
    throw new ComposioError("Sign-in timed out.");
  } finally {
    if (popup && !popup.closed) popup.close();
  }
}

export async function composioDisconnect(account: string): Promise<void> {
  await call({ action: "disconnect", user: await composioUser(), account });
}

/** fetch(), through Composio as the connected account. Answers like the service would. */
export async function composioFetch(account: string, url: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => k !== "authorization" && (headers[k] = v));
  const method = (init.method ?? "GET").toUpperCase();
  const req: Record<string, unknown> = { action: "proxy", user: await composioUser(), account, url, method, headers };
  if (init.body != null) {
    const text = typeof init.body === "string" ? init.body : await new Response(init.body).text();
    const type = headers["content-type"] ?? "";
    if (/json/i.test(type) || (!type && /^\s*[[{]/.test(text))) req.body = JSON.parse(text);
    else {
      const bytes = new TextEncoder().encode(text);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      req.base64 = btoa(bin);
      req.contentType = type || "text/plain";
    }
  }
  const res = await apiFetch("/api/composio", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(req), signal: init.signal });
  const j = (await res.json().catch(() => ({}))) as { status?: number; data?: unknown; base64?: string; contentType?: string; message?: string };
  if (!res.ok) {
    const message = j.message || `Spark's connector service answered ${res.status}.`;
    return new Response(JSON.stringify({ message, error: { message } }), { status: res.status, headers: { "content-type": "application/json" } });
  }
  const status = j.status && j.status >= 200 && j.status <= 599 ? j.status : 502;
  const empty = status === 204 || status === 205 || status === 304;
  const type = j.contentType || "application/json";
  if (j.base64) {
    const bin = atob(j.base64);
    return new Response(empty ? null : Uint8Array.from(bin, (c) => c.charCodeAt(0)), { status, headers: { "content-type": type } });
  }
  const text = j.data == null ? "" : typeof j.data === "string" ? j.data : JSON.stringify(j.data);
  return new Response(empty ? null : text, { status, headers: { "content-type": typeof j.data === "string" ? type : "application/json" } });
}
