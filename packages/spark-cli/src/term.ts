/* Everything that touches the terminal: colors, streaming Markdown, the status line, questions. */

import fs from "node:fs";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { mention, mentionAt } from "@/core/workspace/mentions";
import tty from "node:tty";

const out = process.stdout;

/** On Windows without Node.js the app itself runs this, and as a windowed program it isn't
    given the console's keyboard. It can still open it. */
function consoleKeyboard(): tty.ReadStream | null {
  if (process.platform !== "win32" || !process.versions.electron || !out.isTTY) return null;
  try {
    // a pipe or a file is meant to be read instead
    if (!fs.fstatSync(0).isCharacterDevice()) return null;
    return new tty.ReadStream(fs.openSync("\\\\.\\CONIN$", "r+"));
  } catch {
    return null;
  }
}
const typed: tty.ReadStream | null = process.stdin.isTTY ? process.stdin : consoleKeyboard();
/** someone is at the keyboard (otherwise stdin is a pipe or a file) */
export const atKeyboard = !!typed;
export const interactive = atKeyboard && !!out.isTTY;
const COLOR = process.env.NO_COLOR ? false : process.env.FORCE_COLOR ? process.env.FORCE_COLOR !== "0" : !!out.isTTY && process.env.TERM !== "dumb";

const style = (open: string, close: string) => (s: string) => (COLOR && s ? `\x1b[${open}m${s}\x1b[${close}m` : s);
export const bold = style("1", "22");
export const dim = style("2", "22");
export const red = style("31", "39");
export const green = style("32", "39");
export const yellow = style("33", "39");
export const cyan = style("36", "39");

/** text from a model, a file or a program: escape codes could rewrite what's on screen, so
    they go, and so do characters that reverse the reading order */
export const clean = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f‪-‮⁦-⁩]/g, "");

/* ---------------- output + status line ---------------- */

let atStart = true;
let status: { timer: NodeJS.Timeout; shown: boolean } | null = null;
const FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

const hideStatus = () => {
  if (!status?.shown) return;
  out.write("\r\x1b[K");
  status.shown = false;
};

export function write(s: string): void {
  if (!s) return;
  hideStatus();
  out.write(s);
  // eslint-disable-next-line no-control-regex
  const plain = s.replace(/\x1b\[[0-9;]*m/g, "");
  if (plain) atStart = plain.endsWith("\n");
}

/** one line of its own, whatever came before */
export function line(s = ""): void {
  if (!atStart) write("\n");
  write(`${s}\n`);
}

/** "⠋ Thinking… 3s" on the last line while nothing else is being printed */
export function startStatus(label: () => string): () => void {
  if (!out.isTTY) return () => {};
  const started = Date.now();
  let n = 0;
  const state = {
    shown: false,
    timer: setInterval(() => {
      if (!atStart || status !== state) return;
      const secs = Math.floor((Date.now() - started) / 1000);
      const text = `${FRAMES[n++ % FRAMES.length]} ${clean(label())}${secs > 2 ? ` ${secs}s` : ""}`.slice(0, (out.columns || 80) - 1);
      out.write(`\r\x1b[K${dim(text)}`);
      state.shown = true;
    }, 90),
  };
  status = state;
  return () => {
    clearInterval(state.timer);
    hideStatus();
    if (status === state) status = null;
  };
}

/* ---------------- streaming Markdown ---------------- */

/** prints Markdown as it arrives, with headings, bold, code and lists styled.
    Without colors the text goes through as it is. */
export class Markdown {
  private start = ""; // the first characters of a line, until it's clear what kind it is
  private deciding = true;
  private fence = false;
  private bold = false;
  private code = false;
  private heading = false;
  private star = false;

  feed(delta: string): void {
    const text = clean(delta);
    if (!COLOR) return write(text);
    let o = "";
    for (const ch of text) o += this.char(ch);
    write(o);
  }

  end(): void {
    if (COLOR) {
      let o = this.deciding && this.start ? this.settle() : "";
      if (this.star) o += "*";
      write(`${o}\x1b[0m`);
    }
    this.start = "";
    this.deciding = true;
    this.fence = this.bold = this.code = this.heading = this.star = false;
  }

  private char(ch: string): string {
    if (!this.deciding) return this.inline(ch);
    if (ch !== "\n") {
      this.start += ch;
      const undecided = this.fence ? /^\s*(`{0,2}|```.*)$/ : /^\s*(#{0,6}|[-*+]|`{0,2}|```.*)$/;
      return undecided.test(this.start) ? "" : this.settle();
    }
    if (/^\s*```/.test(this.start)) {
      const label = this.start.trim().slice(3);
      this.fence = !this.fence;
      this.start = "";
      return this.fence && label ? `${dim(label)}\n` : "\n";
    }
    return this.settle() + this.newline();
  }

  /** the line's kind is known: print its beginning */
  private settle(): string {
    const s = this.start;
    this.start = "";
    this.deciding = false;
    if (this.fence) return `\x1b[36m  ${s}`;
    const h = /^(#{1,6})\s(.*)$/.exec(s);
    if (h) {
      this.heading = true;
      return `\x1b[1m${this.all(h[2])}`;
    }
    const li = /^(\s*)[-*+]\s(.*)$/.exec(s);
    if (li) return `${li[1]}• ${this.all(li[2])}`;
    return this.all(s);
  }

  private all(s: string): string {
    let o = "";
    for (const ch of s) o += this.inline(ch);
    return o;
  }

  private newline(): string {
    const styled = this.bold || this.code || this.heading || this.fence;
    const tail = this.star ? "*" : "";
    this.bold = this.code = this.heading = this.star = false;
    this.deciding = true;
    return `${tail}${styled ? "\x1b[0m" : ""}\n`;
  }

  private inline(ch: string): string {
    if (ch === "\n") return this.newline();
    if (this.fence) return ch;
    if (ch === "`") {
      this.code = !this.code;
      return this.code ? "\x1b[36m" : "\x1b[39m";
    }
    if (this.code) return ch;
    if (ch === "*") {
      if (!this.star) {
        this.star = true;
        return "";
      }
      this.star = false;
      this.bold = !this.bold;
      return this.bold ? "\x1b[1m" : this.heading ? "" : "\x1b[22m";
    }
    const lone = this.star ? "*" : "";
    this.star = false;
    return lone + ch;
  }
}

/** a diff (lines starting with "+ ", "- ", "  ", "@@"), colored and cut to length */
export function diff(text: string, max = 24): void {
  const lines = clean(text).trimEnd().split("\n").filter((l) => !l.startsWith("@@"));
  const width = Math.max(30, (out.columns || 100) - 6);
  for (const l of lines.slice(0, max)) {
    const s = `    ${l.slice(0, width)}`;
    line(l.startsWith("+") ? green(s) : l.startsWith("-") ? red(s) : dim(s));
  }
  if (lines.length > max) line(dim(`    … ${lines.length - max} more lines`));
}

/* ---------------- the keyboard ---------------- */

type Keys = (text: string) => void;
const listeners: Keys[] = [];
let opened = false;

/** who gets what is typed: the last one to ask. The keyboard stays in raw mode the whole time,
    because switching back and forth loses keys on Windows, and because Ctrl+C as a signal would
    also reach the dev servers started from here. */
function keyboard(fn: Keys): () => void {
  if (!opened) {
    opened = true;
    const input = typed!;
    input.setEncoding("utf8");
    input.setRawMode(true);
    process.on("exit", () => input.setRawMode(false));
    input.on("data", (text: string) => {
      const to = listeners.at(-1);
      if (to) to(text);
      else if (text === "\u0003") process.emit("SIGINT");
    });
    // the terminal was closed
    input.on("end", () => process.exit(0));
  }
  listeners.push(fn);
  return () => {
    const i = listeners.lastIndexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}

/** Ctrl+C and Escape while the agent works */
export function watchKeys(onStop: () => void): () => void {
  if (!interactive) return () => {};
  return keyboard((k) => {
    if (k === "\u0003" || k === "\u001b") onStop();
  });
}

/* ---------------- asking ---------------- */

const PASTED = "↵";

let asking: readline.Interface | null = null;

/** something happened while the user is typing: it goes above what they type */
export function interject(text: string, close = false): void {
  if (!asking) return line(text);
  readline.cursorTo(out, 0);
  readline.clearScreenDown(out);
  out.write(`${text}\n${close ? "" : "\n"}`);
  asking.prompt(true);
}

interface Ask {
  history?: string[];
  complete?: (line: string) => string[];
  /** files and folders for what was typed after an @ */
  files?: (query: string) => string[];
  /** already typed */
  initial?: string;
}

/** one line of input; null when the user is done (Ctrl+C, Ctrl+D) */
export function askLine(prompt: string, opts: Ask = {}): Promise<string | null> {
  if (!atStart) line();
  return new Promise((resolve) => {
    const input = new PassThrough();
    const release = keyboard((k) => {
      // a pasted text with several lines is one message
      input.write(k.length > 1 && /[\r\n]./s.test(k) ? k.replace(/[\r\n]+$/, "").replace(/\r\n?|\n/g, PASTED) : k);
    });
    // Tab after an @: the best match, and the others with more Tabs
    let round: { hits: string[]; n: number; put: string } | null = null;
    const complete = (l: string): [string[], string] => {
      const again = round && l.endsWith(round.put) ? round : null;
      const m = again || !opts.files ? null : mentionAt(l, l.length);
      if (!again && !m) return [opts.complete?.(l) ?? [], l];
      const hits = again?.hits ?? opts.files!(m!.query);
      if (!hits.length) return [[], l];
      const n = again ? (again.n + 1) % hits.length : 0;
      const put = hits[n].endsWith("/") ? `@${hits[n]}` : hits.length > 1 ? mention(hits[n]) : `${mention(hits[n])} `;
      const cut = again ? again.put.length : l.length - m!.start;
      // one that's complete ends there
      round = hits.length > 1 ? { hits, n, put } : null;
      setImmediate(() => {
        if (asking !== rl) return;
        if (!again && hits.length > 1) interject(dim(hits.join("  ").slice(0, (out.columns || 80) * 2)), true);
        for (let i = 0; i < cut; i++) rl.write(null, { name: "backspace" });
        rl.write(put);
      });
      return [[], l];
    };
    const rl = readline.createInterface({
      input,
      output: out,
      terminal: true,
      history: opts.history ? [...opts.history] : undefined,
      historySize: 200,
      completer: opts.complete || opts.files ? complete : undefined,
    });
    asking = rl;
    let answer: string | null = null;
    rl.on("SIGINT", () => {
      // the first Ctrl+C clears what was typed
      if (rl.line) {
        out.write("\n");
        rl.write(null, { ctrl: true, name: "e" });
        rl.write(null, { ctrl: true, name: "u" });
        rl.prompt();
      } else rl.close();
    });
    rl.on("close", () => {
      asking = null;
      release();
      if (answer === null) out.write("\n");
      atStart = true;
      resolve(answer);
    });
    rl.setPrompt(prompt);
    rl.question(prompt, (a) => {
      answer = a.replaceAll(PASTED, "\n");
      rl.close();
    });
    if (opts.initial) rl.write(opts.initial.replace(/\r?\n/g, PASTED));
  });
}

/** a single key press out of `keys`; null for Ctrl+C / Escape. Keys pressed before the
    question was on screen don't count, so typing ahead can't approve anything. */
export function askKey(prompt: string, keys: string): Promise<string | null> {
  if (!atStart) line();
  hideStatus();
  write(prompt);
  return new Promise((resolve) => {
    const asked = Date.now();
    const release = keyboard((text) => {
      if (Date.now() - asked < 200) return;
      const k = text.toLowerCase();
      const quit = k === "\u0003" || k === "\u001b";
      if (!quit && (k.length !== 1 || !keys.includes(k))) return;
      release();
      write(`${quit ? "" : k}\n`);
      resolve(quit ? null : k);
    });
  });
}

/** everything piped in. `patience`: give up when nothing has arrived by then (another program
    may have started us with a pipe it never closes) */
export function readAll(patience: number): Promise<string> {
  return new Promise((resolve) => {
    let s = "";
    const input = process.stdin;
    const done = () => {
      input.pause();
      resolve(s.slice(0, 400_000));
    };
    const timer = patience ? setTimeout(done, patience) : undefined;
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      clearTimeout(timer);
      s += chunk;
      if (s.length > 400_000) done();
    });
    input.on("end", done);
    input.on("error", done);
  });
}
