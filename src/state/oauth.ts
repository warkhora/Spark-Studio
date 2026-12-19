/* 1-click connectors (v7.7): the page's half. The main process signs in, keeps the tokens
   encrypted (safeStorage) and refreshes them; this mirrors the current access tokens into the
   connector settings for the session, and keeps them out of the settings saved to disk. */

import { whoami as githubWho } from "@/core/connectors/github";
import { googleWhoami } from "@/core/connectors/google";
import { composioAccounts, composioConnect, composioDisconnect, composioReady, type Toolkit } from "@/core/connectors/composio";
import { discordWho, linearWho, notionWho } from "@/core/connectors/workspace";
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

/* ---------------- Composio managed sign-in (v7.8) ---------------- */

export { composioReady };

/** a Composio connection, written into its connector */
function composioCleared(c: ConnectorSettings, p: OAuthProviderId): ConnectorSettings {
  switch (p) {
    case "github":
      return { ...c, github: { ...c.github, via: undefined, composioId: undefined, login: undefined } };
    case "google":
      return { ...c, google: { ...c.google, via: undefined, composioIds: undefined, email: undefined, scope: undefined } };
    case "notion":
      return { ...c, notion: { ...c.notion, via: undefined, composioId: undefined, workspace: undefined } };
    case "linear":
      return { ...c, linear: { ...c.linear, via: undefined, composioId: undefined, account: undefined } };
    case "discord":
      return { ...c, discord: { ...c.discord, via: c.discord.webhook ? "manual" : undefined, composioId: undefined, account: undefined } };
  }
}

/** the account's name, once connected; best effort */
async function who(p: OAuthProviderId): Promise<void> {
  const c = useStore.getState().settings.connectors;
  try {
    if (p === "github") {
      const me = await githubWho(c.github);
      update((x) => ({ ...x, github: { ...x.github, login: me.login } }));
    } else if (p === "google") {
      const email = await googleWhoami(c.google);
      update((x) => ({ ...x, google: { ...x.google, email } }));
    } else if (p === "notion") {
      const workspace = await notionWho(c.notion);
      update((x) => ({ ...x, notion: { ...x.notion, workspace: workspace || undefined } }));
    } else if (p === "linear") {
      const account = await linearWho(c.linear);
      update((x) => ({ ...x, linear: { ...x.linear, account: account || undefined } }));
    } else {
      const account = await discordWho(c.discord);
      update((x) => ({ ...x, discord: { ...x.discord, account: account || undefined } }));
    }
  } catch {
    /* the name is only for show */
  }
}

/** connects through Composio. Google is two services there: Gmail, then Drive (as switched on) */
async function connectComposio(p: OAuthProviderId): Promise<void> {
  const c = useStore.getState().settings.connectors;
  if (p === "google") {
    const want: ["gmail" | "drive", Toolkit][] = [];
    if (c.google.gmail || !c.google.drive) want.push(["gmail", "gmail"]);
    if (c.google.drive || !c.google.gmail) want.push(["drive", "googledrive"]);
    const ids: { gmail?: string; drive?: string } = c.google.via === "composio" ? { ...c.google.composioIds } : {};
    for (const [k, t] of want) {
      ids[k] = await composioConnect(t);
      // what's connected so far works at once, even if the next sign-in is cancelled
      update((x) => ({ ...x, google: { ...x.google, enabled: true, via: "composio", composioIds: { ...ids }, accessToken: "", expiresAt: undefined, scope: undefined } }));
    }
  } else {
    const id = await composioConnect(p);
    update((x) => {
      switch (p) {
        case "github":
          return { ...x, github: { ...x.github, enabled: true, via: "composio", composioId: id, token: "" } };
        case "notion":
          return { ...x, notion: { ...x.notion, enabled: true, via: "composio", composioId: id, token: "" } };
        case "linear":
          return { ...x, linear: { ...x.linear, enabled: true, via: "composio", composioId: id, token: "", expiresAt: undefined } };
        default:
          // posting goes to a channel webhook pasted under Advanced: Composio's Discord sign-in can't make one
          return { ...x, discord: { ...x.discord, enabled: true, via: "composio", composioId: id, token: "", expiresAt: undefined } };
      }
    });
  }
  void who(p);
}

/** Connect: through Composio when Spark's server has it, else the app's own sign-in (v7.7) */
export async function connectService(p: OAuthProviderId, opts: { scopes?: string[] } = {}): Promise<void> {
  if (await composioReady()) return connectComposio(p);
  await connectOAuth(p, opts);
}

export async function disconnectService(p: OAuthProviderId): Promise<void> {
  const c = useStore.getState().settings.connectors;
  const ids = p === "google" ? Object.values(c.google.composioIds ?? {}) : [c[p].composioId];
  if (c[p].via === "composio") {
    await Promise.all(ids.filter((x): x is string => !!x).map((id) => composioDisconnect(id).catch(() => undefined)));
    update((x) => composioCleared(x, p));
  } else await disconnectOAuth(p);
}

/** at start-up: Composio connections that are gone or expired are taken off, with a note */
async function syncComposio(): Promise<void> {
  const c = useStore.getState().settings.connectors;
  const using = (["github", "google", "notion", "linear", "discord"] as OAuthProviderId[]).filter((p) => c[p].via === "composio");
  if (!using.length) return;
  const live = new Set((await composioAccounts()).filter((a) => a.status === "ACTIVE").map((a) => a.id));
  for (const p of using) {
    const now = useStore.getState().settings.connectors;
    if (p === "google") {
      const ids = now.google.composioIds ?? {};
      const kept = { gmail: ids.gmail && live.has(ids.gmail) ? ids.gmail : undefined, drive: ids.drive && live.has(ids.drive) ? ids.drive : undefined };
      if (kept.gmail === ids.gmail && kept.drive === ids.drive) continue;
      update((x) => (kept.gmail || kept.drive ? { ...x, google: { ...x.google, composioIds: kept } } : composioCleared(x, "google")));
    } else {
      const id = now[p].composioId;
      if (id && live.has(id)) continue;
      update((x) => composioCleared(x, p));
    }
    useStore.getState().toast(`${p === "google" ? "Google" : p[0].toUpperCase() + p.slice(1)} needs you to connect again (Settings → Connectors).`, "error");
  }
}

let started = false;
/** at start-up: the saved grants come back from the encrypted store; later refreshes follow */
export function initOAuth(): void {
  if (started) return;
  started = true;
  void syncComposio().catch(() => undefined);
  const bridge = desktop?.oauth;
  if (!bridge) return;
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
