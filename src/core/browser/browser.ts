/* ============================================================
   The AI browser: one page, driven over the Chrome DevTools Protocol.

   What's behind it differs (a hidden window of the desktop app, or headless Edge or Chrome for
   the spark command), so all of it goes through Cdp. Either way it's a profile of its own:
   nobody is signed in anywhere, and nothing is kept when it closes.
   ============================================================ */

import { inPage, type PageRequest } from "./page";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Cdp {
  send<T = Record<string, any>>(method: string, params?: Record<string, unknown>): Promise<T>;
  on(cb: (method: string, params: any) => void): () => void;
  /** take a picture another way than the protocol's (a hidden window may not paint for it) */
  picture?(): Promise<string>;
}

export interface LogLine {
  level: string;
  text: string;
}

interface Request {
  method: string;
  url: string;
  type: string;
  status: string;
}

export interface Where {
  url: string;
  title: string;
  loading: boolean;
}

export class BrowserError extends Error {}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const KEEP = 200;

/** what may be opened: web pages, also on this computer */
export function webAddress(raw: string): string {
  let t = raw.trim().replace(/^<|>$/g, "");
  if (!/^[a-z][a-z\d+.-]*:/i.test(t) || /^[\w.-]+:\d+(\/|$)/.test(t)) t = `${/^(localhost|127\.|\[::1\])/i.test(t) ? "http" : "https"}://${t.replace(/^\/\//, "")}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    throw new BrowserError(`“${raw}” isn't a web address.`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new BrowserError("The browser only opens http and https addresses.");
  if (u.username || u.password) throw new BrowserError("Addresses with a password in them aren't opened.");
  return u.href;
}

export const isLoopback = (url: string) => /^https?:\/\/(localhost|[\w-]+\.localhost|127(\.\d+){3}|\[::1\])(:|\/|$)/i.test(url);
/** the home or office network: routers, printers, other people's machines */
export const isPrivate = (url: string) =>
  /^https?:\/\/(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[(f[cd]|fe80)|[^/.:]+(:\d+)?(\/|$)|[\w.-]+\.(local|lan|home|internal|intranet)(:|\/|$))/i.test(url) && !isLoopback(url);

const NET_ERROR: Record<string, string> = {
  ERR_NAME_NOT_RESOLVED: "there's no website with that name",
  ERR_CONNECTION_REFUSED: "nothing answers there",
  ERR_CONNECTION_TIMED_OUT: "it doesn't answer",
  ERR_INTERNET_DISCONNECTED: "there's no internet connection",
  ERR_ABORTED: "it's a download, or the page cancelled it. The browser doesn't download files",
  ERR_BLOCKED_BY_CLIENT: "that kind of address isn't allowed",
};
const explain = (e: string) => {
  const code = e.replace(/^net::/, "");
  return NET_ERROR[code] ?? (/CERT|SSL/.test(code) ? `its security certificate isn't valid (${code})` : code);
};

/** [key, code, virtual key code, what it types] */
const KEYS: Record<string, [string, string, number, string?]> = {
  enter: ["Enter", "Enter", 13, "\r"],
  tab: ["Tab", "Tab", 9],
  escape: ["Escape", "Escape", 27],
  backspace: ["Backspace", "Backspace", 8],
  delete: ["Delete", "Delete", 46],
  space: [" ", "Space", 32, " "],
  arrowup: ["ArrowUp", "ArrowUp", 38],
  arrowdown: ["ArrowDown", "ArrowDown", 40],
  arrowleft: ["ArrowLeft", "ArrowLeft", 37],
  arrowright: ["ArrowRight", "ArrowRight", 39],
  pageup: ["PageUp", "PageUp", 33],
  pagedown: ["PageDown", "PageDown", 34],
  home: ["Home", "Home", 36],
  end: ["End", "End", 35],
};
const ALIAS: Record<string, string> = { return: "enter", esc: "escape", up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright", del: "delete", " ": "space" };
const MODIFIER: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 };

export class Browser {
  readonly console: LogLine[] = [];
  readonly requests = new Map<string, Request>();
  where: Where = { url: "", title: "", loading: false };
  /** HTTP status of the page */
  status = 0;
  onChange: (() => void) | null = null;

  private context: number | null = null;
  private frame = "";
  private busy = new Set<string>();
  private lastTraffic = 0;
  private notes: string[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private readonly cdp: Cdp;

  private constructor(cdp: Cdp) {
    this.cdp = cdp;
  }

  static async start(cdp: Cdp): Promise<Browser> {
    const b = new Browser(cdp);
    cdp.on((m, p) => b.event(m, p));
    for (const d of ["Page", "Runtime", "Network", "Log"]) await cdp.send(`${d}.enable`);
    const { frame } = (await cdp.send<any>("Page.getFrameTree")).frameTree;
    b.frame = frame.id;
    b.where.url = frame.url === "about:blank" ? "" : frame.url;
    return b;
  }

  /** one thing at a time: two agents must not pull the page in two directions */
  use<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /* ---------------- what happens in the page ---------------- */

  private event(method: string, p: any) {
    switch (method) {
      case "Page.frameStartedLoading":
        if (p.frameId === this.frame) this.change({ loading: true });
        break;
      case "Page.frameStoppedLoading":
        if (p.frameId === this.frame) {
          this.change({ loading: false });
          void this.refresh();
        }
        break;
      case "Page.frameNavigated":
        if (!p.frame.parentId) {
          this.frame = p.frame.id;
          this.context = null;
          this.console.length = 0;
          this.busy.clear();
          this.change({ url: p.frame.url === "about:blank" ? "" : p.frame.url, title: "" });
        }
        break;
      case "Page.navigatedWithinDocument":
        if (p.frameId === this.frame) this.change({ url: p.url });
        break;
      case "Page.javascriptDialogOpening":
        this.notes.push(`The page showed a message: “${String(p.message).slice(0, 300)}”${p.type === "confirm" || p.type === "prompt" ? " (answered: Cancel)" : ""}`);
        void this.cdp.send("Page.handleJavaScriptDialog", { accept: p.type === "alert" || p.type === "beforeunload" }).catch(() => undefined);
        break;
      case "Runtime.consoleAPICalled":
        this.log(p.type === "warning" ? "warn" : p.type, (p.args ?? []).map((a: any) => (a.value !== undefined ? (typeof a.value === "string" ? a.value : JSON.stringify(a.value)) : (a.description ?? a.type))).join(" "));
        break;
      case "Runtime.exceptionThrown":
        this.log("error", `${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}${p.exceptionDetails.url ? ` (${p.exceptionDetails.url}:${p.exceptionDetails.lineNumber + 1})` : ""}`);
        break;
      case "Log.entryAdded":
        this.log(p.entry.level === "warning" ? "warn" : p.entry.level, `${p.entry.text}${p.entry.url ? ` (${p.entry.url})` : ""}`);
        break;
      case "Network.requestWillBeSent":
        if (p.type === "Document" && p.frameId === this.frame && p.requestId === p.loaderId) this.requests.clear();
        if (/^data:/.test(p.request.url)) break;
        this.requests.set(p.requestId, { method: p.request.method, url: p.request.url, type: p.type ?? "", status: "…" });
        if (this.requests.size > KEEP) this.requests.delete(this.requests.keys().next().value!);
        if (!/^(EventSource|WebSocket|Media|Ping)$/.test(p.type)) {
          this.busy.add(p.requestId);
          this.lastTraffic = Date.now();
        }
        break;
      case "Network.responseReceived": {
        const r = this.requests.get(p.requestId);
        if (r) r.status = String(p.response.status);
        if (p.type === "Document" && p.frameId === this.frame) this.status = p.response.status;
        break;
      }
      case "Network.loadingFinished":
      case "Network.loadingFailed": {
        const r = this.requests.get(p.requestId);
        if (r && method === "Network.loadingFailed") r.status = p.blockedReason ? `blocked (${p.blockedReason})` : explain(p.errorText ?? "failed");
        if (this.busy.delete(p.requestId)) this.lastTraffic = Date.now();
        break;
      }
    }
  }

  private log(level: string, text: string) {
    this.console.push({ level, text: text.slice(0, 1000) });
    if (this.console.length > KEEP) this.console.shift();
  }

  private change(w: Partial<Where>) {
    this.where = { ...this.where, ...w };
    this.onChange?.();
  }

  /** things the page did that aren't on it */
  takeNotes(): string[] {
    return this.notes.splice(0);
  }

  private async refresh() {
    const s = await this.page<{ url: string; title: string }>({ do: "state" }).catch(() => null);
    if (s) this.change({ title: s.title, url: s.url === "about:blank" ? "" : s.url });
  }

  async page<T = any>(req: PageRequest): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        this.context ??= (await this.cdp.send<any>("Page.createIsolatedWorld", { frameId: this.frame, worldName: "spark" })).executionContextId;
        const r = await this.cdp.send<any>("Runtime.callFunctionOn", { functionDeclaration: String(inPage), executionContextId: this.context, arguments: [{ value: req }], returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new BrowserError(r.exceptionDetails.exception?.description?.split("\n")[0] ?? r.exceptionDetails.text);
        return r.result.value as T;
      } catch (e) {
        // the page moved on in the meantime
        if (e instanceof BrowserError || i >= 3) throw e;
        this.context = null;
        await wait(150 * (i + 1));
      }
    }
  }

  /** until the page has loaded and gone quiet, or it's had long enough */
  async settle(max = 6000): Promise<void> {
    const end = Date.now() + max;
    await wait(150);
    while (Date.now() < end) {
      const quiet = Date.now() - this.lastTraffic;
      if (!this.where.loading && (this.busy.size ? quiet > 1500 : quiet > 350)) break;
      await wait(80);
    }
    await this.refresh();
  }

  /* ---------------- going places ---------------- */

  async goto(url: string): Promise<void> {
    const to = webAddress(url);
    this.status = 0;
    this.change({ loading: true, url: to, title: "" });
    const r = await this.cdp.send<any>("Page.navigate", { url: to }).catch((e) => ({ errorText: (e as Error).message }));
    if (r.errorText) {
      this.change({ loading: false });
      throw new BrowserError(`${to} can't be opened: ${explain(r.errorText)}.`);
    }
    await this.settle(15_000);
  }

  async history(step: -1 | 1): Promise<void> {
    const h = await this.cdp.send<any>("Page.getNavigationHistory");
    const e = h.entries[h.currentIndex + step];
    if (!e || e.url === "about:blank") throw new BrowserError(step < 0 ? "There's no page to go back to." : "There's no page to go forward to.");
    await this.cdp.send("Page.navigateToHistoryEntry", { entryId: e.id });
    await this.settle(10_000);
  }

  async reload(): Promise<void> {
    await this.cdp.send("Page.reload");
    await this.settle(12_000);
  }

  /* ---------------- hands ---------------- */

  mouse(type: "mousePressed" | "mouseReleased" | "mouseMoved" | "mouseWheel", x: number, y: number, more: Record<string, unknown> = {}) {
    const press = type === "mousePressed" || type === "mouseReleased";
    return this.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: press ? "left" : "none", clickCount: press ? 1 : 0, ...more });
  }

  private async target(at: string): Promise<any> {
    const t = await this.page({ do: "target", at });
    if (t.error) throw new BrowserError(t.error);
    if (!t.width || !t.height) throw new BrowserError(`“${t.name || at}” isn't visible.`);
    if (t.disabled) throw new BrowserError(`“${t.name || at}” is disabled.`);
    return t;
  }

  async hover(at: string): Promise<string> {
    const t = await this.target(at);
    await this.mouse("mouseMoved", t.x, t.y);
    return t.name || at;
  }

  async click(at: string): Promise<string> {
    const t = await this.target(at);
    if (t.covered) throw new BrowserError(`“${t.name || at}” is behind something else (${t.covered}). Close that first.`);
    if (t.kind === "file") throw new BrowserError("Files can't be uploaded from here.");
    await this.mouse("mouseMoved", t.x, t.y);
    await this.mouse("mousePressed", t.x, t.y, { buttons: 1 });
    await this.mouse("mouseReleased", t.x, t.y);
    return t.name || at;
  }

  async type(at: string, text: string, enter: boolean): Promise<string> {
    const t = await this.target(at);
    if (t.secret) throw new BrowserError(`“${t.name || at}” is for a password, a code or a card. Only the user fills those in, in the Browser panel: ask them.`);
    if (!t.editable) throw new BrowserError(`“${t.name || at}” isn't a text field.`);
    await this.click(at);
    await this.press("ctrl+a");
    if (text) await this.insert(text);
    else await this.press("delete");
    if (enter) await this.press("enter");
    return t.name || at;
  }

  async choose(at: string, value: string): Promise<string> {
    const r = await this.page({ do: "select", at, value });
    if (r.error) throw new BrowserError(r.error);
    return `“${r.chosen}” in ${r.name || at}`;
  }

  /** "enter", "ctrl+a", "x" */
  async press(combo: string): Promise<void> {
    const parts = combo === "+" ? ["+"] : combo.split("+").map((p) => p.trim() || " ");
    const last = parts.pop() ?? "";
    let modifiers = parts.reduce((n, m) => n | (MODIFIER[m.toLowerCase()] ?? 0), 0);
    const k = KEYS[ALIAS[last.toLowerCase()] ?? last.toLowerCase()];
    if (!k && [...last].length !== 1) throw new BrowserError(`There's no key called “${last}”.`);
    if (!k && /[A-Z]/.test(last)) modifiers |= 8;
    const upper = last.toUpperCase();
    const [key, code, vk, text] = k ?? [last, /[a-z]/i.test(last) ? `Key${upper}` : /\d/.test(last) ? `Digit${last}` : "", /[a-z\d]/i.test(last) ? upper.charCodeAt(0) : 0, last];
    const printed = modifiers & 7 ? undefined : text;
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    const selectAll = combo.toLowerCase() === "ctrl+a" ? { commands: ["selectAll"] } : {};
    await this.cdp.send("Input.dispatchKeyEvent", { ...base, ...(printed ? { type: "keyDown", text: printed, unmodifiedText: printed } : { type: "rawKeyDown" }), ...selectAll });
    await this.cdp.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
  }

  insert(text: string) {
    return this.cdp.send("Input.insertText", { text });
  }

  async scroll(pages: number): Promise<void> {
    const m = await this.cdp.send<any>("Page.getLayoutMetrics");
    const v = m.cssVisualViewport;
    await this.mouse("mouseWheel", v.clientWidth / 2, v.clientHeight / 2, { deltaX: 0, deltaY: pages * v.clientHeight });
  }

  /** a data URL */
  async picture(at?: string): Promise<string> {
    if (!at && this.cdp.picture) return this.cdp.picture();
    let clip: Record<string, number> | undefined;
    if (at) {
      const t = await this.target(at);
      const v = (await this.cdp.send<any>("Page.getLayoutMetrics")).cssVisualViewport;
      clip = { x: Math.max(0, t.x - t.width / 2 + v.pageX), y: Math.max(0, t.y - t.height / 2 + v.pageY), width: Math.min(t.width, 2000), height: Math.min(t.height, 4000), scale: 1 };
    }
    const r = await this.cdp.send<any>("Page.captureScreenshot", { format: "jpeg", quality: 78, ...(clip && { clip }) });
    return `data:image/jpeg;base64,${r.data}`;
  }
}
