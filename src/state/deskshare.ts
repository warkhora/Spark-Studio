/* DeskShare: the Spark Overlay shares the screen with the model, live and read-only.
   While it's on, every prompt from the overlay carries a fresh picture of the screen, and the
   agent can take another look at any step (deskshare_view). Unlike Ghosthand it can't click
   or type. Kept apart from the store so the store can read it without a cycle. */

import type { ConnectorResult, ConnectorTool } from "@/core/connectors/registry";
import { desktop } from "@/core/platform";

export const deskShare: { on: boolean; sid: string | null; at: number } = { on: false, sid: null, at: 0 };

export const DESKSHARE_TOOL = "deskshare_view";

export const DESKSHARE_PROMPT = `## DeskShare (live screen, read-only)
The user is sharing their screen with you through DeskShare. Their latest message comes with a picture of the screen as it was when they sent it. Call deskshare_view whenever you need to see it as it is now (they may have moved on, or asked you to watch something). You can see the screen but not control it: describe where to click or what to type instead of claiming you did it. Don't read out passwords, codes or private messages you happen to see unless they ask about them.`;

/** a picture of the screen as an attachment */
export async function deskFrame(): Promise<{ dataUrl: string; at: number } | null> {
  const f = await desktop?.overlay?.frame().catch(() => null);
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
