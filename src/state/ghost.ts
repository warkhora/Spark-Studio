/* Ghosthand's state on the page: which conversation it's on for, and what the HUD shows.
   Kept free of the main store, so the store can read it without a circle. */

import { create } from "zustand";
import { desktop } from "@/core/platform";

export type GhostStatus = "ready" | "working" | "waiting" | "stopped" | "done";

interface GhostState {
  /** the conversation Ghosthand is switched on in (one at a time) */
  armed: string | null;
  status: GhostStatus;
  label: string;
  listening: boolean;
  /** turning a spoken prompt into text */
  transcribing: boolean;
}

export const useGhost = create<GhostState>(() => ({ armed: null, status: "ready", label: "", listening: false, transcribing: false }));

/** only the Windows desktop app can move the mouse and press keys */
export const ghostBridge = desktop?.ghosthand && desktop.platform === "win32" ? desktop.ghosthand : null;
export const ghostSupported = !!ghostBridge;
export const ghostWhyNot = !desktop ? "Ghosthand works in the Spark Studio desktop app for Windows." : !desktop.ghosthand ? "Update Spark Studio to use Ghosthand." : desktop.platform !== "win32" ? "Ghosthand works on Windows for now." : "";

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushed = "";
function push() {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const s = useGhost.getState();
    if (!s.armed || !ghostBridge) return;
    const key = `${s.status}|${s.label}|${s.listening}|${s.transcribing}`;
    if (key === pushed) return;
    pushed = key;
    void ghostBridge.status({ status: s.status, label: s.transcribing ? "Turning your words into a prompt…" : s.label, listening: s.listening }).catch(() => undefined);
  }, 60);
}

export function ghostStatus(status: GhostStatus, label = ""): void {
  useGhost.setState({ status, label: label.slice(0, 120) });
  push();
}

export const ghostLabel = (label: string) => {
  if (useGhost.getState().status === "stopped") return;
  useGhost.setState({ status: "working", label: label.slice(0, 120) });
  push();
};

export function ghostListening(listening: boolean, transcribing = false): void {
  useGhost.setState({ listening, transcribing });
  push();
}

/** a permission card in a conversation Ghosthand works for also opens on the HUD */
export function ghostAsk(sid: string, id: string, action: string, detail: string, kind: string): void {
  if (!ghostBridge || useGhost.getState().armed !== sid) return;
  useGhost.setState({ status: "waiting", label: action.slice(0, 120) });
  void ghostBridge.ask({ id, action, detail, kind }).catch(() => undefined);
}

export function ghostResolved(id: string): void {
  if (!ghostBridge || !useGhost.getState().armed) return;
  void ghostBridge.resolved(id).catch(() => undefined);
  if (useGhost.getState().status === "waiting") ghostLabel("Carrying on");
}

export const forceGhostPush = () => {
  pushed = "";
  push();
};
