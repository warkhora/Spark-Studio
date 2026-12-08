/* The AI browser in the desktop app: one page, shared by the agent and the user (the Browser panel). */

import { create } from "zustand";
import { Browser, type Cdp } from "@/core/browser/browser";
import { desktop } from "@/core/platform";

interface BrowserState {
  open: boolean;
  url: string;
  title: string;
  loading: boolean;
  /** what went wrong with the address the user typed */
  error: string | null;
  /** the agent is using it right now */
  busy: number;
}

const CLOSED = { open: false, url: "", title: "", loading: false, error: null, busy: 0 };
export const useBrowser = create<BrowserState>(() => CLOSED);

type Listener = (method: string, params: unknown) => void;
const listeners = new Set<Listener>();
let current: Promise<Browser> | null = null;

const cdp: Cdp = {
  send: (method, params) => desktop!.browser.send(method, params) as Promise<never>,
  on: (cb) => {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  },
  picture: async () => {
    const p = await desktop!.browser.picture();
    if (!p) throw new Error("The page couldn't be pictured.");
    return p;
  },
};

desktop?.browser.onEvent((method, params) => listeners.forEach((l) => l(method, params)));
desktop?.browser.onClosed(() => {
  listeners.clear();
  current = null;
  useBrowser.setState(CLOSED);
});

export function getBrowser(): Promise<Browser> {
  current ??= desktop!.browser
    .open()
    .then(() => Browser.start(cdp))
    .then((b) => {
      b.onChange = () => useBrowser.setState({ ...b.where });
      useBrowser.setState({ open: true });
      return b;
    })
    .catch((e) => {
      current = null;
      throw e;
    });
  return current;
}

/** without opening it */
export const openBrowser = (): Promise<Browser> | null => current;

/** what was typed into the address bar */
export function toAddress(typed: string): string {
  const t = typed.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^(localhost|\[::1\]|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#]\S*)?$/i.test(t)) return t;
  return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`;
}

/** the user goes somewhere */
export async function visit(go: (b: Browser) => Promise<unknown>): Promise<void> {
  useBrowser.setState({ error: null });
  try {
    await go(await getBrowser());
  } catch (e) {
    useBrowser.setState({ error: (e as Error).message });
  }
}

export const closeBrowser = (): void => void desktop?.browser.clear().catch(() => undefined);
