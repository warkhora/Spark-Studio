/* Switching Ghosthand on and off, and everything that reaches the page from the HUD,
   the Esc Esc panic stop and the voice hotkey. */

import { Recorder, transcribe } from "@/core/ghosthand/voice";
import { forceGhostPush, ghostBridge, ghostListening, ghostStatus, ghostWhyNot, useGhost } from "./ghost";
import { useStore } from "./store";

let recorder: Recorder | null = null;
let started = false;

export async function armGhosthand(sid: string): Promise<void> {
  const st = useStore.getState();
  if (!ghostBridge) return st.toast(ghostWhyNot, "error");
  const g = st.settings.ghosthand;
  useGhost.setState({ armed: sid, status: "ready", label: "", listening: false, transcribing: false });
  try {
    const r = await ghostBridge.arm({ hotkey: g.hotkey, voice: g.voice });
    forceGhostPush();
    if (r.hotkey === false) st.toast(`Ghosthand is on, but ${g.hotkey} is taken by another app. Pick another voice hotkey in Settings, Ghosthand.`, "error");
    else st.toast(`Ghosthand is on: Spark works your mouse and keyboard in this conversation. Esc Esc stops it anywhere${g.voice ? `; ${g.hotkey} to speak` : ""}.`, "info");
  } catch (e) {
    useGhost.setState({ armed: null });
    st.toast(`Ghosthand couldn't start: ${(e as Error).message}`, "error");
  }
}

export async function disarmGhosthand(): Promise<void> {
  const { armed } = useGhost.getState();
  const st = useStore.getState();
  if (armed && st.running === armed) st.stop();
  recorder?.cancel();
  recorder = null;
  useGhost.setState({ armed: null, status: "ready", label: "", listening: false, transcribing: false });
  await ghostBridge?.disarm().catch(() => undefined);
}

/** the button in every message box: the first click turns it on here, the second turns it off (and stops it) */
export function toggleGhosthand(sid: string): void {
  if (useGhost.getState().armed === sid) void disarmGhosthand();
  else void armGhosthand(sid);
}

/** Stop on the HUD, or Esc Esc: input has already ended; the run pauses */
function halt(label: string) {
  const { armed } = useGhost.getState();
  const st = useStore.getState();
  if (armed && st.running === armed) st.stop();
  recorder?.cancel();
  ghostListening(false);
  ghostStatus("stopped", label);
}

/* ---------------- spoken prompts ---------------- */

async function voice() {
  const { armed } = useGhost.getState();
  const st = useStore.getState();
  if (!armed) return;
  if (recorder?.active) {
    const audio = await recorder.stop();
    recorder = null;
    ghostListening(false, true);
    try {
      if (audio.size < 1200) throw new Error("Nothing was heard.");
      const text = await transcribe(audio, st.settings.ghosthand, st.settings.providers);
      ghostListening(false, false);
      if (!text) throw new Error("Nothing was heard.");
      ghostStatus("working", `“${text.slice(0, 80)}”`);
      const now = useStore.getState();
      if (now.activeId !== armed) now.selectSession(armed);
      await useStore.getState().send(text, []);
    } catch (e) {
      ghostListening(false, false);
      ghostStatus(useGhost.getState().status === "working" ? "working" : "ready", (e as Error).message);
      st.toast(`Ghosthand voice: ${(e as Error).message}`, "error");
    }
    return;
  }
  recorder = new Recorder();
  try {
    await recorder.start(120_000, () => void voice());
    ghostListening(true);
  } catch (e) {
    recorder = null;
    ghostListening(false);
    st.toast(`Ghosthand couldn't use the microphone: ${(e as Error).message}`, "error");
  }
}

/* ---------------- once, at startup ---------------- */

export function initGhosthand(): void {
  if (started || !ghostBridge) return;
  started = true;
  ghostBridge.onEvent((ev) => {
    const st = useStore.getState();
    switch (ev.type) {
      case "panic":
        halt("Stopped with Esc Esc");
        st.toast("Ghosthand stopped (Esc Esc). Nothing more is typed or clicked until you send the next message.", "info");
        break;
      case "stop":
        halt("Stopped");
        break;
      case "permissions":
        st.setModal("settings", "permissions");
        break;
      case "decide":
        st.decidePermission(ev.id, ev.decision);
        break;
      case "voice":
        void voice();
        break;
      case "closed":
        halt("Ended with the window");
        recorder = null;
        useGhost.setState({ armed: null, status: "ready", label: "", listening: false, transcribing: false });
        break;
    }
  });

  // the HUD follows the conversation's run
  let wasRunning = false;
  let doneTimer: ReturnType<typeof setTimeout> | null = null;
  useStore.subscribe((s, prev) => {
    const { armed } = useGhost.getState();
    if (!armed) return;
    if (!s.sessions.some((x) => x.id === armed)) return void disarmGhosthand();
    const running = s.running === armed;
    if (running && !wasRunning) {
      if (doneTimer) clearTimeout(doneTimer);
      ghostStatus("working", "Thinking…");
    } else if (!running && wasRunning) {
      if (useGhost.getState().status !== "stopped") {
        ghostStatus("done", "Finished");
        doneTimer = setTimeout(() => useGhost.getState().status === "done" && ghostStatus("ready"), 5000);
      }
    } else if (running && s.hud.label !== prev.hud.label && /waiting|paused/i.test(s.hud.label)) ghostStatus("waiting", s.hud.label);
    wasRunning = running;
    // a new voice hotkey or engine applies at once
    if (s.settings.ghosthand !== prev.settings.ghosthand) void ghostBridge!.arm({ hotkey: s.settings.ghosthand.hotkey, voice: s.settings.ghosthand.voice }).then(forceGhostPush);
  });
}
