/* What the Spark Overlay and the app page say to each other (through electron/overlay.cjs).
   Nothing here imports the store: the overlay window is a thin client. */

export interface OverlayLine {
  id: string;
  text: string;
  state: "running" | "done" | "failed";
}

export interface OverlayState {
  /** light or dark glass, and the 1–4 colors the outline sweep uses */
  /** palette: the app theme's own colors, for the dropdowns (v7.6) */
  theme: { mode: "dark" | "light"; beam: string[]; palette?: import("@/ui/palette").Palette | null };
  /** the connected providers, each with its models */
  providers: { id: string; label: string; models: { id: string; label: string }[] }[];
  provider: string;
  model: string;
  /** the levels the model supports; null when it has none */
  efforts: string[] | null;
  effort: string;
  /** "model" = the chosen model with the terminal; otherwise a SparkBuddy's session id */
  target: string;
  buddies: { id: string; name: string }[];
  ghost: { supported: boolean; why: string; armed: boolean; status: string };
  share: boolean;
  /** the conversation the overlay shows */
  conv: {
    sid: string | null;
    title: string;
    /** bumped by New chat: the overlay plays its droplet again */
    epoch: number;
    busy: boolean;
    /** the last prompt, for context above the answer */
    prompt: string;
    lines: OverlayLine[];
    text: string;
    status: string;
    error: string;
    /** a step waiting for the user's OK */
    ask: { id: string; title: string; detail: string } | null;
  };
  /** clicks pass through the glass while Ghosthand works */
  passthrough: boolean;
}

export interface OverlayImage {
  id: string;
  name: string;
  dataUrl: string;
  size: number;
}

export type OverlayCmd =
  | { type: "send"; text: string; images: OverlayImage[] }
  | { type: "stop" }
  | { type: "new" }
  | { type: "target"; target: string }
  | { type: "model"; provider: string; model: string }
  | { type: "effort"; effort: string }
  | { type: "ghost" }
  | { type: "share"; on: boolean }
  | { type: "decide"; id: string; decision: "once" | "deny" }
  | { type: "open" }
  | { type: "hello" }
  | { type: "frame"; at: number }
  | { type: "wake" };

/** window.sparkOverlay (electron/overlay-preload.cjs) */
export interface OverlayBridge {
  platform: string;
  cmd(c: OverlayCmd): void;
  size(h: number): void;
  hide(): void;
  /** the droplet has started: show the window (it opens at zero opacity) */
  reveal(): void;
  screenshot(): Promise<{ dataUrl: string; width: number; height: number }>;
  onState(cb: (s: OverlayState) => void): () => void;
  onOpen(cb: () => void): () => void;
  /** the shortcut asks to close: play the exit, then hide() */
  onClose(cb: () => void): () => void;
  onClosed(cb: () => void): () => void;
  onBackdrop(cb: (b: { dataUrl: string; width: number; height: number }) => void): () => void;
  onShare(cb: (s: { thumb: string; at: number }) => void): () => void;
}
