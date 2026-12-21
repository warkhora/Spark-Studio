/* DeskShare: the Spark Overlay shares the screen with the model, live and read-only.
   While it's on, every prompt from the overlay carries a fresh picture of the screen, and the
   agent can take another look at any step (deskshare_view). Unlike Ghosthand it can't click
   or type. Kept apart from the store so the store can read it without a cycle. */

import { create } from "zustand";
import type { ConnectorResult, ConnectorTool } from "@/core/connectors/registry";
import { desktop } from "@/core/platform";

export const deskShare: { on: boolean; sid: string | null; at: number } = { on: false, sid: null, at: 0 };

/* The same switch, for React: the minimal Chat's DeskShare button. In the desktop app the picture
   comes from the overlay's capture (electron/overlay.cjs); in a browser from a screen the person
   picks in the browser's own share dialog (getDisplayMedia), until they stop sharing. */
export const useDeskShare = create<{ on: boolean; sid: string | null }>(() => ({ on: false, sid: null }));

let stream: MediaStream | null = null;
let video: HTMLVideoElement | null = null;

/** turn DeskShare on (for this conversation) or off; also what the overlay's button does */
export function setDeskShare(on: boolean, sid: string | null): void {
  if (!on && stream) {
    for (const t of stream.getTracks()) t.stop();
    stream = null;
    video = null;
  }
  deskShare.on = on;
  deskShare.sid = on ? sid : null;
  useDeskShare.setState({ on, sid: deskShare.sid });
}

/** resolves to a reason when DeskShare can't start; null when it's on, or the person backed out */
export async function startDeskShare(sid: string): Promise<string | null> {
  if (desktop) {
    if (!desktop.overlay) return "DeskShare needs the Spark Overlay, which isn't running.";
    setDeskShare(true, sid);
    return null;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) return "This browser can't share your screen.";
  let s: MediaStream;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 2 }, audio: false });
  } catch {
    return null; // the person closed the share dialog
  }
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.srcObject = s;
  await v.play().catch(() => undefined);
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = s;
  video = v;
  // "Stop sharing" in the browser's own bar
  s.getVideoTracks()[0]?.addEventListener("ended", () => stream === s && setDeskShare(false, null));
  setDeskShare(true, sid);
  return null;
}

/** a still of the shared browser screen, at most 1600 px wide */
function webFrame(): { dataUrl: string; at: number } | null {
  if (!video || !video.videoWidth) return null;
  const k = Math.min(1, 1600 / video.videoWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(video.videoWidth * k);
  c.height = Math.round(video.videoHeight * k);
  c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
  return { dataUrl: c.toDataURL("image/jpeg", 0.74), at: Date.now() };
}

export const DESKSHARE_TOOL = "deskshare_view";

export const DESKSHARE_PROMPT = `## DeskShare (live screen, read-only)
The user is sharing their screen with you through DeskShare. Their latest message comes with a picture of the screen as it was when they sent it. Call deskshare_view whenever you need to see it as it is now (they may have moved on, or asked you to watch something). You can see the screen but not control it: describe where to click or what to type instead of claiming you did it. Don't read out passwords, codes or private messages you happen to see unless they ask about them.`;

/** a picture of the screen as an attachment */
export async function deskFrame(): Promise<{ dataUrl: string; at: number } | null> {
  const f = stream ? webFrame() : await desktop?.overlay?.frame().catch(() => null);
  if (f) deskShare.at = f.at;
  return f ?? null;
}

export function deskShareTool(vision: boolean): ConnectorTool {
  return {
    source: "spark",
    capability: null,
    spec: {
      name: DESKSHARE_TOOL,
      description: "A fresh picture of the user's screen, shared live through DeskShare. Read-only: you can see, not click or type.",
      parameters: { type: "object", properties: {}, required: [] },
    },
    summary: () => "Look at the shared screen",
    run: async (): Promise<ConnectorResult> => {
      if (!vision) return { content: "This model can't look at pictures, so DeskShare can't show it the screen. Ask the user to describe it.", isError: true };
      if (!deskShare.on) return { content: "DeskShare is off: the user stopped sharing their screen.", isError: true };
      const f = await deskFrame();
      if (!f) return { content: "The screen couldn't be captured just now.", isError: true };
      return { content: `The user's screen at ${new Date(f.at).toLocaleTimeString()}.`, images: [{ mime: "image/jpeg", dataUrl: f.dataUrl }] };
    },
  };
}
