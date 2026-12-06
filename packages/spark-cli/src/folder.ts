/* The project folder: the CLI reads and changes files in here, and nowhere else. */

import { promises as fs } from "node:fs";
import path from "node:path";
import type { Files } from "@/core/workspace/vfs";

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "release", ".next", ".nuxt", ".svelte-kit", ".vercel", ".cache", "coverage", "__pycache__", ".venv", "venv", ".idea", ".turbo", "target", "vendor"]);
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|psd|woff2?|ttf|otf|eot|mp[34]|m4a|wav|ogg|webm|mov|avi|zip|gz|tgz|bz2|7z|rar|jar|exe|dll|so|dylib|bin|dat|class|pyc|o|a|wasm|pdf|docx?|xlsx?|pptx?|sqlite3?|db|keystore|p12|pfx)$/i;
const MAX_FILES = 3000;
const MAX_TOTAL = 12_000_000;
const MAX_SCAN = 300_000;
const MAX_READ = 2_000_000;

/** files that usually hold passwords and keys */
export const isSecret = (rel: string) => /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa)|[^/]*\.(pem|key))$/i.test(rel);

const inside = (root: string, p: string) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

async function realOf(p: string): Promise<string> {
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return await fs.realpath(cur);
    } catch (e) {
      if (path.dirname(cur) === cur) throw e;
    }
  }
}

export class Folder {
  private cache: { at: number; files: Files } | null = null;
  constructor(readonly root: string) {}

  /** the real path of a file in the folder; throws when it would be anywhere else */
  async resolve(rel: string): Promise<string> {
    const parts = rel.split("/");
    if (parts.some((p) => !p || p === "." || p === ".." || /[\\\0]/.test(p) || (process.platform === "win32" && /[:<>"|?*]|[. ]$/.test(p)))) throw new Error(`"${rel}" isn't a path inside this folder.`);
    const full = path.join(this.root, ...parts);
    if (!inside(await fs.realpath(this.root), await realOf(full))) throw new Error(`${rel} leads outside this folder.`);
    return full;
  }

  /** text files of the project */
  async files(fresh = false): Promise<Files> {
    if (this.cache && (!fresh || Date.now() - this.cache.at < 1500)) return this.cache.files;
    const files: Files = {};
    let count = 0;
    let total = 0;
    const walk = async (dir: string, prefix: string, depth: number): Promise<void> => {
      if (depth > 12) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      entries.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name));
      for (const e of entries) {
        if (count >= MAX_FILES || total >= MAX_TOTAL) return;
        const rel = prefix + e.name;
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name), `${rel}/`, depth + 1);
        } else if (e.isFile() && !BINARY.test(e.name) && !isSecret(rel)) {
          const st = await fs.stat(path.join(dir, e.name)).catch(() => null);
          if (!st || st.size > MAX_SCAN) continue;
          const content = await fs.readFile(path.join(dir, e.name), "utf8").catch(() => null);
          if (content === null || content.includes("\0")) continue;
          count++;
          total += content.length;
          files[rel] = { content, updatedAt: st.mtimeMs };
        }
      }
    };
    await walk(this.root, "", 0);
    this.cache = { at: Date.now(), files };
    return files;
  }

  /** what was last read, without looking at the disk */
  known(): Files {
    return this.cache?.files ?? {};
  }

  private remember(rel: string, content: string | null): void {
    if (!this.cache) return;
    const files = { ...this.cache.files };
    if (content === null) delete files[rel];
    else if (!isSecret(rel)) files[rel] = { content, updatedAt: Date.now() };
    this.cache = { ...this.cache, files };
  }

  /** "none": no such file; "other": it's there, but it isn't text that can be edited */
  async read(rel: string): Promise<{ text: string } | "none" | "other"> {
    const full = await this.resolve(rel);
    const st = await fs.stat(full).catch(() => null);
    if (!st) return "none";
    if (!st.isFile() || st.size > MAX_READ) return "other";
    const text = await fs.readFile(full, "utf8");
    if (text.includes("\0")) return "other";
    this.remember(rel, text);
    return { text };
  }

  async write(rel: string, content: string): Promise<void> {
    // a file in .git can make git run programs
    if (rel.split("/").some((p) => p.toLowerCase() === ".git")) throw new Error("Files inside .git can't be changed.");
    const full = await this.resolve(rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, "utf8");
    this.remember(rel, content);
  }

  async remove(rel: string): Promise<void> {
    if (rel.split("/").some((p) => p.toLowerCase() === ".git")) throw new Error("Files inside .git can't be changed.");
    await fs.unlink(await this.resolve(rel));
    this.remember(rel, null);
  }

  async mkdir(rel: string): Promise<void> {
    if (rel.split("/").some((p) => p.toLowerCase() === ".git")) throw new Error("Files inside .git can't be changed.");
    await fs.mkdir(await this.resolve(rel), { recursive: true });
  }
}
