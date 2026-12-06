/* Folder sync for the desktop app: reads and writes inside folders the user picked
   in a native dialog, and nowhere else (checked after resolving symlinks). */

const fsp = require("node:fs/promises");
const path = require("node:path");

const inside = (root, p) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** real path of p, or of its closest ancestor that exists */
async function realOf(p) {
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return await fsp.realpath(cur);
    } catch (e) {
      if (path.dirname(cur) === cur) throw e;
    }
  }
}

function createFiles({ granted, grant, trash }) {
  async function resolve(root, parts) {
    if (typeof root !== "string" || !granted().includes(root)) throw new Error("This folder isn't connected.");
    if (!Array.isArray(parts)) throw new Error("bad path");
    for (const p of parts) if (typeof p !== "string" || !p || p === "." || p === ".." || /[\\/\0]/.test(p) || (process.platform === "win32" && p.includes(":"))) throw new Error("bad path");
    const full = path.join(root, ...parts);
    if (!inside(await fsp.realpath(root), await realOf(full))) throw new Error("That path leads outside the connected folder.");
    return full;
  }

  const ops = {
    /** "directory" | "file" | null */
    kind: async (p) => {
      const st = await fsp.stat(p).catch(() => null);
      return st ? (st.isDirectory() ? "directory" : "file") : null;
    },
    list: async (p) => (await fsp.readdir(p, { withFileTypes: true })).filter((d) => d.isDirectory() || d.isFile()).map((d) => ({ name: d.name, kind: d.isDirectory() ? "directory" : "file" })),
    stat: async (p) => {
      const st = await fsp.stat(p);
      return { size: st.size, lastModified: Math.round(st.mtimeMs) };
    },
    read: (p) => fsp.readFile(p, "utf8"),
    create: async (p) => {
      const h = await fsp.open(p, "a");
      await h.close();
    },
    write: async (p, content) => {
      if (typeof content !== "string") throw new Error("content must be text");
      await fsp.writeFile(p, content, "utf8");
    },
    mkdir: async (p) => void (await fsp.mkdir(p, { recursive: true })),
    /** to the Recycle Bin / Trash when possible */
    remove: async (p) => {
      await fsp.access(p);
      await trash(p).catch(() => fsp.rm(p));
    },
  };

  return {
    isGranted: (folder) => typeof folder === "string" && granted().includes(folder),
    /** raw bytes of a file in a connected folder (null when it isn't there); never a dotfile */
    async asset(root, parts) {
      if (parts.some((p) => p.startsWith("."))) return null;
      try {
        const full = await resolve(root, parts);
        const st = await fsp.stat(full);
        return st.isFile() && st.size < 64 * 1024 * 1024 ? await fsp.readFile(full) : null;
      } catch {
        return null;
      }
    },
    grant(folder) {
      grant(folder);
      return { path: folder, name: path.basename(folder) || folder };
    },
    async run(root, op, parts, data) {
      try {
        if (!Object.hasOwn(ops, op)) throw new Error(`unknown operation ${op}`);
        if ((op === "remove" || op === "write") && !parts?.length) throw new Error("bad path");
        return { ok: true, data: await ops[op](await resolve(root, parts), data) };
      } catch (e) {
        return { ok: false, notFound: e.code === "ENOENT", error: e.message };
      }
    },
  };
}

module.exports = { createFiles };
