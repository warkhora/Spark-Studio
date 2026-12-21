import { memo, useCallback, useEffect, useState } from "react";
import { EFFORT_LABEL, type Effort } from "@/core/effort";
import type { ValidationResult } from "@/core/llm/validate";
import { BUILTIN_ORDER, defOf, isProxyable, kindOf, labelOf, type ProviderKey } from "@/core/providers";
import { ALWAYS_ASK, CAPABILITY_LABEL, type Capability } from "@/core/agent/executor";
import { downloadBackup, restoreBackup } from "@/core/backup";
import { desktop, HERE, isDesktop, type DesktopState } from "@/core/platform";
import { signOut, useAccount } from "@/state/account";
import { SETUP_KEY, useSessionDisk, useStore, type DocPaper, type PermLevel, type ToolMode } from "@/state/store";
import { IconCheck, IconKey, IconPlus, IconTrash } from "./icons";
import { Button, cx, DraftInput, Field, inputCls, Modal, Segmented, Toggle } from "./primitives";
import { AboutTab } from "./settings/AboutTab";
import { AccountTab } from "./settings/AccountTab";
import { CliSetup } from "./settings/CliSetup";
import { CloudGpuDialog, LocalProviders } from "./settings/LocalModels";
import { ConnectorsTab } from "./settings/ConnectorsTab";
import { Row } from "./settings/parts";
import { RoutingTab } from "./settings/RoutingTab";
import { ACCEL, GhosthandTab } from "./settings/GhosthandTab";
import { ModsTab } from "./settings/ModsTab";
import { SkillsTab } from "./settings/SkillsTab";
import { TokensTab } from "./settings/TokensTab";
import { UsageTab } from "./settings/UsageTab";
import { Slider, ThemeStudio } from "./settings/ThemeStudio";
import type { MotionLevel } from "./motion";
import { ThemeCards } from "./themes";

export function SettingsModal() {
  const open = useStore((s) => s.modal === "settings");
  const tab = useStore((s) => s.settingsTab);
  const setModal = useStore((s) => s.setModal);
  const keysSynced = useAccount((s) => s.keys === "on");
  return (
    <Modal
      open={open}
      onClose={() => setModal(null)}
      title="Settings"
      subtitle={keysSynced ? "Keys are sent only to the provider you select, and synced encrypted with your passphrase." : `Keys are stored only ${HERE} and sent only to the provider you select.`}
      // ~25% larger than v2.2: rendered 960×700 (max 92vw × 88vh). The panel is laid out at
      // 873×636 and scaled ×1.1 (.settings-modal { zoom }), so type, padding and controls grow with it.
      panelClassName="settings-modal h-[min(636px,80vh)] max-w-[min(873px,83.6vw)]"
      bodyClassName="flex overflow-hidden"
    >
      <nav className="settings-nav w-[190px] flex-none overflow-y-auto border-r border-line p-2" aria-label="Settings sections">
        {(
          [
            ["account", "Account & sync"],
            ["providers", "Providers"],
            ["routing", "Models & Routing"],
            ["agent", "Agent & search"],
            ["ghosthand", "Ghosthand"],
            ["permissions", "Permissions"],
            ["connectors", "Connectors"],
            ["skills", "Skills & macros"],
            ["alerts", "Usage & Budget"],
            ["tokens", "Token & Context"],
            ["appearance", "Appearance"],
            ["mods", "Mods"],
            ...(isDesktop ? ([["desktop", "General"]] as const) : []),
            ["memory", "Memory"],
            ["data", "Data"],
            ["about", "About"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setModal("settings", id)}
            aria-current={tab === id ? "page" : undefined}
            className={cx(
              "flex h-8.5 w-full items-center justify-start whitespace-nowrap rounded-lg px-3 text-left text-[13px] transition-colors duration-200",
              tab === id ? "bg-hover text-fg" : "text-muted hover:bg-hover/50 hover:text-fg"
            )}
          >
            {label}
          </button>
        ))}
      </nav>
      {/* keyed by tab: each switch crossfades + slides the new section in */}
      <div key={tab} className="settings-body tab-in min-w-0 flex-1 overflow-y-auto">
        {tab === "account" && <AccountTab />}
        {tab === "providers" && <ProvidersTab />}
        {tab === "routing" && <RoutingTab />}
        {tab === "agent" && <AgentTab />}
        {tab === "ghosthand" && <GhosthandTab />}
        {tab === "permissions" && <PermissionsTab />}
        {tab === "connectors" && <ConnectorsTab />}
        {tab === "skills" && <SkillsTab />}
        {tab === "alerts" && <UsageTab />}
        {tab === "tokens" && <TokensTab />}
        {tab === "appearance" && <AppearanceTab />}
        {tab === "mods" && <ModsTab />}
        {tab === "desktop" && <DesktopTab />}
        {tab === "memory" && <MemoryTab />}
        {tab === "data" && <DataTab />}
        {tab === "about" && <AboutTab />}
      </div>
    </Modal>
  );
}

/* ---------------- providers ---------------- */

const FREE_PANE = "__free";

/** also the website chat's "Models & API keys" (src/site/ChatPage.tsx) */
export function ProvidersTab() {
  // narrow subscriptions: typing elsewhere in Settings doesn't re-render this list
  const providers = useStore((s) => s.settings.providers);
  const activeProvider = useStore((s) => s.settings.provider);
  const settings = { providers, provider: activeProvider };
  const addCustom = useStore((s) => s.addCustomProvider);
  const [sel, setSel] = useState<ProviderKey>(activeProvider);
  const onRemoved = useCallback(() => setSel(BUILTIN_ORDER[0]), []);
  const customKeys = Object.keys(settings.providers).filter((k) => k.startsWith("custom:"));
  const rows: ProviderKey[] = [...BUILTIN_ORDER, ...customKeys];
  // a removed preset may still be selected
  const current = sel === FREE_PANE ? FREE_PANE : rows.includes(sel) ? sel : BUILTIN_ORDER[0];

  return (
    <div className="flex h-full">
      <div className="flex w-56 flex-none flex-col overflow-y-auto border-r border-line p-2">
        <button
          onClick={() => setSel(FREE_PANE)}
          className={cx("mb-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left", current === FREE_PANE ? "bg-hover" : "hover:bg-hover/50")}
        >
          <span className="size-1.5 flex-none rounded-full bg-ok" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px]">Local & Cloud GPU</span>
            <span className="block text-[10.5px] text-faint">Ollama, LM Studio, Colab · $0</span>
          </span>
        </button>
        {rows.map((key) => {
          const cfg = settings.providers[key];
          const ready = kindOf(key) === "custom" ? !!cfg?.baseUrl : !!cfg?.apiKey;
          return (
            <button
              key={key}
              onClick={() => setSel(key)}
              className={cx("flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left", current === key ? "bg-hover" : "hover:bg-hover/50")}
            >
              <span className={cx("size-1.5 flex-none rounded-full", ready ? (cfg?.validatedAt ? "bg-ok" : "bg-warn") : "bg-dim")} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{labelOf(key, cfg)}</span>
                <span className="block text-[10.5px] text-faint">
                  {settings.provider === key ? "active" : cfg?.local ? (cfg.local === "colab" ? "Cloud GPU · $0" : "local · $0") : kindOf(key) === "custom" ? "OpenAI-compatible" : ""}
                </span>
              </span>
            </button>
          );
        })}
        <button
          onClick={() => setSel(addCustom())}
          className="mt-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2 text-left text-[12.5px] text-muted hover:text-fg hover:bg-hover/50"
        >
          <IconPlus size={14} /> Add custom endpoint
        </button>
      </div>
      {current === FREE_PANE ? (
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-6">
          <div>
            <h3 className="text-[15px] font-semibold">Local models & Cloud GPU</h3>
            <p className="mt-0.5 max-w-lg text-[12.5px] text-faint">Models on this computer, or on a free Google Colab GPU. Spark counts them at $0, so they never use your budget, and they keep working on the Free plan.</p>
          </div>
          <LocalProviders onConnected={(k) => setSel(k)} />
        </div>
      ) : (
        <ProviderDetail key={current} id={current} onRemoved={onRemoved} />
      )}
    </div>
  );
}

const ProviderDetail = memo(function ProviderDetail({ id, onRemoved }: { id: ProviderKey; onRemoved: () => void }) {
  const kind = kindOf(id);
  const def = defOf(id);
  const isCustom = kind === "custom";
  const cfg = useStore((s) => s.settings.providers[id]);
  const active = useStore((s) => s.settings.provider === id);
  const setProviderConfig = useStore((s) => s.setProviderConfig);
  const removeProvider = useStore((s) => s.removeProvider);
  const validateProvider = useStore((s) => s.validateProvider);
  const updateSettings = useStore((s) => s.updateSettings);
  const toast = useStore((s) => s.toast);

  const [name, setName] = useState(cfg?.name ?? "");
  const [key, setKey] = useState(cfg?.apiKey ?? "");
  const [baseUrl, setBaseUrl] = useState(cfg?.baseUrl ?? "");
  const [manual, setManual] = useState((cfg?.manualModels ?? []).join(", "));
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [gpu, setGpu] = useState(false);

  useEffect(() => setResult(null), [key, baseUrl]);

  const draft = () => ({
    apiKey: key.trim(),
    baseUrl: baseUrl.trim() || undefined,
    ...(isCustom ? { name: name.trim() || "Custom endpoint", manualModels: manual.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean) } : {}),
  });
  const canConnect = isCustom ? !!baseUrl.trim() : !!key.trim();

  const connect = async (skipValidation = false) => {
    if (!canConnect) return;
    const prev = cfg;
    setProviderConfig(id, draft());
    if (skipValidation) {
      updateSettings({ provider: id });
      toast(`${labelOf(id, { apiKey: "", name })} saved without validation.`, "info");
      return;
    }
    setBusy(true);
    const r = await validateProvider(id);
    setBusy(false);
    setResult(r);
    if (r.ok) {
      updateSettings({ provider: id });
      toast(`${labelOf(id, { apiKey: "", name })} connected`, "success");
    } else if (!r.inconclusive && !isCustom) {
      // rejected by the provider: don't keep a key we know is bad
      if (prev) setProviderConfig(id, prev);
      else removeProvider(id);
    }
  };

  return (
    <div className="min-w-0 flex-1 overflow-y-auto p-6 space-y-5">
      <div>
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-semibold">{labelOf(id, cfg)}</h3>
          {cfg?.validatedAt && <span className="rounded-full border border-ok/25 px-2 text-[10.5px] text-ok">connected</span>}
          {cfg?.local && <span className="rounded-full border border-ok/25 px-2 text-[10.5px] text-ok-fg">$0 · counted as free</span>}
        </div>
        <p className="mt-0.5 text-[12.5px] text-faint">{isCustom ? "Any endpoint that speaks the OpenAI /chat/completions API (Ollama, LM Studio, Together, DeepSeek, vLLM, a private proxy…)." : def.tagline}</p>
      </div>

      {cfg?.local === "colab" && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3.5 py-2.5 text-[12.5px] text-faint">
          <span>A new Colab session prints a new URL and token. Paste them here, or run the setup again.</span>
          <Button size="sm" variant="outline" onClick={() => setGpu(true)}>
            Colab setup
          </Button>
          <CloudGpuDialog open={gpu} onClose={() => setGpu(false)} />
        </div>
      )}

      {isCustom && (
        <Field label="Display name">
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setProviderConfig(id, { name: name.trim() || "Custom endpoint" })} placeholder="e.g. Local Ollama" className={inputCls} />
        </Field>
      )}

      {isCustom && (
        <Field label="Base URL" hint="Up to and including /v1, e.g. http://localhost:11434/v1 or https://api.together.xyz/v1">
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" className={cx(inputCls, "font-mono text-[12.5px]")} />
        </Field>
      )}

      <Field
        label={isCustom ? "API key (optional for local endpoints)" : "API key"}
        hint={
          <>
            Any non-empty key is accepted and checked by the provider itself
            {def.validation === "probe" ? " (minimal 1-token probe)" : " (GET /models)"}.
            {def.keyUrl && !isCustom && (
              <>
                {" "}
                <a className="underline underline-offset-2 hover:text-muted" href={def.keyUrl} target="_blank" rel="noopener noreferrer">
                  Get a key
                </a>
              </>
            )}
          </>
        }
      >
        <div className="flex gap-2">
          <div className="relative flex-1">
            <IconKey size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input
              type={show ? "text" : "password"}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={isCustom ? "Leave empty if not required" : "Paste your API key"}
              autoComplete="off"
              spellCheck={false}
              className={cx(inputCls, "pl-9 font-mono text-[12.5px]")}
              onKeyDown={(e) => e.key === "Enter" && void connect()}
            />
          </div>
          <Button variant="ghost" onClick={() => setShow((s) => !s)}>
            {show ? "Hide" : "Show"}
          </Button>
        </div>
      </Field>

      {!isCustom && (
        <Field
          label="Base URL override"
          hint={
            !isDesktop && isProxyable(kind) && !cfg?.direct && !baseUrl.trim()
              ? `Default: ${def.defaultBaseUrl} — routed through this site's /api/proxy/${kind} to avoid browser CORS errors.`
              : `Default: ${def.defaultBaseUrl}`
          }
        >
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={def.defaultBaseUrl} className={cx(inputCls, "font-mono text-[12.5px]")} />
        </Field>
      )}

      {isCustom && (
        <Field label="Model ID(s)" hint="Comma- or space-separated. Added to whatever “Fetch /models” discovers.">
          <div className="flex gap-2">
            <input
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onBlur={() => setProviderConfig(id, { manualModels: manual.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean) })}
              placeholder="llama3.3, qwen3-coder:30b"
              className={cx(inputCls, "font-mono text-[12.5px]")}
            />
            <Button variant="outline" disabled={!baseUrl.trim() || busy} onClick={() => void connect()}>
              {busy ? "Fetching…" : "Fetch /models"}
            </Button>
          </div>
        </Field>
      )}

      {isCustom && !isDesktop && (
        <ToggleRow
          title="Route via Vercel proxy"
          desc="For public endpoints that don't send browser CORS headers. The server can't reach localhost or private networks, so leave this off for local servers (Ollama / LM Studio need OLLAMA_ORIGINS or CORS enabled instead)."
          checked={!!cfg?.proxy}
          onChange={(v) => setProviderConfig(id, { ...draft(), proxy: v })}
        />
      )}

      {isProxyable(kind) && !isDesktop && (
        <ToggleRow
          title="Connect directly (skip proxy)"
          desc={`${def.name} blocks direct browser requests (CORS), so Spark relays them through its own server function. The key passes through and is never stored. Turn this on only if you host Spark somewhere without the proxy.`}
          checked={!!cfg?.direct}
          onChange={(v) => setProviderConfig(id, { direct: v })}
        />
      )}

      {kind === "arena" && (
        <ToggleRow
          title="Anthropic-compatible mode"
          desc={`Use ${(baseUrl || def.defaultBaseUrl).replace(/\/+$/, "")}/messages with x-api-key instead of /chat/completions.`}
          checked={!!cfg?.arenaAnthropic}
          onChange={(v) => setProviderConfig(id, { arenaAnthropic: v })}
        />
      )}

      {kind === "openrouter" && (
        <Field label="Provider-native search engine" hint="Used only when Settings → Agent & search is set to “Provider native”.">
          <Segmented
            value={cfg?.orSearch ?? "server-tools"}
            onChange={(v) => setProviderConfig(id, { orSearch: v })}
            options={[
              { value: "server-tools", label: "Server tools" },
              { value: "web-plugin", label: "Web plugin" },
            ]}
          />
        </Field>
      )}

      {result && (
        <div className={cx("rounded-lg border px-3 py-2 text-[12.5px]", result.ok ? "border-ok/25 text-ok-fg" : result.inconclusive ? "border-warn/25 text-warn-fg" : "border-bad/25 text-bad-fg")}>
          {result.ok && <IconCheck size={13} className="mr-1.5 inline" />}
          {result.message}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!canConnect || busy} onClick={() => void connect()}>
          {busy ? "Validating…" : cfg?.validatedAt ? "Re-validate" : "Validate & connect"}
        </Button>
        {(result?.inconclusive || def.validation === "probe" || isCustom) && canConnect && (
          <Button variant="outline" disabled={busy} onClick={() => void connect(true)}>
            Save without validating
          </Button>
        )}
        {cfg && (isCustom ? !!cfg.baseUrl : !!cfg.apiKey) && !active && (
          <Button variant="ghost" onClick={() => updateSettings({ provider: id })}>
            Use this provider
          </Button>
        )}
        {cfg && (
          <Button
            variant="danger"
            className="ml-auto"
            onClick={() => {
              removeProvider(id);
              if (active) updateSettings({ provider: "openrouter" });
              setKey("");
              setResult(null);
              if (isCustom) onRemoved();
            }}
          >
            <IconTrash size={13} /> {isCustom ? "Delete preset" : "Remove"}
          </Button>
        )}
      </div>

      {cfg?.models && cfg.models.length > 0 && (
        <div className="text-[12px] text-faint">
          {cfg.models.length} models discovered
          {cfg.livePrices && Object.keys(cfg.livePrices).length > 0 && ` · live pricing for ${Object.keys(cfg.livePrices).length}`}
          {cfg.reasoning && Object.keys(cfg.reasoning).length > 0 && ` · reasoning levels for ${Object.keys(cfg.reasoning).length}`}
          {def.pinned.length > 0 && ` · pinned: ${def.pinned.map((p) => p.label).join(", ")}`}
        </div>
      )}
    </div>
  );
});

function ToggleRow({ title, desc, checked, onChange }: { title: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-line px-4 py-3">
      <div>
        <div className="text-[13px]">{title}</div>
        <div className="text-[11.5px] text-faint">{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

/* ---------------- agent & search ---------------- */

function AgentTab() {
  const s = useStore((st) => st.settings);
  const update = useStore((st) => st.updateSettings);
  return (
    <div className="p-6 space-y-6">
      <Row title="Web access" desc="Lets the agent search the web and read pages in every mode. Also toggleable from the + menu in the prompt box.">
        <Toggle checked={s.webSearch} onChange={(v) => update({ webSearch: v })} label="Web access" />
      </Row>
      <Row
        title="Search engine"
        desc="Spark tools work with every provider and model (including text-tag fallback). Provider native uses the provider's built-in search, where it exists."
      >
        <Segmented
          value={s.searchMode}
          onChange={(v) => update({ searchMode: v })}
          options={[
            { value: "spark", label: "Spark tools" },
            { value: "provider", label: "Provider native" },
          ]}
        />
      </Row>
      {s.searchMode === "spark" && (
        <div className="rounded-xl border border-line px-4 py-3 text-[12px] text-faint">
          Spark web tools search with <span className="text-muted">LangSearch</span> on Spark's server, so you need no search key. If LangSearch is unavailable,
          search falls back to DuckDuckGo Instant Answers and Wikipedia. The agent can also read pages, inspect a site's design tokens and — on vision models — look at images.
        </div>
      )}
      <Row title="Default reasoning effort" desc="Used unless you pick a level in the prompt box. Clamped to the levels each model supports; Auto sends nothing (model default).">
        <Segmented<Effort>
          size="sm"
          value={s.effort}
          onChange={(v) => update({ effort: v })}
          options={(["auto", "none", "low", "medium", "high", "xhigh", "max"] as const).map((v) => ({ value: v, label: EFFORT_LABEL[v] }))}
        />
      </Row>
      <Row title="Tool calling" desc="Auto uses native function calling and falls back to text tags (<write>, <run>, <read>, <search>) for models without it — or when a provider rejects tools.">
        <Segmented<ToolMode>
          value={s.toolMode}
          onChange={(v) => update({ toolMode: v })}
          options={[
            { value: "auto", label: "Auto" },
            { value: "native", label: "Native" },
            { value: "text", label: "Text tags" },
          ]}
        />
      </Row>
      <Row title="Auto-accept file edits" desc="When off, every file write asks for approval. Deletions and destructive commands always ask.">
        <Toggle checked={s.autoApproveEdits} onChange={(v) => update({ autoApproveEdits: v })} label="Auto-accept edits" />
      </Row>
      <Row
        title="Check the work automatically"
        desc="When the agent has changed a website or app, Spark compiles and runs it in the sandbox. Build errors, runtime errors and console output go straight back to the agent to fix."
      >
        <Toggle checked={s.autoVerify} onChange={(v) => update({ autoVerify: v })} label="Check the work automatically" />
      </Row>
      <Row title="Sub-agent model" desc="Model id on the active provider used for delegate_task. Empty = same as the main model. (/compact always uses the active model.)">
        <DraftInput value={s.subagentModel} onCommit={(v) => update({ subagentModel: v.trim() })} placeholder="e.g. claude-haiku-5-5" className={cx(inputCls, "w-64 font-mono text-[12.5px]")} />
      </Row>
    </div>
  );
}

/* ---------------- local & sandbox permissions ---------------- */

const PERM_HINT: Record<Capability, string> = {
  delete: "delete_file, rm / mv in the sandbox shell — in the in-browser workspace or your connected folder. Ghosthand: deleting files in apps and File Explorer.",
  overwrite: "Replacing or editing a non-empty file in your connected local folder. New files are always fine.",
  run_code: "run_javascript in an isolated, opaque-origin sandbox (it can't read your keys or files).",
  web: "web_search, fetch_webpage, inspect_webpage_design, inspect_image_url.",
  clipboard: "copy_to_clipboard and download_file.",
  github_write: "github_create_branch, github_commit_files, github_create_pull_request.",
  database_write: "supabase_mutate_table and supabase_run_sql. Asked on every call while set to Ask.",
  mcp: "Remote MCP server tools that can change things (read-only tools never ask).",
  local_system: "Local Bridge: run_local_command, local file reads/writes, local MCP servers. Ghosthand: commands typed into a terminal, Run (Win+R) and programs it starts. Asked on every call while set to Ask.",
  email_send: "gmail_send_email. Asked on every call while set to Ask (drafts never ask).",
  drive_write: "gdrive_create_file.",
  workspace_write: "notion_create_page, linear_create_issue and discord_post_message (Discord asks on every call).",
  browser: "Asked once for each website and task. Passwords, codes and card numbers are never typed by Spark, and pages on this computer (localhost) never ask.",
  send_messages: "Ghosthand clicking Send, Reply or Post, or pressing Enter to send, in mail and chat apps. Asked on every call while set to Ask.",
  system_settings: "Ghosthand changing Windows Settings, Control Panel, the registry or other system tools. Asked on every call while set to Ask.",
  payments: "Ghosthand clicking Pay, Buy, Checkout, Place order, Subscribe or Transfer. Always asks, every time: this can't be set to Allowed.",
};

function PermissionsTab() {
  const perms = useStore((s) => s.settings.permissions);
  const setPermission = useStore((s) => s.setPermission);
  return (
    <div className="p-6">
      <p className="mb-5 text-[12.5px] text-faint">
        When something is set to <span className="text-muted">Ask</span>, the agent pauses and shows an inline card — <span className="text-muted">Accept (only for this prompt)</span>,{" "}
        <span className="text-muted">Accept (forever)</span> or <span className="text-muted">Deny</span> — and sends an OS notification if you're in another window.
      </p>
      <div className="space-y-5">
        {(Object.keys(CAPABILITY_LABEL) as Capability[]).map((cap) => (
          <Row key={cap} title={CAPABILITY_LABEL[cap]} desc={PERM_HINT[cap]}>
            <Segmented<PermLevel>
              size="sm"
              value={ALWAYS_ASK.includes(cap) ? "ask" : perms[cap]}
              onChange={(v) => setPermission(cap, v)}
              options={ALWAYS_ASK.includes(cap) ? [{ value: "ask", label: "Always ask" }] : [
                { value: "ask", label: "Ask" },
                { value: "allow", label: "Allowed" },
              ]}
            />
          </Row>
        ))}
      </div>
    </div>
  );
}

/* ---------------- appearance ---------------- */

function AppearanceTab() {
  const { liquidGlass: glass, motion, panelTransparency, glassBlur, refraction, refractionStrength, floatingSidebar, docPaper } = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  return (
    <div className="p-6 space-y-6">
      <div>
        <div className="mb-1 text-[13.5px] font-medium">Theme</div>
        <p className="mb-4 text-[12px] text-faint">Applies everywhere: sidebar, chat, composer, code blocks and dialogs. Also switchable from the sidebar.</p>
        <ThemeCards />
        <div className="mt-4">
          <ThemeStudio />
        </div>
      </div>
      <Row title="Spark Docs paper" desc="The page and the desk around it in Spark Docs, whatever the app's theme: crisp white paper in a dark app, or a dark page for late writing. Also switchable on the Docs toolbar.">
        <Segmented<DocPaper>
          value={docPaper}
          onChange={(v) => update({ docPaper: v })}
          options={[
            { value: "light", label: "Light paper" },
            { value: "dark", label: "Dark paper" },
          ]}
        />
      </Row>
      <Row title="Animations" desc="How much moves when you switch screens, open panels and dialogs. Reduced only fades; Off changes everything at once.">
        <Segmented<MotionLevel>
          value={motion}
          onChange={(v) => update({ motion: v })}
          options={[
            { value: "full", label: "Full Spring" },
            { value: "reduced", label: "Reduced" },
            { value: "off", label: "Off" },
          ]}
        />
      </Row>
      <Row
        title="Liquid Glass & Flowing Bubbles"
        desc="Translucent floating surfaces with a soft specular rim, gentle rounded message bubbles and frosted popovers. Turn off for clean, solid flat cards with no blur."
      >
        <Toggle checked={glass} onChange={(v) => update({ liquidGlass: v })} label="Liquid Glass & Flowing Bubbles" />
      </Row>
      <div className="-mt-3 border-b border-line pb-5">
        <Slider label="Panel Transparency" value={panelTransparency} min={0} max={100} suffix="%" onChange={(v) => update({ panelTransparency: v })} />
        <p className="mt-1.5 text-[12px] text-faint">At 0% frames and bubbles are solid black or white. At 100% they have no color of their own, and everything behind them shows through.</p>
        <Slider label="Glass Blur" value={glassBlur} min={2} max={24} suffix="px" disabled={!glass} onChange={(v) => update({ glassBlur: v })} />
      </div>
      <div className="border-b border-line pb-5 [&>div]:border-0 [&>div]:pb-0">
        <Row title="Liquid Glass Refraction" desc="Menus, notices and other glass bend what is behind them and catch light along their edges.">
          <Toggle checked={refraction} disabled={!glass} onChange={(v) => update({ refraction: v })} label="Liquid Glass Refraction" />
        </Row>
        <Slider label="Refraction strength" value={refractionStrength} min={0} max={100} suffix="%" disabled={!glass || !refraction} onChange={(v) => update({ refractionStrength: v })} />
      </div>
      <Row title="Floating Sidebar" desc="Lifts the sidebar off the window's edges, with rounded corners.">
        <Toggle checked={floatingSidebar} onChange={(v) => update({ floatingSidebar: v })} label="Floating Sidebar" />
      </Row>
    </div>
  );
}

/* ---------------- desktop app ---------------- */

function DesktopTab() {
  const [st, setSt] = useState<DesktopState | null>(null);
  useEffect(() => {
    void desktop?.state().then(setSt).catch(() => undefined);
  }, []);
  if (!st || !desktop) return null;
  const d = desktop;
  const apply = (p: Promise<DesktopState>) =>
    void p
      .then((next) => {
        setSt(next);
        void useStore.getState().refreshBridge();
      })
      .catch((e: unknown) => useStore.getState().toast(`That setting couldn't be changed: ${(e as Error)?.message ?? e}`, "error"));
  const mac = d.platform === "darwin";
  const shortcutLabel = (a: string) => a.replace(/CommandOrControl|CmdOrCtrl/g, mac ? "Cmd" : "Ctrl");
  return (
    <div className="p-6 space-y-6">
      {st.canOpenAtLogin && (
        <Row title="Launch at startup" desc="Spark Studio starts with your computer and waits in the system tray (the menu bar on a Mac), so the overlay shortcut, SparkBuddies and schedules are always ready.">
          <Toggle checked={st.openAtLogin} onChange={(v) => apply(d.setPrefs({ openAtLogin: v }))} label="Launch at startup" />
        </Row>
      )}
      {st.canOpenAtLogin && st.tray && st.openAtLogin && (
        <Row title="Start hidden" desc="After you sign in, Spark waits in the system tray instead of opening its window.">
          <Toggle checked={st.startHidden} onChange={(v) => apply(d.setPrefs({ startHidden: v }))} label="Start hidden" />
        </Row>
      )}
      <Row
        title="Spark Overlay"
        desc={`A Liquid Glass prompt over any app. Press ${shortcutLabel(st.overlayShortcut)} anywhere to open or close it; it works while Spark Studio is in the tray.${st.overlay && !st.overlayRegistered ? " Another app is using this shortcut right now: pick a different one." : ""}`}
      >
        <Toggle checked={st.overlay} onChange={(v) => apply(d.setPrefs({ overlay: v }))} label="Spark Overlay" />
      </Row>
      <div className={cx("space-y-6", !st.overlay && "pointer-events-none opacity-50")}>
        <Row title="Overlay shortcut" desc={`Like CommandOrControl+E (${mac ? "Cmd" : "Ctrl"}+E), Alt+Space or Ctrl+Shift+K. CommandOrControl is Cmd on a Mac and Ctrl elsewhere. Letter and number keys work the same on Norwegian, US and other layouts.`}>
          <div className="flex items-center gap-2">
            <DraftInput
              value={st.overlayShortcut}
              delay={600_000}
              onCommit={(v) => {
                const k = v.trim().replace(/\s*\+\s*/g, "+");
                if (!ACCEL.test(k)) return useStore.getState().toast(`“${v}” isn't a shortcut Spark can use. Use modifiers and one key, like CommandOrControl+E.`, "error");
                apply(d.setPrefs({ overlayShortcut: k }));
              }}
              className={cx(inputCls, "w-52 font-mono text-[12.5px]")}
            />
            {st.overlayShortcut !== "CommandOrControl+E" && <Button onClick={() => apply(d.setPrefs({ overlayShortcut: "CommandOrControl+E" }))}>Reset</Button>}
          </div>
        </Row>
        <Row title="Open it now" desc="The overlay opens on the screen your mouse is on, a third of the way down.">
          <Button onClick={() => void d.overlay?.toggle()}>Open the overlay</Button>
        </Row>
      </div>
      <CliSetup />
      {st.tray && (
        <Row title="Keep running when I close the window" desc="SparkBuddies, schedules and Telegram keep working from the system tray. Quit from the tray icon.">
          <Toggle checked={st.closeToTray} onChange={(v) => apply(d.setPrefs({ closeToTray: v }))} label="Keep running when I close the window" />
        </Row>
      )}
      {st.tray && (
        <Row title="Minimize to the tray" desc="The minimize button hides the window in the system tray instead of the taskbar.">
          <Toggle checked={st.minimizeToTray} onChange={(v) => apply(d.setPrefs({ minimizeToTray: v }))} label="Minimize to the tray" />
        </Row>
      )}
      <Row title="Projects folder" desc={st.projectsFolder || "Not set: terminal commands start in your home folder."}>
        <div className="flex gap-2">
          {st.projectsFolder && <Button onClick={() => void d.revealFolder(st.projectsFolder)}>Open</Button>}
          <Button onClick={() => apply(d.chooseProjectsFolder("other"))}>{st.projectsFolder ? "Change…" : "Choose…"}</Button>
        </div>
      </Row>
      <Row title="Guided setup" desc="Go through the first-launch steps again. Nothing is reset.">
        <Button
          onClick={() => {
            localStorage.removeItem(SETUP_KEY);
            location.reload();
          }}
        >
          Run setup again
        </Button>
      </Row>
      <p className="text-[12px] text-faint">Spark Studio {d.version}</p>
    </div>
  );
}

/* ---------------- memory ---------------- */

function MemoryTab() {
  const memory = useStore((s) => s.settings.memory);
  const enabled = useStore((s) => s.settings.crossSessionMemory);
  const forget = useStore((s) => s.forgetMemory);
  const update = useStore((s) => s.updateSettings);
  const [draft, setDraft] = useState("");
  const add = () => {
    if (!draft.trim()) return;
    update({ memory: [...memory, { id: Math.random().toString(36).slice(2), text: draft.trim().slice(0, 240), createdAt: Date.now() }] });
    setDraft("");
  };
  return (
    <div className="p-6">
      <Row
        title="Cross-session memory"
        desc="Off by default: every conversation is a blank slate. When on, Spark keeps a lightweight profile of your high-level preferences — coding style, tools, workflow habits — and shares it with new sessions. It never stores code, file contents or transcripts from other sessions."
      >
        <Toggle checked={enabled} onChange={(v) => update({ crossSessionMemory: v })} label="Cross-session memory" />
      </Row>
      <div className={cx("mt-5 transition-opacity duration-200", !enabled && "opacity-60")}>
        <div className="mb-1 text-[13.5px] font-medium">Preference profile</div>
        <p className="mb-4 text-[12px] text-faint">
          {enabled
            ? "Injected into every session's system prompt. The agent adds entries with the remember tool; entries that look like code or file contents are refused."
            : "Saved preferences are kept but not used, and the agent can't add new ones, while cross-session memory is off."}
        </p>
        <div className="mb-4 flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            placeholder="Add a preference, e.g. “Prefers TypeScript and pnpm”"
            maxLength={240}
            className={inputCls}
          />
          <Button onClick={add}>Add</Button>
        </div>
      </div>
      {memory.length === 0 ? (
        <div className="py-10 text-center text-[12.5px] text-faint">No saved preferences yet.</div>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {memory.map((m) => (
            <li key={m.id} className="group flex items-center gap-3 py-2.5">
              <span className="flex-1 text-[13px]">{m.text}</span>
              <span className="text-[11px] text-dim">{new Date(m.createdAt).toLocaleDateString()}</span>
              <button onClick={() => forget(m.id)} className="text-dim hover:text-bad" aria-label="Forget">
                <IconTrash size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- data ---------------- */

function DataTab() {
  const clearWorkspace = useStore((s) => s.clearWorkspace);
  const clearLedger = useStore((s) => s.clearLedger);
  const resetAll = useStore((s) => s.resetAll);
  const signedIn = useAccount((s) => !!s.user);
  const toast = useStore((s) => s.toast);
  const disk = useSessionDisk();
  const disconnect = useStore((s) => s.disconnectFolder);
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="p-6 space-y-6">
      <Row title="Local folder (this session)" desc={disk.connected ? `This session edits “${disk.name}” directly. Disconnecting keeps files on disk.` : "No folder connected to this session."}>
        <Button variant="outline" disabled={!disk.connected} onClick={disconnect}>
          Disconnect
        </Button>
      </Row>
      <Row title="Clear this session's workspace" desc="Removes this session's files from the browser. Other sessions and files already on disk are not touched.">
        <Button variant="outline" onClick={clearWorkspace}>
          Clear workspace
        </Button>
      </Row>
      <Row title="Back up" desc="Saves your chats, SparkBuddies, settings and API keys to a file. Anyone with the file can use your keys, so keep it private.">
        <Button variant="outline" onClick={downloadBackup}>
          Download backup
        </Button>
      </Row>
      <Row title="Restore a backup" desc="Replaces everything here with the contents of a backup file.">
        <label className="inline-flex h-8.5 cursor-pointer items-center rounded-lg border border-line-strong px-3.5 text-[13px] font-medium hover:bg-hover focus-within:border-tint/40">
          Choose file…
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                await restoreBackup(f);
                location.reload();
              } catch (err) {
                toast((err as Error).message, "error");
              }
            }}
          />
        </label>
      </Row>
      <Row title="Clear usage ledger" desc="Empties the list of tasks. The all-time totals in Usage & Budget stay.">
        <Button variant="outline" onClick={clearLedger}>
          Clear ledger
        </Button>
      </Row>
      <Row title="Reset Spark Studio" desc={`Deletes all keys, sessions, memory and settings stored ${HERE}${signedIn ? ", and signs you out. Your cloud copy stays in your account" : ""}.`}>
        {confirm ? (
          <Button variant="danger" onClick={() => void signOut(true).catch(() => undefined).finally(resetAll)}>
            Confirm reset
          </Button>
        ) : (
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Reset everything
          </Button>
        )}
      </Row>
    </div>
  );
}

