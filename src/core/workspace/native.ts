/* Local folders in the desktop app: the same handle interface the File System
   Access API gives a browser, backed by the main process (electron/files.cjs), which
   only reaches folders the user picked. Unlike browser handles these need no
   permission prompt after a restart. */

import { desktop, type FolderOp } from "../platform";
import type { DirHandle } from "./disk";

async function op<T>(root: string, name: FolderOp, parts: string[], data?: string): Promise<T> {
  const r = await desktop!.folderOp(root, name, parts, data);
  if (r.ok) return r.data as T;
  throw new DOMException(r.error, r.notFound ? "NotFoundError" : "OperationError");
}

/** same name, wrong kind (or missing) → the errors the browser API throws */
async function expectKind(root: string, parts: string[], kind: "file" | "directory", create: boolean): Promise<void> {
  const found = await op<string | null>(root, "kind", parts);
  if (found === kind) return;
  if (found) throw new DOMException(`${parts.join("/")} is a ${found}`, "TypeMismatchError");
  if (!create) throw new DOMException(`${parts.join("/")} doesn't exist`, "NotFoundError");
  await op(root, kind === "file" ? "create" : "mkdir", parts);
}

class NativeFile {
  readonly kind = "file" as const;
  constructor(
    private root: string,
    private parts: string[]
  ) {}
  get name() {
    return this.parts[this.parts.length - 1];
  }
  async getFile() {
    const st = await op<{ size: number; lastModified: number }>(this.root, "stat", this.parts);
    return { name: this.name, ...st, text: () => op<string>(this.root, "read", this.parts) };
  }
  async createWritable() {
    let text = "";
    return {
      write: async (s: string) => void (text += s),
      close: () => op<void>(this.root, "write", this.parts, text),
    };
  }
}

class NativeDir {
  readonly kind = "directory" as const;
  constructor(
    readonly root: string,
    readonly parts: string[] = []
  ) {}
  get name() {
    return this.parts[this.parts.length - 1] ?? baseName(this.root);
  }
  async getDirectoryHandle(name: string, o: { create?: boolean } = {}) {
    const parts = [...this.parts, name];
    await expectKind(this.root, parts, "directory", !!o.create);
    return new NativeDir(this.root, parts);
  }
  async getFileHandle(name: string, o: { create?: boolean } = {}) {
    const parts = [...this.parts, name];
    await expectKind(this.root, parts, "file", !!o.create);
    return new NativeFile(this.root, parts);
  }
  async *values() {
    for (const e of await op<{ name: string; kind: "file" | "directory" }[]>(this.root, "list", this.parts))
      yield e.kind === "directory" ? new NativeDir(this.root, [...this.parts, e.name]) : new NativeFile(this.root, [...this.parts, e.name]);
  }
  removeEntry(name: string) {
    return op<void>(this.root, "remove", [...this.parts, name]);
  }
  async isSameEntry(other: unknown) {
    return other instanceof NativeDir && other.root === this.root && other.parts.join("/") === this.parts.join("/");
  }
  queryPermission = async () => "granted" as const;
  requestPermission = async () => "granted" as const;
}

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const asHandle = (d: NativeDir) => d as unknown as DirHandle;

export async function pickNativeFolder(): Promise<DirHandle | null> {
  const r = await desktop!.pickFolder("Connect a folder to this session");
  return r ? asHandle(new NativeDir(r.path)) : null;
}

/** absolute path of a connected folder (null for browser handles) */
export const nativePath = (h: DirHandle | null): string | null => (h as unknown) instanceof NativeDir ? (h as unknown as NativeDir).root : null;

/* class instances don't survive IndexedDB: store the path, rebuild on the way out */
type Stored = { sparkNative: string };
export const storeNative = (h: DirHandle): DirHandle | Stored => {
  const p = nativePath(h);
  return p ? { sparkNative: p } : h;
};
export async function reviveNative(v: DirHandle | Stored | null, check = false): Promise<DirHandle | null> {
  if (!v || !("sparkNative" in v)) return v as DirHandle | null;
  if (!desktop) return null;
  if (check && (await op<string | null>(v.sparkNative, "kind", []).catch(() => null)) !== "directory") return null;
  return asHandle(new NativeDir(v.sparkNative));
}
