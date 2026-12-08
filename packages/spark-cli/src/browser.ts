/* The AI browser of the terminal: Edge, Chrome or Chromium without a window, if there is one on this
   computer. It's driven through a pipe, so that no other program can reach it, and has a profile of
   its own in the temp folder: nobody is signed in, and nothing is kept. */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { Browser, type Cdp } from "@/core/browser/browser";

const PREFIX = "spark-browser-";

function installed(): string | null {
  const own = process.env.SPARK_BROWSER;
  if (own) return fs.existsSync(own) ? own : null;
  const env = process.env;
  const found =
    process.platform === "win32"
      ? [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA].filter((d): d is string => !!d).flatMap((d) => [path.join(d, "Microsoft", "Edge", "Application", "msedge.exe"), path.join(d, "Google", "Chrome", "Application", "chrome.exe"), path.join(d, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")])
      : process.platform === "darwin"
        ? ["Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"].flatMap((n) => ["/Applications", path.join(os.homedir(), "Applications")].map((d) => path.join(d, `${n}.app`, "Contents", "MacOS", n)))
        : (env.PATH ?? "").split(":").flatMap((d) => ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"].map((n) => path.join(d, n)));
  return found.find((f) => fs.existsSync(f)) ?? null;
}

let exe: string | null | undefined;
export const browserProgram = (): string | null => (exe === undefined ? (exe = installed()) : exe);

/** profiles a crash left behind */
function tidy(): void {
  try {
    for (const n of fs.readdirSync(os.tmpdir())) {
      if (!n.startsWith(PREFIX)) continue;
      const dir = path.join(os.tmpdir(), n);
      if (Date.now() - fs.statSync(dir).mtimeMs > 3_600_000 * 6) fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    /* next time */
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Message = { id?: number; method?: string; params?: any; result?: any; error?: { message: string }; sessionId?: string };

class Pipe {
  private id = 0;
  private buf = "";
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  onEvent: (m: Message) => void = () => {};

  constructor(
    private out: Writable,
    input: Readable
  ) {
    input.setEncoding("utf8");
    input.on("data", (s: string) => {
      this.buf += s;
      const parts = this.buf.split("\0");
      this.buf = parts.pop()!;
      for (const p of parts) this.hear(JSON.parse(p) as Message);
    });
    out.on("error", () => this.gone());
    input.on("error", () => this.gone());
    input.on("close", () => this.gone());
  }

  private hear(m: Message): void {
    if (m.id === undefined) return this.onEvent(m);
    const w = this.waiting.get(m.id);
    this.waiting.delete(m.id);
    if (m.error) w?.reject(new Error(m.error.message));
    else w?.resolve(m.result);
  }
  private gone(): void {
    for (const w of this.waiting.values()) w.reject(new Error("The browser was closed."));
    this.waiting.clear();
  }
  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error("The browser doesn't answer."));
      }, 45_000);
      const end =
        <T>(fn: (v: T) => void) =>
        (v: T) => {
          clearTimeout(timer);
          fn(v);
        };
      this.waiting.set(id, { resolve: end(resolve), reject: end(reject) });
      this.out.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`);
    });
  }
}

export class TerminalBrowser {
  private child: ChildProcess | null = null;
  private dir = "";
  private started: Promise<Browser> | null = null;

  /** opens it if need be */
  get(): Promise<Browser> {
    this.started ??= this.start()
      // the very first start after an update of the browser can get stuck
      .catch(() => {
        this.close();
        return this.start();
      })
      .catch((e) => {
        this.close();
        throw e;
      });
    return this.started;
  }

  private async start(): Promise<Browser> {
    const program = browserProgram();
    if (!program) throw new Error("There's no Edge or Chrome on this computer.");
    tidy();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), PREFIX));
    this.dir = dir;
    const child = spawn(
      program,
      ["--headless=new", "--remote-debugging-pipe", `--user-data-dir=${dir}`, "--window-size=1280,800", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--disable-background-networking", "--disable-component-update", "--mute-audio", "--password-store=basic", "about:blank"],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true }
    );
    this.child = child;
    const failed = new Promise<never>((_, reject) => {
      child.on("error", (e) => reject(new Error(`The browser didn't start: ${e.message}`)));
      child.on("exit", () => {
        reject(new Error("The browser closed."));
        this.clean(dir);
        if (this.child !== child) return;
        this.child = null;
        this.started = null;
      });
    });
    failed.catch(() => undefined);
    const pipe = new Pipe(child.stdio[3] as Writable, child.stdio[4] as Readable);
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The browser doesn't start.")), 12_000).unref());
    late.catch(() => undefined);
    return Promise.race([this.attach(pipe), failed, late]);
  }

  private async attach(pipe: Pipe): Promise<Browser> {
    let page: { targetId: string } | undefined;
    for (let i = 0; i < 50 && !page; i++) {
      page = (await pipe.send("Target.getTargets")).targetInfos.find((t: any) => t.type === "page");
      if (!page) await new Promise((r) => setTimeout(r, 100));
    }
    const main = page?.targetId ?? (await pipe.send("Target.createTarget", { url: "about:blank" })).targetId;
    const { sessionId } = await pipe.send("Target.attachToTarget", { targetId: main, flatten: true });
    await pipe.send("Browser.setDownloadBehavior", { behavior: "deny" });
    await pipe.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sessionId);

    // what would open in a new tab opens in the same one
    const taken = new Set<string>();
    const popup = (t: any) => {
      if (t.type !== "page" || t.targetId === main || taken.has(t.targetId) || !/^https?:/i.test(t.url)) return;
      taken.add(t.targetId);
      void pipe.send("Target.closeTarget", { targetId: t.targetId }).catch(() => undefined);
      void pipe.send("Page.navigate", { url: t.url }, sessionId).catch(() => undefined);
    };
    const listeners = new Set<(method: string, params: any) => void>();
    pipe.onEvent = (m) => {
      if (m.method === "Target.targetCreated" || m.method === "Target.targetInfoChanged") popup(m.params.targetInfo);
      else if (m.sessionId === sessionId) listeners.forEach((l) => l(m.method!, m.params));
    };
    await pipe.send("Target.setDiscoverTargets", { discover: true });

    const cdp: Cdp = {
      send: (method, params) => pipe.send(method, params, sessionId),
      on: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
    };
    return Browser.start(cdp);
  }

  private clean(dir: string): void {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch {
      /* tidy() gets it */
    }
  }

  close(): void {
    const c = this.child;
    this.child = null;
    if (!c) return;
    c.kill();
    this.clean(this.dir);
  }
}
