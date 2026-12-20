/* Where the app is running. In the desktop app (Electron) the preload script
   exposes window.sparkDesktop; in a browser it's absent. */

import type { BridgeStatus } from "./connectors/types";
import type { ChatMsg, Mode, UiMessage } from "./types";

export interface DesktopState {
  /** closing the window keeps SparkBuddies running in the tray */
  closeToTray: boolean;
  /** the minimize button sends the window to the tray too */
  minimizeToTray: boolean;
  /** started at sign-in: stay in the tray instead of opening the window */
  startHidden: boolean;
  openAtLogin: boolean;
  canOpenAtLogin: boolean;
  tray: boolean;
  /** look for new versions without being asked */
  autoUpdate: boolean;
  /** the Spark Overlay and its global shortcut */
  overlay: boolean;
  overlayShortcut: string;
  /** false when another app already holds the shortcut */
  overlayRegistered: boolean;
  projectsFolder: string;
  suggestedFolder: string;
}

export type FolderOp = "kind" | "list" | "stat" | "read" | "create" | "write" | "mkdir" | "remove";
export type FolderResult = { ok: true; data: unknown } | { ok: false; error: string; notFound?: boolean };

/** a new version of the app (electron/update.cjs) */
export interface UpdateState {
  phase: "idle" | "checking" | "current" | "available" | "downloading" | "ready" | "error";
  /** it can replace itself; otherwise the download page is opened */
  canInstall: boolean;
  version: string | null;
  /** Markdown */
  notes: string;
  url: string;
  percent: number;
  error: string;
}

/** the `spark` terminal command */
export interface CliStatus {
  installed: boolean;
  /** folder that holds the command */
  dir: string;
  /** new terminals will find it */
  onPath: boolean;
  /** what runs it: Node.js on this computer ("v24.1.0"), else the app itself ("built in"), else nothing */
  node: string | null;
  error?: string;
}

/** a conversation shared with the `spark` command on this computer */
export interface SharedSession {
  id: string;
  title: string;
  mode: Mode;
  cwd: string | null;
  source?: "cli" | "app";
  by?: "cli" | "app";
  /** being worked on right now, by the terminal (from it) or by the app (to it) */
  running: boolean;
  createdAt: number;
  updatedAt: number;
  messages: UiMessage[];
  history: ChatMsg[];
}

type Res<T> = { ok: true; data: T } | { ok: false; error: string };

export interface SparkDesktop {
  version: string;
  platform: string;
  arch: string;
  pageToken: string;
  bridge: (route: string, body?: unknown) => Promise<unknown>;
  state: () => Promise<DesktopState>;
  setPrefs: (patch: { closeToTray?: boolean; minimizeToTray?: boolean; startHidden?: boolean; openAtLogin?: boolean; autoUpdate?: boolean; overlay?: boolean; overlayShortcut?: string }) => Promise<DesktopState>;
  pickFolder: (title?: string) => Promise<{ path: string; name: string } | null>;
  chooseProjectsFolder: (choice: "suggested" | "other") => Promise<DesktopState>;
  folderOp: (root: string, op: FolderOp, parts: string[], data?: string) => Promise<FolderResult>;
  /** report changes made to a connected folder by other programs; null stops */
  watchFolder: (root: string | null) => Promise<boolean>;
  onFolderChange: (cb: (change: { root: string; paths: string[] }) => void) => void;
  /** show a compiled site in the sandbox; returns its base URL (preview://…) */
  publishPreview: (key: string, site: { files: Record<string, string>; entry: string | null; root: string | null; base: string }) => Promise<string>;
  /** show a dev server running on this computer in the sandbox */
  proxyPreview: (key: string, target: string, head: string) => Promise<string>;
  cliStatus: () => Promise<CliStatus>;
  cliInstall: (config: unknown) => Promise<CliStatus>;
  cliUninstall: () => Promise<CliStatus>;
  /** refresh the settings the `spark` command uses (does nothing unless it's installed) */
  cliShare: (config: unknown) => Promise<void>;
  /** a picture of part of this window */
  capture: (rect: { x: number; y: number; width: number; height: number }) => Promise<string | null>;
  /** print an export's HTML to a PDF (no scripts run) */
  coworkPdf?: (html: string, opts: { landscape?: boolean; pageSize?: "A4" | "Letter" | "slide" }) => Promise<Uint8Array>;
  /** Spark SpeedMail: the newest messages of an IMAP folder, read-only; the password stays on this computer */
  imapFetch?: (c: ImapAccount & { password?: string; remember?: boolean; mailbox?: string; limit?: number }) => Promise<{ ok: true; data: { messages: { uid: string; flags: string[]; raw: string }[]; boxes: string[] } } | { ok: false; error: string }>;
  imapForget?: (c: ImapAccount) => Promise<void>;
  imapSaved?: (c: ImapAccount) => Promise<boolean>;
  /** conversations from the terminal; changes follow through onSharedSessions */
  sharedSessions: () => Promise<SharedSession[]>;
  /** false: the terminal is busy with it */
  saveSharedSession: (s: SharedSession) => Promise<boolean>;
  removeSharedSession: (id: string) => Promise<void>;
  /** connect the folder a terminal conversation works in (asks the user) */
  sharedFolder: (id: string) => Promise<{ path: string; name: string } | null>;
  onSharedSessions: (cb: (list: SharedSession[]) => void) => void;
  openExternal: (url: string) => Promise<void>;
  revealFolder: (path: string) => Promise<void>;
  /** Fork to Worktree (v7.5). Older apps don't have it */
  worktree?: {
    create: (root: string, name: string) => Promise<Res<{ dir: string; branch: string; base: string; root: string; dirty: boolean }>>;
    status: (dir: string) => Promise<Res<{ changes: number; ahead: number; missing: boolean }>>;
    merge: (dir: string, message: string) => Promise<Res<{ merged: boolean }>>;
    discard: (dir: string) => Promise<Res<{ discarded: boolean }>>;
  };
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
  /** the AI browser's window (electron/browser.cjs) */
  browser: {
    open: () => Promise<void>;
    /** close it, and forget cookies and what sites stored */
    clear: () => Promise<void>;
    send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
    picture: () => Promise<string | null>;
    watch: (on: boolean, size?: { width: number; height: number }) => Promise<void>;
    onEvent: (cb: (method: string, params: unknown) => void) => void;
    onClosed: (cb: () => void) => void;
    onFrame: (cb: (jpeg: Uint8Array, size: { width: number; height: number }) => void) => () => void;
  };
  updateState: () => Promise<UpdateState>;
  checkForUpdates: () => Promise<UpdateState>;
  downloadUpdate: () => Promise<UpdateState>;
  restartToUpdate: () => Promise<void>;
  onUpdate: (cb: (s: UpdateState) => void) => void;
  /** Ghosthand (v7.2): the agent on this computer's mouse and keyboard. Older apps don't have it */
  ghosthand?: GhosthandBridge;
  overlay?: OverlayHostBridge;
  /** v7.7: 1-click connectors */
  oauth?: OAuthBridge;
  /** v7.8: Composio managed sign-in */
  composio?: {
    user(): Promise<OAuthResult<string>>;
    connect(toolkit: string): Promise<OAuthResult<{ toolkit: string; account: string; status: string }>>;
  };
  /** v8: the native Direct3D 12 + DXR renderer for the 3D sandbox (electron/native.cjs). Older apps don't have it */
  native?: NativeBridge;
}

/** what spark-rt can do on this computer, or why it can't run */
export interface NativeCaps {
  t: "caps";
  ok: boolean;
  why?: string;
  /** "D3D12 DXR" */
  backend?: string;
  dxr?: string;
  adapter?: string;
  vendor?: number;
  /** "RTX 50", "RTX 40", "RTX 30", "RTX 20" or "" */
  series?: string;
  /** NVIDIA Streamline loaded (DLSS needs it) */
  streamline?: boolean;
  sr?: boolean;
  rr?: boolean;
  fg?: boolean;
  /** frames DLSS can generate after each rendered one (1: 2x, 5: 6x) */
  fgMax?: number;
  dynamic?: boolean;
  srWhy?: string;
  rrWhy?: string;
  fgWhy?: string;
  dlss5?: boolean;
  dlss5Why?: string;
  tearing?: boolean;
}
export interface NativeStatus {
  t: "status";
  fps: number;
  /** frames shown each second, generated ones included */
  presented: number;
  gpuMs: number;
  render: [number, number];
  output: [number, number];
  lighting: string;
  dlss: string;
  samples: number;
  fgStatus: string;
}
export interface NativeInputEvent {
  t: "input";
  e: "down" | "up" | "move" | "enter" | "leave" | "cancel" | "dblclick" | "wheel";
  b: number;
  bs: number;
  x: number;
  y: number;
  dx?: number;
  dy?: number;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
}
export type NativeEvent = NativeCaps | NativeStatus | NativeInputEvent | { t: "focus" } | { t: "error"; message: string } | { t: "exit"; code: number };
export interface NativeHole {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}
export interface NativeBridge {
  start(): Promise<NativeCaps>;
  stop(): Promise<void>;
  /** a message for spark-rt (see native/spark-rt/src/ipc.h); nothing comes back */
  send(type: number, data: ArrayBuffer | Uint8Array): void;
  /** the viewport in CSS pixels of the page, Spark's controls over it, and whether it shows */
  bounds(rect: { x: number; y: number; width: number; height: number }, holes: NativeHole[], show: boolean): void;
  snapshot(): Promise<{ width: number; height: number; data: Uint8Array } | null>;
  /** the license texts that come with NVIDIA's files */
  licenses(): Promise<{ name: string; text: string }[]>;
  onEvent(cb: (m: NativeEvent) => void): () => void;
}

export type OAuthProviderId = "github" | "google" | "notion" | "discord" | "linear";
export interface OAuthGrant {
  provider: OAuthProviderId;
  accessToken: string;
  /** ms epoch; 0 when the token doesn't expire */
  expiresAt: number;
  account: string;
  scope: string;
  refreshable: boolean;
  extra: Record<string, string>;
}
type OAuthResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };
/** sign in with the provider in the browser; tokens stay encrypted in the main process */
export interface OAuthBridge {
  providers(): Promise<OAuthResult<{ id: OAuthProviderId; name: string; available: boolean; connected: boolean }[]>>;
  connect(provider: OAuthProviderId, opts?: { scopes?: string[] }): Promise<OAuthResult<OAuthGrant>>;
  token(provider: OAuthProviderId): Promise<OAuthResult<OAuthGrant | null>>;
  all(): Promise<OAuthResult<OAuthGrant[]>>;
  disconnect(provider: OAuthProviderId): Promise<OAuthResult<void>>;
  onEvent(cb: (ev: ({ type: "token" } & OAuthGrant) | { type: "expired"; provider: OAuthProviderId; error: string }) => void): void;
}

/** the app page's half of the Spark Overlay (electron/overlay.cjs) */
export interface OverlayHostBridge {
  publish(state: unknown): Promise<void>;
  /** DeskShare: the freshest picture of the screen */
  frame(): Promise<{ dataUrl: string; at: number; width: number; height: number } | null>;
  toggle(): Promise<void>;
  /** a Ghosthand run starts: the overlay hands the keyboard back to the app under it */
  yieldFocus(): Promise<void>;
  onCommand(cb: (cmd: { type: string } & Record<string, unknown>) => void): void;
}

export interface GhostElement {
  type: string;
  name: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
  focused: boolean;
}
export interface GhostWindow {
  title: string;
  app: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized?: boolean;
  active?: boolean;
}
export interface GhostAction {
  do: string;
  x?: number;
  y?: number;
  to_x?: number;
  to_y?: number;
  text?: string;
  keys?: string[];
  key?: string;
  button?: string;
  double?: boolean;
  amount?: number;
  direction?: string;
  ms?: number;
  window?: string;
  target?: string;
  repeat?: number;
}
export interface GhostShot {
  same: boolean;
  changed: number;
  screen: { width: number; height: number };
  image: { width: number; height: number };
  factor: number;
  dataUrl: string | null;
}
export type GhostEvent = { type: "panic" | "stop" | "permissions" | "voice" | "closed" } | { type: "decide"; id: string; decision: "once" | "deny" };
export interface GhosthandBridge {
  arm(opts: { hotkey?: string; voice?: boolean }): Promise<{ supported: boolean; hotkey: boolean | null }>;
  disarm(): Promise<void>;
  stop(label?: string): Promise<void>;
  status(s: { status: "ready" | "working" | "waiting" | "stopped" | "done"; label?: string; listening?: boolean; note?: string }): Promise<void>;
  ask(req: { id: string; action: string; detail: string; kind?: string } | null): Promise<void>;
  resolved(id: string): Promise<void>;
  /** the HUD follows the app's theme (v7.6; older builds don't have it) */
  theme?(t: import("@/ui/palette").Palette): Promise<void>;
  observe(what: "tree", args?: { max?: number; query?: string }): Promise<{ window: GhostWindow; elements: GhostElement[]; more: boolean }>;
  observe(what: "windows"): Promise<GhostWindow[]>;
  observe(what: "foreground"): Promise<GhostWindow>;
  observe(what: "focused"): Promise<{ name: string; type: string } | null>;
  observe(what: "at", args: { points: { x: number; y: number }[] }): Promise<({ element?: GhostElement; window?: string; app?: string; error?: string })[]>;
  act(actions: GhostAction[], opts?: { pause?: number }): Promise<{ done: string[]; stopped: string | null; aborted: boolean }>;
  screenshot(opts?: { width?: number; force?: boolean; region?: { x: number; y: number; w: number; h: number } }): Promise<GhostShot>;
  minimize(): Promise<void>;
  onEvent(cb: (ev: GhostEvent) => void): void;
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

export interface ImapAccount {
  host: string;
  port: number;
  user: string;
}
