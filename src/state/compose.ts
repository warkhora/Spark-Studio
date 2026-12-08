/* Putting something into the prompt box from elsewhere. */

import { create } from "zustand";

interface ComposeState {
  /** text waiting for the prompt box; `n` tells two equal ones apart */
  pending: { text: string; n: number; replace?: boolean } | null;
  insert(text: string): void;
  replace(text: string): void;
  take(): void;
}

let n = 0;
export const useCompose = create<ComposeState>((set) => ({
  pending: null,
  insert: (text) => set({ pending: { text, n: ++n } }),
  replace: (text) => set({ pending: { text, n: ++n, replace: true } }),
  take: () => set({ pending: null }),
}));
