/* New versions of the desktop app: what the main process knows, and whether its window is open. */

import { create } from "zustand";
import { desktop, type UpdateState } from "@/core/platform";

interface S {
  update: UpdateState | null;
  open: boolean;
  /** the version last shown without being asked for */
  shown: string;
}

export const useUpdate = create<S>(() => ({ update: null, open: false, shown: "" }));

function take(next: UpdateState): void {
  const { update: last, open, shown } = useUpdate.getState();
  useUpdate.setState({ update: next });
  // someone is waiting for it
  if (next.phase === "ready" && last?.phase === "downloading" && open) return void desktop?.restartToUpdate();
  const news = (next.phase === "available" && next.version !== shown) || (next.phase === "ready" && last?.phase === "downloading");
  if (news && next.version) useUpdate.setState({ open: true, shown: next.version });
}

let started = false;
export function startUpdates(): void {
  if (!desktop || started) return;
  started = true;
  desktop.onUpdate(take);
  void desktop.updateState().then(take).catch(() => undefined);
}

export const openUpdate = (open = true) => useUpdate.setState({ open });

/** Settings → About: asked for, so the window opens again if it was closed before */
export async function checkForUpdates(): Promise<void> {
  const s = await desktop?.checkForUpdates();
  if (s?.phase === "available" || s?.phase === "ready") openUpdate();
}
