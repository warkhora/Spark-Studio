/* Settings → Connectors: remote MCP servers, GitHub, Supabase and the Local Bridge.
   Every secret stays in this browser (next to provider keys). */

import { createContext, memo, useContext, useEffect, useState, type ReactNode } from "react";
import { whoami } from "@/core/connectors/github";
import { GOOGLE_SCOPES, googleSignIn, googleWhoami } from "@/core/connectors/google";
import { forgetMcpSession } from "@/core/connectors/mcp";
import { SQL_FUNCTION_TEMPLATE, testSupabase } from "@/core/connectors/supabase";
import { BRIDGE_DEFAULT_URL, viaComposio, type BridgeStatus, type LocalMcpConfig, type McpServerConfig } from "@/core/connectors/types";
import { HERE, isDesktop, type OAuthProviderId } from "@/core/platform";
import { composioReady, connectService, disconnectService, GOOGLE_FULL_SCOPES, GOOGLE_SAFE_SCOPES, oauthAvailable, oauthProviders } from "@/state/oauth";
import { useStore } from "@/state/store";
import { IconChevronDown, IconPlus, IconRefresh, IconTrash } from "../icons";
import { Button, cx, DraftInput, Field, inputCls, Toggle } from "../primitives";

const uid = () => Math.random().toString(36).slice(2, 12);
const OFFICIAL_ORIGIN = "https://sparkstudioai.vercel.app";

function Section({ title, desc, on, onToggle, badge, action, children }: { title: string; desc: ReactNode; on: boolean; onToggle: (v: boolean) => void; badge?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line">
      <header className="flex items-start gap-4 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13.5px] font-medium">
            {title}
            {badge}
          </div>
          <div className="mt-0.5 text-[12px] text-faint">{desc}</div>
        </div>
        {!on && action}
        <Toggle checked={on} onChange={onToggle} label={title} />
      </header>
      {on && <div className="space-y-4 border-t border-line px-4 py-4">{children}</div>}
    </section>
  );
}

function Result({ r }: { r: { ok: boolean; text: string } | null }) {
  if (!r) return null;
  return <div className={cx("text-[12px]", r.ok ? "text-ok" : "text-bad")}>{r.text}</div>;
}

/* ---------------- 1-click sign-in (v7.7) ---------------- */

type ProviderList = Awaited<ReturnType<typeof oauthProviders>> | null;
/** the app's own sign-in (v7.7), and whether Spark's server offers Composio (v7.8; null while checking) */
const Providers = createContext<{ list: ProviderList; composio: boolean | null }>({ list: null, composio: null });

/** 1-click sign-in: an app token, or a Composio connection */
const linked = (c: { via?: string; token?: string; composioId?: string }) => (c.via === "oauth" && !!c.token) || viaComposio(c as never);

/** Connect with one click: the provider's sign-in opens in your browser and Spark comes back connected */
function OneClick({
  provider,
  name,
  connected,
  account,
  scopes,
  onConnected,
  compact,
}: {
  provider: OAuthProviderId;
  name: string;
  connected: boolean;
  account?: string;
  scopes?: string[];
  onConnected?: () => void;
  compact?: boolean;
}) {
  const { list, composio } = useContext(Providers);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!oauthAvailable && !composio) return compact ? null : <p className="text-[12px] text-faint">{composio === null ? "Checking 1-click sign-in…" : "1-click sign-in isn't available here; use Advanced / Custom token."}</p>;
  const entry = list?.find((p) => p.id === provider);
  const unavailable = !composio && !!list && !entry?.available;
  const waiting = provider === "google" && composio ? "Finish signing in to Gmail, then Google Drive, in your browser." : "Finish signing in in your browser.";
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await connectService(provider, scopes ? { scopes } : {});
      onConnected?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (compact)
    return (
      <Button size="sm" variant="primary" onClick={go} disabled={busy || unavailable} title={unavailable ? `1-click sign-in for ${name} isn't set up yet` : `Sign in to ${name} in your browser`} className="mr-1 flex-none">
        {busy ? "Waiting…" : "Connect"}
      </Button>
    );
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {connected ? (
          <>
            <span className="text-[12.5px] text-ok">✓ Connected{account ? ` as ${account}` : ""}</span>
            <span className="flex-1" />
            <Button size="sm" onClick={go} disabled={busy || unavailable}>
              {busy ? "Waiting…" : "Reconnect"}
            </Button>
            <Button size="sm" onClick={() => void disconnectService(provider)} disabled={busy}>
              Disconnect
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="primary" onClick={go} disabled={busy || unavailable}>
              {busy ? `Waiting for ${name}…` : `Connect ${name}`}
            </Button>
            <span className="text-[12px] text-faint">
              {unavailable ? "1-click sign-in for this service isn't set up yet; use Advanced / Custom token below." : busy ? waiting : "Opens the sign-in page in your browser, no keys to copy."}
            </span>
          </>
        )}
      </div>
      {error && <div className="text-[12px] text-bad">{error}</div>}
    </div>
  );
}

/** manual tokens and keys, for power users */
function Advanced({ open: initial = false, children }: { open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="rounded-lg border border-line">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-muted hover:text-fg">
        <IconChevronDown size={13} className={cx("transition-transform", !open && "-rotate-90")} />
        Advanced / Custom token
      </button>
      {open && <div className="space-y-4 border-t border-line px-3 py-3">{children}</div>}
    </div>
  );
}

export const ConnectorsTab = memo(function ConnectorsTab() {
  const [providers, setProviders] = useState<ProviderList>(null);
  const [composio, setComposio] = useState<boolean | null>(null);
  useEffect(() => {
    if (oauthAvailable) void oauthProviders().then(setProviders);
    void composioReady().then(setComposio);
  }, []);
  return (
    <Providers.Provider value={{ list: providers, composio }}>
      <div className="space-y-4 p-6">
        <p className="text-[12.5px] text-faint">
          Connectors add tools to Code, Cowork and Plan (read-only tools only in Plan). Everything that writes or acts on your machine goes through{" "}
          <span className="text-muted">Permissions</span>. {composio
            ? "Press Connect to sign in in your browser. Those sign-ins are kept by Composio, which Spark uses for 1-click connections; tokens you paste under Advanced stay "+HERE+"."
            : oauthAvailable
              ? "Press Connect to sign in in your browser; Spark keeps those tokens encrypted on this computer and renews them on its own."
              : `Tokens are stored only ${HERE}.`}
        </p>
        <GithubSection />
        <GoogleSection />
        <NotionSection />
        <LinearSection />
        <DiscordSection />
        <McpSection />
        <SupabaseSection />
        <BridgeSection />
      </div>
    </Providers.Provider>
  );
});

/* ---------------- remote MCP servers ---------------- */

function McpSection() {
  const servers = useStore((s) => s.settings.connectors.mcp);
  const update = useStore((s) => s.updateConnectors);
  const refresh = useStore((s) => s.refreshMcpServer);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const enabled = servers.some((s) => s.enabled);

  const add = async () => {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) return;
    const srv: McpServerConfig = {
      id: uid(),
      name: name.trim() || new URL(u).hostname,
      url: u,
      headers: token.trim() ? [{ key: "Authorization", value: /^bearer\s/i.test(token.trim()) ? token.trim() : `Bearer ${token.trim()}` }] : [],
      enabled: true,
    };
    update((c) => ({ ...c, mcp: [...c.mcp, srv] }));
    setName("");
    setUrl("");
    setToken("");
    setBusy(srv.id);
    await refresh(srv.id);
    setBusy(null);
  };

  return (
    <section className="rounded-xl border border-line">
      <header className="px-4 py-3.5">
        <div className="flex items-center gap-2 text-[13.5px] font-medium">
          Remote MCP servers
          {enabled && <span className="rounded-full border border-line px-1.5 text-[10.5px] text-faint">{servers.filter((s) => s.enabled).length} on</span>}
        </div>
        <div className="mt-0.5 text-[12px] text-faint">
          Any Streamable HTTP or SSE MCP server on the public internet. {isDesktop ? "For servers that run on this computer, use the Local Bridge below." : "Calls go through Spark's MCP proxy (no CORS setup needed). For servers on localhost, use the Local Bridge below."}
        </div>
      </header>
      <div className="space-y-3 border-t border-line px-4 py-4">
        {servers.map((s) => (
          <McpRow key={s.id} srv={s} busy={busy === s.id} setBusy={setBusy} />
        ))}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
          <input className={inputCls} placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={cx(inputCls, "font-mono text-[12.5px]")} placeholder="https://mcp.example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
          <input
            className={cx(inputCls, "col-span-2 font-mono text-[12.5px]")}
            type="password"
            autoComplete="off"
            placeholder="Bearer token (optional — add other headers after saving)"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={add} disabled={!/^https?:\/\/\S+/i.test(url.trim())}>
            <IconPlus size={13} /> Add server
          </Button>
        </div>
      </div>
    </section>
  );
}

function McpRow({ srv, busy, setBusy }: { srv: McpServerConfig; busy: boolean; setBusy: (id: string | null) => void }) {
  const update = useStore((s) => s.updateConnectors);
  const refresh = useStore((s) => s.refreshMcpServer);
  const [open, setOpen] = useState(false);
  const patch = (p: Partial<McpServerConfig>) => update((c) => ({ ...c, mcp: c.mcp.map((m) => (m.id === srv.id ? { ...m, ...p } : m)) }));
  const doRefresh = async () => {
    setBusy(srv.id);
    forgetMcpSession(srv.id);
    await refresh(srv.id);
    setBusy(null);
  };
  return (
    <div className="rounded-lg border border-line bg-bg/40">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <button onClick={() => setOpen((o) => !o)} className="min-w-0 flex-1 text-left" aria-expanded={open}>
          <div className="flex items-center gap-2 text-[13px]">
            <span className={cx("size-1.5 flex-none rounded-full", srv.lastError ? "bg-bad" : srv.tools ? "bg-ok" : "bg-dim")} />
            <span className="truncate font-medium">{srv.name}</span>
            <IconChevronDown size={11} className={cx("flex-none text-dim transition-transform", open && "rotate-180")} />
          </div>
          <div className="truncate font-mono text-[11px] text-faint">{srv.url}</div>
          <div className={cx("text-[11.5px]", srv.lastError ? "text-bad" : "text-faint")}>
            {busy ? "Connecting…" : srv.lastError ? srv.lastError : srv.tools ? `${srv.tools.length} tool${srv.tools.length === 1 ? "" : "s"}` : "Not checked yet"}
          </div>
        </button>
        <button onClick={doRefresh} disabled={busy} className="text-dim hover:text-fg disabled:opacity-40" aria-label="Refresh tools" title="Refresh tools">
          <IconRefresh size={14} className={cx(busy && "animate-spin")} />
        </button>
        <Toggle checked={srv.enabled} onChange={(v) => patch({ enabled: v })} label={`Enable ${srv.name}`} />
        <button
          onClick={() => {
            forgetMcpSession(srv.id);
            update((c) => ({ ...c, mcp: c.mcp.filter((m) => m.id !== srv.id) }));
          }}
          className="text-dim hover:text-bad"
          aria-label={`Remove ${srv.name}`}
        >
          <IconTrash size={13} />
        </button>
      </div>
      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
            <DraftInput className={inputCls} value={srv.name} onCommit={(v) => patch({ name: v })} aria-label="Name" />
            <DraftInput
              className={cx(inputCls, "font-mono text-[12.5px]")}
              value={srv.url}
              onCommit={(v) => {
                forgetMcpSession(srv.id);
                patch({ url: v, tools: undefined, lastError: undefined });
              }}
              aria-label="URL"
            />
          </div>
          <div>
            <div className="mb-1.5 text-[12px] font-medium text-muted">Headers</div>
            <div className="space-y-1.5">
              {srv.headers.map((h, i) => (
                <div key={i} className="flex gap-2">
                  <DraftInput
                    className={cx(inputCls, "flex-none font-mono text-[12px]")}
                    style={{ width: 168 }}
                    value={h.key}
                    placeholder="Header"
                    onCommit={(v) => patch({ headers: srv.headers.map((x, j) => (j === i ? { ...x, key: v } : x)) })}
                  />
                  <DraftInput
                    className={cx(inputCls, "min-w-0 flex-1 font-mono text-[12px]")}
                    type="password"
                    autoComplete="off"
                    value={h.value}
                    placeholder="Value"
                    onCommit={(v) => patch({ headers: srv.headers.map((x, j) => (j === i ? { ...x, value: v } : x)) })}
                  />
                  <button onClick={() => patch({ headers: srv.headers.filter((_, j) => j !== i) })} className="text-dim hover:text-bad" aria-label="Remove header">
                    <IconTrash size={13} />
                  </button>
                </div>
              ))}
              <button onClick={() => patch({ headers: [...srv.headers, { key: "", value: "" }] })} className="text-[12px] text-muted hover:text-fg">
                + Add header
              </button>
            </div>
          </div>
          {!!srv.tools?.length && (
            <div>
              <div className="mb-1.5 text-[12px] font-medium text-muted">Tools</div>
              <ul className="max-h-40 space-y-1 overflow-y-auto">
                {srv.tools.map((t) => (
                  <li key={t.name} className="text-[11.5px]">
                    <span className="font-mono text-fg">{t.name}</span>
                    {t.annotations?.readOnlyHint && <span className="ml-1.5 text-ok">read-only</span>}
                    {t.description && <span className="text-faint"> — {t.description.slice(0, 140)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------------- GitHub ---------------- */

function GithubSection() {
  const gh = useStore((s) => s.settings.connectors.github);
  const update = useStore((s) => s.updateConnectors);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof gh>) => update((c) => ({ ...c, github: { ...c.github, ...p } }));
  const test = async () => {
    setBusy(true);
    try {
      const me = await whoami(gh, AbortSignal.timeout(15_000));
      patch({ login: me.login });
      setResult({ ok: true, text: `Connected as @${me.login}` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="GitHub"
      desc="List repos, read files and search code; with permission, create branches, commit files and open pull requests."
      on={gh.enabled}
      onToggle={(v) => patch({ enabled: v })}
      badge={gh.enabled && gh.login ? <span className="text-[11.5px] font-normal text-ok">@{gh.login}</span> : undefined}
      action={<OneClick compact provider="github" name="GitHub" connected={linked(gh)} />}
    >
      <OneClick provider="github" name="GitHub" connected={linked(gh)} account={gh.login ? `@${gh.login}` : undefined} />
      <Field label="Default repository (optional)" hint="owner/repo — used when the agent doesn't name one.">
        <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} value={gh.defaultRepo} onCommit={(v) => patch({ defaultRepo: v.trim() })} placeholder="octocat/hello-world" />
      </Field>
      <Advanced open={gh.via !== "oauth" && !!gh.token}>
      <Field
        label="Personal access token"
        hint={
          <>
            Fine-grained token with <span className="text-muted">Contents</span> and <span className="text-muted">Pull requests</span> read/write on the repos you want (
            <a className="underline underline-offset-2 hover:text-fg" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">
              create one
            </a>
            ). Sent only to api.github.com.
          </>
        }
      >
        <DraftInput
          className={cx(inputCls, "font-mono text-[12.5px]")}
          type="password"
          autoComplete="off"
          value={gh.via === "oauth" || gh.via === "composio" ? "" : gh.token}
          onCommit={(v) => patch({ token: v.trim(), login: undefined, via: v.trim() ? "manual" : undefined })}
          placeholder={gh.via === "oauth" || gh.via === "composio" ? "Connected with 1-click sign-in" : "github_pat_…"}
        />
      </Field>
      </Advanced>
      <div className="flex items-center justify-between gap-3">
        <Result r={result} />
        <Button size="sm" onClick={test} disabled={busy || !gh.token.trim()} className="ml-auto">
          {busy ? "Testing…" : "Test connection"}
        </Button>
      </div>
    </Section>
  );
}

/* ---------------- Gmail & Google Drive ---------------- */

function GoogleSection() {
  const go = useStore((s) => s.settings.connectors.google);
  const update = useStore((s) => s.updateConnectors);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<typeof go>) => update((c) => ({ ...c, google: { ...c.google, ...p } }));
  const expired = !!go.accessToken && !!go.expiresAt && go.expiresAt < Date.now();
  const { composio } = useContext(Providers);
  const googleLinked = (go.via === "oauth" && !!go.accessToken) || (go.via === "composio" && !!(go.composioIds?.gmail || go.composioIds?.drive));
  const parts = go.via === "composio" ? [go.composioIds?.gmail && "Gmail", go.composioIds?.drive && "Drive"].filter(Boolean).join(" + ") : "";
  const googleAccount = [go.email, parts].filter(Boolean).join(" · ") || undefined;
  const test = async (cfg = go) => {
    try {
      const email = await googleWhoami(cfg, AbortSignal.timeout(15_000));
      patch({ email });
      setResult({ ok: true, text: `Connected as ${email}` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    }
  };
  const signIn = async () => {
    setBusy(true);
    setResult(null);
    try {
      const scopes = [...(go.gmail ? GOOGLE_SCOPES.gmail : []), ...(go.drive ? GOOGLE_SCOPES.drive : []), "openid", "email"];
      const t = await googleSignIn(go.clientId, scopes, go.clientSecret);
      patch({ accessToken: t.accessToken, expiresAt: t.expiresAt, via: "manual", scope: undefined });
      await test({ ...go, accessToken: t.accessToken, expiresAt: t.expiresAt });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="Gmail & Google Drive"
      desc="Search and read mail, save drafts and (always with permission) send; search, read and create Drive files."
      on={go.enabled}
      onToggle={(v) => patch({ enabled: v })}
      badge={
        go.enabled && (go.accessToken || googleLinked) ? (
          <span className={cx("text-[11.5px] font-normal", expired ? "text-warn" : "text-ok")}>{expired ? "token expired" : go.email ?? "token set"}</span>
        ) : undefined
      }
      action={<OneClick compact provider="google" name="Google" connected={googleLinked} scopes={googleScopes(go.fullAccess)} />}
    >
      <OneClick provider="google" name="Google" connected={googleLinked} account={googleAccount} scopes={googleScopes(go.fullAccess)} />
      {oauthAvailable && composio === false && (
      <>
      <label className="flex items-start gap-2.5 text-[12.5px] text-muted">
        <Toggle checked={!!go.fullAccess} onChange={(v) => patch({ fullAccess: v })} label="Full Gmail and Drive access" />
        <span>
          Full Gmail and Drive access <span className="text-faint">(reconnect after changing)</span>
        </span>
      </label>
      <p className="rounded-lg bg-hover/60 px-3 py-2 text-[11.5px] leading-relaxed text-faint">
        By default Spark asks Google only for <span className="text-muted">drive.file</span> (the files Spark creates or you open with it) and <span className="text-muted">gmail.send</span>, scopes any
        public app may use without Google's paid yearly security review (CASA). Reading your mail and all of Drive needs the full scopes: they work right away for an OAuth app in Google Cloud{" "}
        <span className="text-muted">Testing</span> mode (up to 100 test users), while the public version stays on the safe ones.
      </p>
      </>
      )}
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-[12.5px] text-muted">
          <Toggle checked={go.gmail} onChange={(v) => patch({ gmail: v })} label="Gmail tools" /> Gmail
        </label>
        <label className="flex items-center gap-2 text-[12.5px] text-muted">
          <Toggle checked={go.drive} onChange={(v) => patch({ drive: v })} label="Drive tools" /> Google Drive
        </label>
      </div>
      <Advanced open={go.via !== "oauth" && (!!go.clientId || !!go.accessToken)}>
      <Field
        label="Your own OAuth Client ID (Sign in with Google)"
        hint={
          <>
            {isDesktop ? (
              <>
                A Google Cloud OAuth client of type <span className="text-muted">Desktop app</span>, with the Gmail and Drive APIs enabled (
              </>
            ) : (
              <>
                A Google Cloud OAuth client of type <span className="text-muted">Web application</span> with <span className="font-mono text-muted">{location.origin}</span> as an authorized JavaScript
                origin, and the Gmail and Drive APIs enabled (
              </>
            )}
            <a className="underline underline-offset-2 hover:text-fg" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">
              credentials
            </a>
            ). Tokens last about an hour; sign in again when one expires.
          </>
        }
      >
        <div className="flex gap-2">
          <DraftInput className={cx(inputCls, "min-w-0 flex-1 font-mono text-[12px]")} value={go.clientId} onCommit={(v) => patch({ clientId: v.trim() })} placeholder="1234-abc.apps.googleusercontent.com" />
          <Button size="sm" variant="primary" onClick={signIn} disabled={busy || !go.clientId.trim() || (!go.gmail && !go.drive)}>
            {busy ? "Waiting…" : go.accessToken ? "Sign in again" : "Sign in with Google"}
          </Button>
        </div>
      </Field>
      {isDesktop && (
        <Field label="Client secret" hint="Shown next to the Client ID. Google's Desktop app clients need both to sign in.">
          <DraftInput className={cx(inputCls, "font-mono text-[12px]")} type="password" autoComplete="off" value={go.clientSecret ?? ""} onCommit={(v) => patch({ clientSecret: v.trim() })} placeholder="GOCSPX-…" />
        </Field>
      )}
      <Field label="…or paste an access token" hint="For example from the OAuth 2.0 Playground, with the Gmail/Drive scopes. Sent only to googleapis.com.">
        <DraftInput
          className={cx(inputCls, "font-mono text-[12.5px]")}
          type="password"
          autoComplete="off"
          value={go.via === "oauth" || go.via === "composio" ? "" : go.accessToken}
          onCommit={(v) => patch({ accessToken: v.trim(), expiresAt: undefined, email: undefined, scope: undefined, via: v.trim() ? "manual" : undefined })}
          placeholder={go.via === "oauth" || go.via === "composio" ? "Connected with 1-click sign-in" : "ya29.…"}
        />
      </Field>
      </Advanced>
      <div className="flex items-center justify-between gap-3">
        <Result r={result} />
        <Button size="sm" onClick={() => test()} disabled={!go.accessToken.trim()} className="ml-auto">
          Test connection
        </Button>
      </div>
    </Section>
  );
}

const googleScopes = (full?: boolean) => [...(full ? GOOGLE_FULL_SCOPES : GOOGLE_SAFE_SCOPES)];

/* ---------------- Notion, Linear, Discord (v7.7) ---------------- */

function NotionSection() {
  const no = useStore((s) => s.settings.connectors.notion);
  const update = useStore((s) => s.updateConnectors);
  const patch = (p: Partial<typeof no>) => update((c) => ({ ...c, notion: { ...c.notion, ...p } }));
  return (
    <Section
      title="Notion"
      desc="Search and read the pages you share with Spark, and (with permission) create new ones."
      on={no.enabled}
      onToggle={(v) => patch({ enabled: v })}
      badge={no.enabled && no.token && no.workspace ? <span className="text-[11.5px] font-normal text-ok">{no.workspace}</span> : undefined}
      action={<OneClick compact provider="notion" name="Notion" connected={linked(no)} />}
    >
      <OneClick provider="notion" name="Notion" connected={linked(no)} account={no.workspace} />
      <p className="text-[11.5px] text-faint">Notion asks which pages to share while you sign in; Spark sees only those.</p>
      <Advanced open={no.via !== "oauth" && !!no.token}>
        <Field label="Internal integration secret" hint="From notion.so/my-integrations; share the pages with the integration. Sent only to api.notion.com.">
          <DraftInput
            className={cx(inputCls, "font-mono text-[12.5px]")}
            type="password"
            autoComplete="off"
            value={no.via === "oauth" || no.via === "composio" ? "" : no.token}
            onCommit={(v) => patch({ token: v.trim(), via: v.trim() ? "manual" : undefined })}
            placeholder={no.via === "oauth" || no.via === "composio" ? "Connected with 1-click sign-in" : "ntn_…"}
          />
        </Field>
      </Advanced>
    </Section>
  );
}

function LinearSection() {
  const li = useStore((s) => s.settings.connectors.linear);
  const update = useStore((s) => s.updateConnectors);
  const patch = (p: Partial<typeof li>) => update((c) => ({ ...c, linear: { ...c.linear, ...p } }));
  return (
    <Section
      title="Linear"
      desc="List teams and issues, and (with permission) create issues."
      on={li.enabled}
      onToggle={(v) => patch({ enabled: v })}
      badge={li.enabled && li.token && li.account ? <span className="text-[11.5px] font-normal text-ok">{li.account}</span> : undefined}
      action={<OneClick compact provider="linear" name="Linear" connected={linked(li)} />}
    >
      <OneClick provider="linear" name="Linear" connected={linked(li)} account={li.account} />
      <Advanced open={li.via !== "oauth" && !!li.token}>
        <Field label="Personal API key" hint="Linear → Settings → Security & access → Personal API keys. Sent only to api.linear.app.">
          <DraftInput
            className={cx(inputCls, "font-mono text-[12.5px]")}
            type="password"
            autoComplete="off"
            value={li.via === "oauth" || li.via === "composio" ? "" : li.token}
            onCommit={(v) => patch({ token: v.trim(), via: v.trim() ? "manual" : undefined, expiresAt: undefined })}
            placeholder={li.via === "oauth" || li.via === "composio" ? "Connected with 1-click sign-in" : "lin_api_…"}
          />
        </Field>
      </Advanced>
    </Section>
  );
}

function DiscordSection() {
  const dc = useStore((s) => s.settings.connectors.discord);
  const update = useStore((s) => s.updateConnectors);
  const patch = (p: Partial<typeof dc>) => update((c) => ({ ...c, discord: { ...c.discord, ...p } }));
  return (
    <Section
      title="Discord"
      desc="See your servers and (always with permission) post to the channel you pick while connecting."
      on={dc.enabled}
      onToggle={(v) => patch({ enabled: v })}
      badge={dc.enabled && dc.webhookName ? <span className="text-[11.5px] font-normal text-ok">#{dc.webhookName}</span> : undefined}
      action={<OneClick compact provider="discord" name="Discord" connected={linked(dc)} />}
    >
      <OneClick provider="discord" name="Discord" connected={linked(dc)} account={dc.account ? `${dc.account}${dc.webhookName ? ` · #${dc.webhookName}` : ""}` : undefined} />
      {dc.via === "composio" && !dc.webhook && (
        <p className="text-[12px] text-faint">To let Spark post, add a channel webhook under Advanced (Channel settings → Integrations → Webhooks). Composio's Discord sign-in can read your servers but can't pick a channel.</p>
      )}
      <Advanced open={(dc.via !== "oauth" && !!dc.webhook) || dc.via === "composio"}>
        <Field label="Channel webhook URL" hint="Channel settings → Integrations → Webhooks → Copy URL. Messages are posted only there.">
          <DraftInput
            className={cx(inputCls, "font-mono text-[12px]")}
            type="password"
            autoComplete="off"
            value={dc.via === "oauth" ? "" : dc.webhook}
            onCommit={(v) => patch({ webhook: v.trim(), via: dc.via === "composio" ? "composio" : v.trim() ? "manual" : undefined, webhookName: undefined })}
            placeholder={dc.via === "oauth" ? "Connected with 1-click sign-in" : "https://discord.com/api/webhooks/…"}
          />
        </Field>
      </Advanced>
    </Section>
  );
}

/* ---------------- Supabase ---------------- */

function SupabaseSection() {
  const sb = useStore((s) => s.settings.connectors.supabase);
  const update = useStore((s) => s.updateConnectors);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const patch = (p: Partial<typeof sb>) => update((c) => ({ ...c, supabase: { ...c.supabase, ...p } }));
  const fn = sb.sqlFunction.trim() || "exec_sql";
  const test = async () => {
    setBusy(true);
    try {
      setResult({ ok: true, text: await testSupabase(sb, AbortSignal.timeout(15_000)) });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section
      title="Supabase"
      desc="List tables and query rows; with permission, insert/update/delete rows and run SQL."
      on={sb.enabled}
      onToggle={(v) => patch({ enabled: v })}
    >
      <Field label="Project URL">
        <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} value={sb.url} onCommit={(v) => patch({ url: v.trim() })} placeholder="https://abcd1234.supabase.co" />
      </Field>
      <Field
        label="API key"
        hint="The anon key respects your Row Level Security policies. A service_role key bypasses RLS — use it only for your own projects; it is sent only to your Supabase URL."
      >
        <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} type="password" autoComplete="off" value={sb.key} onCommit={(v) => patch({ key: v.trim() })} placeholder="eyJhbGciOi…" />
      </Field>
      <Field label="SQL function for supabase_run_sql" hint="PostgREST can't run raw SQL, so supabase_run_sql calls this function through RPC. Create it once with the SQL below.">
        <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} style={{ width: 220 }} value={sb.sqlFunction} onCommit={(v) => patch({ sqlFunction: v.replace(/[^\w]/g, "") })} placeholder="exec_sql" />
      </Field>
      <div>
        <button onClick={() => setShowSql((v) => !v)} className="flex items-center gap-1.5 text-[12px] text-muted hover:text-fg" aria-expanded={showSql}>
          <IconChevronDown size={11} className={cx("transition-transform", showSql && "rotate-180")} />
          SQL to create <span className="font-mono">{fn}</span>
        </button>
        {showSql && (
          <div className="relative mt-2">
            <pre className="max-h-56 overflow-auto rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">{SQL_FUNCTION_TEMPLATE(fn)}</pre>
            <button
              onClick={() => {
                void navigator.clipboard.writeText(SQL_FUNCTION_TEMPLATE(fn)).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }).catch(() => undefined);
              }}
              className="absolute right-2 top-2 rounded-md border border-line bg-panel px-2 py-0.5 text-[11px] text-muted hover:text-fg"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <Result r={result} />
        <Button size="sm" onClick={test} disabled={busy || !sb.url || !sb.key} className="ml-auto">
          {busy ? "Testing…" : "Test connection"}
        </Button>
      </div>
    </Section>
  );
}

/* ---------------- Local Bridge ---------------- */

export function BridgePill({ status, compact }: { status: BridgeStatus; compact?: boolean }) {
  const map: Record<BridgeStatus["state"], [string, string]> = {
    off: ["Off", "bg-dim"],
    checking: ["Checking…", "bg-warn pulse-dot"],
    online: ["Online", "bg-ok"],
    offline: ["Offline", "bg-bad"],
    unauthorized: ["Token rejected", "bg-bad"],
  };
  const [label, dot] = map[status.state];
  return (
    <span
      className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line bg-raised px-2 text-[11px] font-normal text-muted"
      title={status.error ?? (status.cwd ? `Working directory: ${status.cwd}` : undefined)}
    >
      <span className={cx("size-1.5 rounded-full", dot)} />
      {compact ? "Bridge" : "Local Bridge"} · {label}
    </span>
  );
}

function BridgeSection() {
  const cfg = useStore((s) => s.settings.connectors.bridge);
  const status = useStore((s) => s.bridge);
  const update = useStore((s) => s.updateConnectors);
  const refreshBridge = useStore((s) => s.refreshBridge);
  const patch = (p: Partial<typeof cfg>) => update((c) => ({ ...c, bridge: { ...c.bridge, ...p } }));
  const origin = typeof location !== "undefined" ? location.origin : "";
  const needsOrigin = origin && origin !== OFFICIAL_ORIGIN && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  if (isDesktop)
    return (
      <Section
        title="Local Bridge"
        desc="Built into Spark Studio: terminal commands, files anywhere on this computer, local MCP servers and Telegram. Nothing to set up."
        on={cfg.enabled}
        onToggle={(v) => {
          patch({ enabled: v });
          setTimeout(() => void refreshBridge(), 0);
        }}
        badge={cfg.enabled ? <BridgePill status={status} /> : undefined}
      >
        <div className={cx("text-[12px]", status.error ? "text-bad" : "text-faint")}>
          {status.state === "online" ? (
            <>
              Commands start in <span className="font-mono text-muted">{status.cwd}</span>, or in the folder connected to the session.
            </>
          ) : (
            (status.error ?? "Starting…")
          )}
        </div>
        <LocalMcpList servers={cfg.mcpServers} online={status.state === "online"} />
      </Section>
    );
  const cmd = `node packages/spark-bridge/index.js${needsOrigin ? ` --origin ${origin}` : ""}`;
  return (
    <Section
      title="Local Bridge"
      desc="An optional CLI on your own computer: real terminal commands, file access anywhere on disk, and local stdio MCP servers. Every action asks first."
      on={cfg.enabled}
      onToggle={(v) => {
        patch({ enabled: v });
        setTimeout(() => void refreshBridge(), 0);
      }}
      badge={cfg.enabled ? <BridgePill status={status} /> : undefined}
    >
      <ol className="list-decimal space-y-1.5 pl-5 text-[12.5px] text-muted">
        <li>
          In the Spark Studio repo, run <code className="rounded bg-bg px-1.5 py-0.5 font-mono text-[11.5px] text-fg">{cmd}</code> (Node 18+, no install needed).
        </li>
        <li>Paste the pairing token it prints below. It listens on 127.0.0.1 only.</li>
      </ol>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2">
        <Field label="Bridge URL">
          <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} value={cfg.url} onCommit={(v) => patch({ url: v.trim() })} placeholder={BRIDGE_DEFAULT_URL} />
        </Field>
        <Field label="Pairing token">
          <DraftInput className={cx(inputCls, "font-mono text-[12.5px]")} type="password" autoComplete="off" value={cfg.token} onCommit={(v) => patch({ token: v.trim() })} placeholder="from the CLI output" />
        </Field>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className={cx("text-[12px]", status.state === "online" ? "text-ok" : status.error ? "text-bad" : "text-faint")}>
          {status.state === "online"
            ? `Connected · ${status.platform ?? ""} · ${status.cwd ?? ""}`
            : status.error ?? "When the bridge is offline, Spark keeps using its browser sandbox."}
        </div>
        <Button size="sm" onClick={() => void refreshBridge()} disabled={!cfg.token.trim()}>
          <IconRefresh size={13} /> Check
        </Button>
      </div>
      <LocalMcpList servers={cfg.mcpServers} online={status.state === "online"} />
    </Section>
  );
}

function LocalMcpList({ servers, online }: { servers: LocalMcpConfig[]; online: boolean }) {
  const update = useStore((s) => s.updateConnectors);
  const refresh = useStore((s) => s.refreshLocalMcp);
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const patchList = (fn: (l: LocalMcpConfig[]) => LocalMcpConfig[]) => update((c) => ({ ...c, bridge: { ...c.bridge, mcpServers: fn(c.bridge.mcpServers) } }));
  const add = async () => {
    const parts = command.trim().match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
    if (!parts.length) return;
    const srv: LocalMcpConfig = { id: uid(), name: name.trim() || parts[parts.length - 1].replace(/"/g, "").split(/[\\/]/).pop()!, command: parts[0] ?? "", args: parts.slice(1).join(" "), enabled: true };
    patchList((l) => [...l, srv]);
    setName("");
    setCommand("");
    if (online) {
      setBusy(srv.id);
      await refresh(srv.id);
      setBusy(null);
    }
  };
  return (
    <div>
      <div className="mb-1 text-[12.5px] font-medium">Local MCP servers (stdio)</div>
      <div className="mb-2.5 text-[11.5px] text-faint">The bridge launches these on your machine and exposes their tools as local_… tools.</div>
      <div className="space-y-2">
        {servers.map((s) => (
          <div key={s.id} className="flex items-center gap-3 rounded-lg border border-line bg-bg/40 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px]">
                <span className={cx("size-1.5 flex-none rounded-full", s.lastError ? "bg-bad" : s.tools ? "bg-ok" : "bg-dim")} />
                <span className="truncate font-medium">{s.name}</span>
                {s.tools && <span className="text-[11px] text-faint">{s.tools.length} tools</span>}
              </div>
              <div className="truncate font-mono text-[11px] text-faint">
                {s.command} {s.args}
              </div>
              {s.lastError && <div className="text-[11.5px] text-bad">{s.lastError}</div>}
            </div>
            <button
              onClick={async () => {
                setBusy(s.id);
                await refresh(s.id);
                setBusy(null);
              }}
              disabled={!online || busy === s.id}
              className="text-dim hover:text-fg disabled:opacity-40"
              aria-label="Refresh tools"
              title={online ? "Start / refresh tools" : "The bridge is offline"}
            >
              <IconRefresh size={14} className={cx(busy === s.id && "animate-spin")} />
            </button>
            <Toggle checked={s.enabled} onChange={(v) => patchList((l) => l.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))} label={`Enable ${s.name}`} />
            <button onClick={() => patchList((l) => l.filter((x) => x.id !== s.id))} className="text-dim hover:text-bad" aria-label={`Remove ${s.name}`}>
              <IconTrash size={13} />
            </button>
          </div>
        ))}
        <div className="flex gap-2">
          <input className={cx(inputCls, "flex-none")} style={{ width: 128 }} placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <input
            className={cx(inputCls, "min-w-0 flex-1 font-mono text-[12px]")}
            placeholder="npx -y @modelcontextprotocol/server-filesystem ~/docs"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void add()}
          />
          <Button size="sm" onClick={add} disabled={!command.trim()}>
            <IconPlus size={13} /> Add
          </Button>
        </div>
      </div>
    </div>
  );
}

