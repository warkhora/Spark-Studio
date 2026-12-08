/* Subagents that work at the same time, each in a copy of the project (a git worktree), so that none
   of them sees another's half-finished files. What one has done is merged into the project when it
   has finished. Nothing is committed to any branch, and the user's staging area isn't touched. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = path.join(os.homedir(), ".spark", "worktrees");
/** hooks are programs, and nobody asked for them to run here */
const QUIET = ["-c", `core.hooksPath=${path.join(HOME, "no-hooks")}`, "-c", "core.fsmonitor=false", "-c", "core.quotepath=false"];

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile("git", [...QUIET, ...args], { cwd, env: { ...process.env, ...env }, maxBuffer: 64_000_000, windowsHide: true, timeout: 120_000 }, (e, out, err) =>
      resolve({ code: e ? (typeof e.code === "number" ? e.code : 255) : 0, out, err: err || (e?.message ?? "") })
    );
  });
}

async function need(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const r = await git(cwd, args, env);
  if (r.code) throw new Error(r.err.trim().split("\n")[0] || `git ${args[0]} failed`);
  return r.out.trim();
}

export interface Snapshot {
  /** the folder the repository is in */
  top: string;
  /** "packages/app/" when the project is a folder of the repository */
  prefix: string;
  commit: string;
}

/** the project as it is right now, with what hasn't been committed */
export async function snapshot(root: string): Promise<Snapshot> {
  const at = await git(root, ["rev-parse", "--show-toplevel", "--show-prefix"]);
  if (at.code) throw new Error("this folder isn't a git repository");
  const [top, prefix = ""] = at.out.split("\n").map((l) => l.trim());
  if ((await git(root, ["rev-parse", "--verify", "-q", "HEAD"])).code) throw new Error("the repository has no commit yet");
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const index = path.join(HOME, `index-${process.pid}-${Date.now()}`);
  try {
    // an index of our own, starting from theirs so that unchanged files needn't be read
    const theirs = path.resolve(root, await need(root, ["rev-parse", "--git-path", "index"]));
    if (fs.existsSync(theirs)) fs.copyFileSync(theirs, index);
    const env = { GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: "Spark", GIT_AUTHOR_EMAIL: "spark@localhost", GIT_COMMITTER_NAME: "Spark", GIT_COMMITTER_EMAIL: "spark@localhost" };
    await need(top, ["add", "-A"], env);
    const tree = await need(top, ["write-tree"], env);
    return { top, prefix, commit: await need(top, ["commit-tree", tree, "-p", "HEAD", "-m", "Spark: the project before its subagents"], env) };
  } finally {
    fs.rmSync(index, { force: true });
    fs.rmSync(`${index}.lock`, { force: true });
  }
}

export interface Change {
  path: string;
  /** null: it isn't there */
  before: string | null;
  after: string | null;
  binary: boolean;
}

const isBinary = (b: Buffer) => b.subarray(0, 8000).includes(0);

export class Worktree {
  private constructor(
    private snap: Snapshot,
    readonly dir: string
  ) {}

  /** where the project is in it */
  get root(): string {
    return path.join(this.dir, ...this.snap.prefix.split("/").filter(Boolean));
  }

  static async create(snap: Snapshot, name: string): Promise<Worktree> {
    const dir = path.join(HOME, `${path.basename(snap.top).replace(/[^\w.-]+/g, "-").slice(0, 30)}-${name.toLowerCase().replace(/[^\w]+/g, "-").slice(0, 24)}-${Math.random().toString(36).slice(2, 7)}`);
    await need(snap.top, ["worktree", "add", "--detach", "--quiet", dir, snap.commit]);
    const w = new Worktree(snap, dir);
    fs.mkdirSync(w.root, { recursive: true });
    return w;
  }

  /** what's different from the project it started with */
  async changes(): Promise<Change[]> {
    await need(this.dir, ["add", "-A"]);
    const list = await need(this.dir, ["diff", "--cached", "--name-status", "--no-renames", "-z", this.snap.commit, "--", this.snap.prefix || "."]);
    const parts = list.split("\0").filter(Boolean);
    const out: Change[] = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const full = parts[i + 1];
      const was = parts[i] === "A" ? null : await this.blob(full);
      const now = parts[i] === "D" ? null : fs.readFileSync(path.join(this.dir, ...full.split("/")));
      const binary = (!!was && isBinary(was)) || (!!now && isBinary(now));
      out.push({ path: full.slice(this.snap.prefix.length), before: was && !binary ? was.toString("utf8") : null, after: now && !binary ? now.toString("utf8") : null, binary });
    }
    return out;
  }

  private blob(full: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile("git", [...QUIET, "cat-file", "blob", `${this.snap.commit}:${full}`], { cwd: this.dir, encoding: "buffer", maxBuffer: 64_000_000, windowsHide: true }, (e, out) => (e ? reject(e) : resolve(out)));
    });
  }

  async remove(): Promise<void> {
    await git(this.snap.top, ["worktree", "remove", "--force", this.dir]);
    // a program that still runs in there keeps it in place on Windows
    if (!fs.existsSync(this.dir)) await git(this.snap.top, ["worktree", "prune"]);
  }
}

const lf = (s: string) => s.replace(/\r\n/g, "\n");

/** what the file should be now that both the project and a subagent have changed it; null when the
    two contradict each other */
export async function merge(current: string | null, before: string | null, after: string | null): Promise<{ text: string | null } | null> {
  const same = (a: string | null, b: string | null) => a === b || (a !== null && b !== null && lf(a) === lf(b));
  if (same(current, after)) return { text: current };
  // keep the line endings the file has in the project
  const eol = (s: string | null) => (s === null ? null : current?.includes("\r\n") ? lf(s).replace(/\n/g, "\r\n") : current !== null ? lf(s) : s);
  if (same(current, before)) return { text: eol(after) };
  if (current === null || before === null || after === null) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spark-merge-"));
  try {
    const put = (n: string, s: string) => {
      fs.writeFileSync(path.join(dir, n), lf(s));
      return n;
    };
    const r = await git(dir, ["merge-file", "-p", put("current", current), put("before", before), put("after", after)]);
    return r.code ? null : { text: eol(r.out) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
