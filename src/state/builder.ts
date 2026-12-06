/* Website builder: what the panel is showing. */

import { create } from "zustand";

export type Device = "desktop" | "tablet" | "mobile";
export const DEVICE_SIZE: Record<Exclude<Device, "desktop">, { width: number; height: number }> = {
  tablet: { width: 820, height: 1180 },
  mobile: { width: 390, height: 844 },
};

interface BuilderState {
  device: Device;
  /** picking elements instead of using the page */
  inspect: boolean;
  /** code editor beside the preview */
  code: boolean;
  /** the builder covers the conversation */
  full: boolean;
  /** session → dev server shown instead of its files */
  servers: Record<string, string>;
  set(patch: Partial<Pick<BuilderState, "device" | "inspect" | "code" | "full">>): void;
  showServer(sid: string, url: string | null): void;
}

export const useBuilder = create<BuilderState>()((set) => ({
  device: "desktop",
  inspect: false,
  code: false,
  full: false,
  servers: {},
  set: (patch) => set(patch),
  showServer: (sid, url) =>
    set((s) => {
      const servers = { ...s.servers };
      if (url) servers[sid] = url;
      else delete servers[sid];
      return { servers };
    }),
}));
