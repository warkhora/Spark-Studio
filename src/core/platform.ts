/* Where the app is running. In the desktop app (Electron) the preload script
   exposes window.sparkDesktop; in a browser it's absent. */

import type { BridgeStatus } from "./connectors/types";

export interface DesktopState {
  /** closing the window keeps SparkBuddies running in the tray */
  closeToTray: boolean;
  openAtLogin: boolean;
  canOpenAtLogin: boolean;
  tray: boolean;
  projectsFolder: string;
  suggestedFolder: string;
}

export type FolderOp = "kind" | "list" | "stat" | "read" | "create" | "write" | "mkdir" | "remove";
export type FolderResult = { ok: true; data: unknown } | { ok: false; error: string; notFound?: boolean };

export interface SparkDesktop {
  version: string;
  platform: string;
  arch: string;
  pageToken: string;
  bridge: (route: string, body?: unknown) => Promise<unknown>;
  state: () => Promise<DesktopState>;
  setPrefs: (patch: { closeToTray?: boolean; openAtLogin?: boolean }) => Promise<DesktopState>;
  pickFolder: (title?: string) => Promise<{ path: string; name: string } | null>;
  chooseProjectsFolder: (choice: "suggested" | "other") => Promise<DesktopState>;
  folderOp: (root: string, op: FolderOp, parts: string[], data?: string) => Promise<FolderResult>;
  revealFolder: (path: string) => Promise<void>;
  googleSignIn: (opts: { clientId: string; clientSecret?: string; scopes: string[] }) => Promise<{ ok: true; data: { accessToken: string; expiresAt: number } } | { ok: false; error: string }>;
  /** Google sign-in for the Spark account, in the system browser */
  accountSignIn: (config: {
    apiKey: string;
    authDomain: string;
    projectId: string;
    emulator?: string;
  }) => Promise<{ ok: true; data: { idToken: string; accessToken: string } } | { ok: false; error: string; cancelled?: boolean }>;
  cancelAccountSignIn: () => Promise<void>;
  setBusy: (on: boolean, label?: string) => Promise<void>;
  showWindow: () => Promise<void>;
}

export const desktop: SparkDesktop | null = (typeof window !== "undefined" && (window as unknown as { sparkDesktop?: SparkDesktop }).sparkDesktop) || null;
export const isDesktop = !!desktop;

/** for copy about where keys and chats are stored */
export const HERE = isDesktop ? "on this computer" : "in this browser";

/** "Windows" / "macOS" / "Linux" */
export const platformName = (p: BridgeStatus["platform"]) => (p === "win32" ? "Windows" : p === "darwin" ? "macOS" : p === "linux" ? "Linux" : (p ?? ""));

/** fetch() for Spark's own /api routes. The desktop app answers only requests that carry the
    page's token, so AI-generated previews (sandboxed iframes) can't use them. */
export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(path, desktop ? { ...init, headers: { ...(init.headers as Record<string, string>), "x-spark-page": desktop.pageToken } } : init);
}

/** fetch() for other sites. The desktop app sends it from its main process, so no
    CORS rules apply (AI providers, GitHub, Ollama on localhost…). */
export function xfetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!desktop || !/^https?:/i.test(url)) return fetch(url, init);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  return fetch("/__net", {
    method: init.method,
    body: init.body,
    signal: init.signal,
    headers: { "x-spark-page": desktop.pageToken, "x-spark-url": encodeURIComponent(url), "x-spark-headers": encodeURIComponent(JSON.stringify(headers)) },
  });
}
