/* ============================================================
   Spark Studio — Remote MCP proxy (Vercel Function, Node.js runtime).

   POST /api/mcp-proxy
     { action: "list", url, headers? }                       → { tools[], sessionId, serverInfo, transport }
     { action: "call", url, headers?, sessionId?, tool, arguments? } → { result, sessionId, transport }

   Speaks MCP JSON-RPC to a remote server so the browser never hits CORS:
   • Streamable HTTP (2025-03-26+): POST JSON-RPC, reply as JSON or SSE,
     Mcp-Session-Id kept across calls (re-initialized when it expires).
   • Legacy HTTP+SSE (2024-11-05): GET the SSE stream, read the `endpoint`
     event, POST requests there and read replies from the stream.

   Guards: public http(s) hosts only (no localhost / private / link-local
   literals), no redirects, safe header forwarding, timeouts, size caps,
   and a same-origin check for browser callers.
   ============================================================ */

const PROTOCOL = "2025-06-18";
const CLIENT = { name: "spark-studio", version: "3.0" };
const MAX_BODY = 4_000_000;
const LIST_MS = 20_000;
const CALL_MS = 90_000;

const CORS: Record<string, string> = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

/* ---------------- URL & header safety ---------------- */

function isPublicUrl(raw: string): URL | null {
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

const BLOCKED_HEADERS = /^(host|content-length|connection|keep-alive|transfer-encoding|upgrade|te|trailer|proxy-.*|accept|content-type|mcp-session-id|mcp-protocol-version|x-forwarded-.*|forwarded)$/i;

function userHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    if (typeof v !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(k) || BLOCKED_HEADERS.test(k) || /[\r\n]/.test(v) || v.length > 4096) continue;
    out[k] = v;
  }
  return out;
}

/* ---------------- SSE reading ---------------- */

type Rpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: unknown; result?: any; error?: { code: number; message: string; data?: unknown } };

/** incremental text/event-stream parser over a fetch body */
class SseReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private dec = new TextDecoder();
  private buf = "";
  private size = 0;
  constructor(body: ReadableStream<Uint8Array>) {
    this.reader = body.getReader();
  }
  /** next complete event, or null at end of stream */
  async next(): Promise<{ event: string; data: string } | null> {
    for (;;) {
      const sep = this.buf.search(/\r?\n\r?\n/);
      if (sep >= 0) {
        const raw = this.buf.slice(0, sep);
        this.buf = this.buf.slice(sep).replace(/^\r?\n\r?\n/, "");
        let event = "message";
        const data: string[] = [];
        for (const line of raw.split(/\r?\n/)) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
        }
        if (data.length || event !== "message") return { event, data: data.join("\n") };
        continue;
      }
      const { done, value } = await this.reader.read();
      if (done) return null;
      this.size += value.byteLength;
      if (this.size > MAX_BODY) throw new Error("MCP response too large.");
      this.buf += this.dec.decode(value, { stream: true });
    }
  }
  cancel() {
    void this.reader.cancel().catch(() => {});
  }
}

async function readJson(res: Response): Promise<unknown> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) throw new Error("MCP response too large.");
  const text = await res.text();
  if (text.length > MAX_BODY) throw new Error("MCP response too large.");
  return text ? JSON.parse(text) : null;
}

/** find the JSON-RPC reply for `id` in a JSON body or an SSE stream */
async function replyFor(res: Response, id: number): Promise<Rpc> {
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("text/event-stream") && res.body) {
    const sse = new SseReader(res.body);
    try {
      for (;;) {
        const ev = await sse.next();
        if (!ev) throw new Error("The MCP server closed the stream without replying.");
        if (ev.event !== "message" || !ev.data) continue;
        const msgs = ([] as Rpc[]).concat(JSON.parse(ev.data));
        const hit = msgs.find((m) => m && m.id === id && ("result" in m || "error" in m));
        if (hit) return hit;
      }
    } finally {
      sse.cancel();
    }
  }
  const body = await readJson(res);
  const msgs = ([] as Rpc[]).concat(body as Rpc);
  const hit = msgs.find((m) => m && m.id === id);
  if (!hit) throw new Error("The MCP server returned no reply for the request.");
  return hit;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/* ---------------- Streamable HTTP transport ---------------- */

class StreamableHttp {
  sessionId: string | null;
  private seq = 1;
  private negotiated = PROTOCOL;
  private url: URL;
  private headers: Record<string, string>;
  private signal: AbortSignal;
  constructor(url: URL, headers: Record<string, string>, sessionId: string | null, signal: AbortSignal) {
    this.url = url;
    this.headers = headers;
    this.sessionId = sessionId;
    this.signal = signal;
  }
  private async post(msg: Rpc): Promise<Response> {
    const res = await fetch(this.url, {
      method: "POST",
      redirect: "manual",
      signal: this.signal,
      headers: {
        ...this.headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": this.negotiated,
        ...(this.sessionId ? { "mcp-session-id": this.sessionId } : {}),
      },
      body: JSON.stringify(msg),
    });
    if (res.status >= 300 && res.status < 400) throw new HttpError(res.status, "The MCP server redirected — use its final URL.");
    if (!res.ok && res.status !== 202) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      throw new HttpError(res.status, `MCP server returned ${res.status}${detail ? `: ${detail}` : ""}`);
    }
    return res;
  }
  async request(method: string, params?: unknown): Promise<any> {
    const id = this.seq++;
    const res = await this.post({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const reply = await replyFor(res, id);
    if (reply.error) throw new Error(`MCP error ${reply.error.code}: ${reply.error.message}`);
    return reply.result;
  }
  async notify(method: string) {
    const res = await this.post({ jsonrpc: "2.0", method });
    await res.body?.cancel().catch(() => {});
  }
  async initialize() {
    this.sessionId = null;
    const r = await this.request("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT });
    if (typeof r?.protocolVersion === "string") this.negotiated = r.protocolVersion;
    await this.notify("notifications/initialized");
    return r;
  }
}

/* ---------------- legacy HTTP+SSE transport ---------------- */

class LegacySse {
  private seq = 1;
  private sse: SseReader | null = null;
  private endpoint: URL | null = null;
  private url: URL;
  private headers: Record<string, string>;
  private signal: AbortSignal;
  constructor(url: URL, headers: Record<string, string>, signal: AbortSignal) {
    this.url = url;
    this.headers = headers;
    this.signal = signal;
  }
  async open() {
    const res = await fetch(this.url, { headers: { ...this.headers, accept: "text/event-stream" }, redirect: "manual", signal: this.signal });
    if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) throw new HttpError(res.status, `SSE endpoint returned ${res.status}`);
    this.sse = new SseReader(res.body);
    for (;;) {
      const ev = await this.sse.next();
      if (!ev) throw new Error("SSE stream closed before announcing its endpoint.");
      if (ev.event === "endpoint") {
        const ep = isPublicUrl(new URL(ev.data.trim(), this.url).toString());
        if (!ep || ep.host !== this.url.host) throw new Error("The SSE server announced an endpoint on another host.");
        this.endpoint = ep;
        return;
      }
    }
  }
  private async post(msg: Rpc) {
    const res = await fetch(this.endpoint!, { method: "POST", redirect: "manual", signal: this.signal, headers: { ...this.headers, "content-type": "application/json" }, body: JSON.stringify(msg) });
    await res.body?.cancel().catch(() => {});
    if (!res.ok && res.status !== 202) throw new HttpError(res.status, `MCP server returned ${res.status}`);
  }
  async request(method: string, params?: unknown): Promise<any> {
    const id = this.seq++;
    await this.post({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) });
    for (;;) {
      const ev = await this.sse!.next();
      if (!ev) throw new Error("SSE stream closed before the reply arrived.");
      if (ev.event !== "message" || !ev.data) continue;
      const m = JSON.parse(ev.data) as Rpc;
      if (m.id === id) {
        if (m.error) throw new Error(`MCP error ${m.error.code}: ${m.error.message}`);
        return m.result;
      }
    }
  }
  async initialize() {
    const r = await this.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: CLIENT });
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return r;
  }
  close() {
    this.sse?.cancel();
  }
}

/* ---------------- handler ---------------- */

type Client = { request(method: string, params?: unknown): Promise<any>; initialize(): Promise<any>; close?(): void; sessionId?: string | null };

async function connect(url: URL, headers: Record<string, string>, sessionId: string | null, signal: AbortSignal, fresh: boolean): Promise<{ client: Client; transport: "http" | "sse"; info?: any }> {
  const legacyFirst = /\/sse\/?$/.test(url.pathname);
  if (!legacyFirst) {
    const http = new StreamableHttp(url, headers, sessionId, signal);
    if (!fresh && sessionId) return { client: http, transport: "http" };
    try {
      const info = await http.initialize();
      return { client: http, transport: "http", info };
    } catch (e) {
      // 404/405 on POST: probably an old HTTP+SSE server
      if (!(e instanceof HttpError) || ![400, 404, 405].includes(e.status)) throw e;
    }
  }
  const sse = new LegacySse(url, headers, signal);
  await sse.open();
  const info = await sse.initialize();
  return { client: sse, transport: "sse", info };
}

async function handle(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return json(405, { error: "Use POST /api/mcp-proxy" });
  if (crossSiteBrowserRequest(request)) return json(403, { error: "Cross-site requests are not allowed." });

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 1_000_000) return json(413, { error: "Request too large." });
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "Body must be JSON." });
  }
  const url = isPublicUrl(String(body.url ?? ""));
  if (!url) return json(400, { error: "Provide a public http(s) MCP server URL (localhost and private networks are not reachable from the cloud — use the Local Bridge for those)." });
  const headers = userHeaders(body.headers);
  const action = body.action;
  const signal = AbortSignal.timeout(action === "call" ? CALL_MS : LIST_MS);

  let client: Client | null = null;
  try {
    if (action === "list") {
      const c = await connect(url, headers, null, signal, true);
      client = c.client;
      const tools: unknown[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const r = await client.request("tools/list", cursor ? { cursor } : {});
        tools.push(...(Array.isArray(r?.tools) ? r.tools : []));
        cursor = typeof r?.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
        if (!cursor) break;
      }
      return json(200, {
        tools,
        transport: c.transport,
        sessionId: c.transport === "http" ? (client.sessionId ?? null) : null,
        serverInfo: c.info?.serverInfo ?? null,
        instructions: typeof c.info?.instructions === "string" ? c.info.instructions.slice(0, 4000) : undefined,
      });
    }
    if (action === "call") {
      const name = String(body.tool ?? "");
      if (!name) return json(400, { error: "Missing tool name." });
      const args = body.arguments && typeof body.arguments === "object" ? body.arguments : {};
      const sessionId = typeof body.sessionId === "string" && body.sessionId ? body.sessionId : null;
      let c = await connect(url, headers, sessionId, signal, !sessionId);
      client = c.client;
      let result;
      try {
        result = await client.request("tools/call", { name, arguments: args });
      } catch (e) {
        // an expired session → start a new one and retry once
        if (!(sessionId && e instanceof HttpError && [400, 404].includes(e.status))) throw e;
        c = await connect(url, headers, null, signal, true);
        client = c.client;
        result = await client.request("tools/call", { name, arguments: args });
      }
      return json(200, { result, transport: c.transport, sessionId: c.transport === "http" ? (client.sessionId ?? null) : null });
    }
    return json(400, { error: 'action must be "list" or "call".' });
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? "The MCP server timed out." : (e as Error).message;
    return json(502, { error: msg });
  } finally {
    client?.close?.();
  }
}

export default { fetch: handle };
