/* New versions of the spark command, from Spark Studio's GitHub Releases.

   `spark update` replaces this copy:
     installed with npm               npm installs the new package
     by the app, or by install.ps1/sh the one file it consists of is swapped
     a source checkout                git does that, not we */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bold, cyan, dim, line, red } from "./term";

const RELEASES = process.env.SPARK_RELEASES_URL || "https://github.com/warkhora/Spark-Studio/releases";
const NOTE = path.join(os.homedir(), ".spark", "update.json");
const DAY = 24 * 60 * 60_000;

/** is a newer than b? */
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** the newest version there is. GitHub redirects /latest to /tag/v6.0.0 */
async function latest(ms: number): Promise<string> {
  const r = await fetch(`${RELEASES}/latest`, { redirect: "manual", signal: AbortSignal.timeout(ms) });
  const v = /\/tag\/v(\d+\.\d+\.\d+)$/.exec(r.headers.get("location") ?? "")?.[1];
  if (!v) throw new Error(`GitHub answered ${r.status}`);
  return v;
}

function remember(v: string): void {
  try {
    fs.mkdirSync(path.dirname(NOTE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(NOTE, JSON.stringify({ checkedAt: Date.now(), latest: v }));
  } catch {
    /* asks again next time */
  }
}

/** once a day: "6.1.0 is out". Never in the way: it gives up quickly and never fails */
export async function updateNotice(current: string): Promise<string | null> {
  if (process.env.SPARK_NO_UPDATE_CHECK || process.env.CI) return null;
  let known: { checkedAt?: number; latest?: string } = {};
  try {
    known = JSON.parse(fs.readFileSync(NOTE, "utf8")) as typeof known;
  } catch {
    /* never looked */
  }
  let v = String(known.latest ?? "");
  const age = Date.now() - (known.checkedAt ?? 0);
  if (!(age >= 0 && age < DAY)) {
    try {
      v = await latest(4000);
    } catch {
      /* offline: look again tomorrow */
    }
    remember(v || current);
  }
  if (!/^\d+\.\d+\.\d+$/.test(v) || !newer(v, current)) return null;
  return `${dim(`Spark ${v} is out (you have ${current}). Get it with`)} ${cyan("spark update")}`;
}

async function download(url: string): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

/** swap the file this program is running from */
async function swap(self: string, v: string): Promise<void> {
  const from = `${RELEASES}/download/v${v}/spark.mjs`;
  const [code, sum] = await Promise.all([download(from), download(`${from}.sha256`)]);
  if (createHash("sha256").update(code).digest("hex") !== sum.toString("utf8").trim().split(/\s/)[0].toLowerCase()) throw new Error("The download is damaged. Try again.");
  const next = path.join(path.dirname(self), `spark-${v}.mjs`);
  try {
    fs.writeFileSync(next, code);
    // it has to start before it replaces one that does
    const t = spawnSync(process.execPath, [next, "--version"], { encoding: "utf8", timeout: 30_000, windowsHide: true, env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } });
    if (t.stdout?.trim() !== v) throw new Error(`The new version doesn't start here${t.stderr ? `: ${t.stderr.trim().slice(0, 300)}` : "."}`);
    fs.renameSync(next, self);
  } finally {
    fs.rmSync(next, { force: true });
  }
}

/** `spark update`; returns the exit code */
export async function update(current: string): Promise<number> {
  const self = fs.realpathSync(fileURLToPath(import.meta.url));
  const here = path.dirname(self);
  if (fs.existsSync(path.join(here, "..", "src", "main.ts"))) {
    line("This is a copy run from its source code. Update it with:\n\n  git pull\n  npm install\n  npm run cli:build");
    return 0;
  }
  let v: string;
  try {
    v = await latest(20_000);
  } catch {
    console.error(red("Couldn't reach GitHub to look for updates. Check your internet connection."));
    return 1;
  }
  remember(v);
  if (!newer(v, current)) return line(`You have the newest version, ${current}.`), 0;
  line(`Updating from ${current} to ${bold(v)}…`);
  try {
    if (self.split(path.sep).includes("node_modules")) {
      const cmd = `npm install -g ${RELEASES}/download/v${v}/spark-cli.tgz`;
      // npm is a script on Windows, so it takes a shell
      const r = spawnSync(cmd, { shell: true, stdio: "inherit" });
      if (r.status !== 0) throw new Error(`npm couldn't install it. Try it yourself:\n\n  ${process.platform === "win32" ? "" : "sudo "}${cmd}`);
    } else await swap(self, v);
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    console.error(red(err.code === "EACCES" || err.code === "EPERM" ? `Spark isn't allowed to change ${self}.` : err.message));
    return 1;
  }
  line(`Spark ${bold(v)} is installed.`);
  return 0;
}
