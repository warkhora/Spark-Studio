/* 1-click connectors (v7.7): the page's half. The main process signs in, keeps the tokens
   encrypted (safeStorage) and refreshes them; this mirrors the current access tokens into the
   connector settings for the session, and keeps them out of the settings saved to disk. */

import type { ConnectorSettings } from "@/core/connectors/types";
export { withoutOAuthTokens } from "@/core/connectors/types";
import { desktop, type OAuthGrant, type OAuthProviderId } from "@/core/platform";
import { useStore } from "./store";

export const GOOGLE_SAFE_SCOPES = ["https://www.googleapis.com/auth/drive.file", "https://www.googleapis.com/auth/gmail.send"];
export const GOOGLE_FULL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
];

export const oauthAvailable = !!desktop?.oauth;

/** a grant, written into its connector */
function apply(c: ConnectorSettings, g: OAuthGrant): ConnectorSettings {
  const exp = g.expiresAt || undefined;
  switch (g.provider) {
    case "github":
      return { ...c, github: { ...c.github, enabled: true, via: "oauth", token: g.accessToken, login: g.account || c.github.login } };
    case "google":
      return { ...c, google: { ...c.google, enabled: true, via: "oauth", accessToken: g.accessToken, expiresAt: exp, email: g.account || c.google.email, scope: g.scope } };
    case "notion":
      return { ...c, notion: { ...c.notion, enabled: true, via: "oauth", token: g.accessToken, workspace: g.extra.workspace || g.account || c.notion.workspace } };
    case "linear":
      return { ...c, linear: { ...c.linear, enabled: true, via: "oauth", token: g.accessToken, expiresAt: exp, account: g.account || c.linear.account } };
    case "discord":
      return {
        ...c,
        discord: { ...c.discord, enabled: true, via: "oauth", token: g.accessToken, expiresAt: exp, account: g.account || c.discord.account, webhook: g.extra.webhook || c.discord.webhook, webhookName: g.extra.webhookName || c.discord.webhookName },
      };
  }
}

function cleared(c: ConnectorSettings, p: OAuthProviderId): ConnectorSettings {
  switch (p) {
    case "github":
      return { ...c, github: { ...c.github, via: undefined, token: "", login: undefined } };
    case "google":
      return { ...c, google: { ...c.google, via: undefined, accessToken: "", expiresAt: undefined, email: undefined, scope: undefined } };
    case "notion":
      return { ...c, notion: { ...c.notion, via: undefined, token: "", workspace: undefined } };
    case "linear":
      return { ...c, linear: { ...c.linear, via: undefined, token: "", expiresAt: undefined, account: undefined } };
    case "discord":
      return { ...c, discord: { ...c.discord, via: undefined, token: "", expiresAt: undefined, account: undefined, webhook: "", webhookName: undefined } };
  }
}

const update = (fn: (c: ConnectorSettings) => ConnectorSettings) => useStore.getState().updateConnectors(fn);

export async function connectOAuth(provider: OAuthProviderId, opts: { scopes?: string[] } = {}): Promise<OAuthGrant> {
  const bridge = desktop?.oauth;
  if (!bridge) throw new Error("1-click sign-in works in the Spark Studio desktop app.");
  const r = await bridge.connect(provider, opts);
  if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code });
  update((c) => apply(c, r.data));
  return r.data;
}

export async function disconnectOAuth(provider: OAuthProviderId): Promise<void> {
  await desktop?.oauth?.disconnect(provider);
  update((c) => cleared(c, provider));
}

/** which 1-click connectors this build's sign-in service offers */
export async function oauthProviders() {
  const r = await desktop?.oauth?.providers();
  return r?.ok ? r.data : [];
}

/** before a run: any token about to expire is refreshed first (the main process also does
    this on a timer, this covers a computer that slept through it) */
export async function freshenOAuth(): Promise<void> {
  const bridge = desktop?.oauth;
  if (!bridge) return;
  const c = useStore.getState().settings.connectors;
  const due: OAuthProviderId[] = [];
  const soon = (exp?: number) => !!exp && exp - Date.now() < 5 * 60_000;
  if (c.google.via === "oauth" && soon(c.google.expiresAt)) due.push("google");
  if (c.linear.via === "oauth" && soon(c.linear.expiresAt)) due.push("linear");
  if (c.discord.via === "oauth" && soon(c.discord.expiresAt)) due.push("discord");
  await Promise.all(
    due.map(async (p) => {
      const r = await bridge.token(p).catch(() => null);
      if (r?.ok && r.data) update((x) => apply(x, r.data!));
    })
  );
}

let started = false;
/** at start-up: the saved grants come back from the encrypted store; later refreshes follow */
export function initOAuth(): void {
  const bridge = desktop?.oauth;
  if (!bridge || started) return;
  started = true;
  bridge.onEvent((ev) => {
    if (ev.type === "token") update((c) => apply(c, ev));
    else if (ev.type === "expired") {
      useStore.getState().toast(`${ev.provider[0].toUpperCase()}${ev.provider.slice(1)} needs you to connect again (Settings → Connectors).`, "error");
      update((c) => cleared(c, ev.provider));
    }
  });
  void bridge.all().then((r) => {
    if (!r.ok) return;
    const live = new Set(r.data.map((g) => g.provider));
    update((c) => {
      let out = c;
      for (const g of r.data) out = apply(out, g);
      // marked as signed in but the app has no grant (another computer, or encryption was off)
      for (const p of ["github", "google", "notion", "linear", "discord"] as OAuthProviderId[]) if (out[p].via === "oauth" && !live.has(p)) out = cleared(out, p);
      return out;
    });
  });
}
