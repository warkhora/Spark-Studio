/* Per-SparkBuddy configuration drawer: identity & schedule, dedicated model,
   scoped connectors & skills, and its own permission rules. */

import { memo, useMemo, useState } from "react";
import { CAPABILITY_LABEL, type Capability } from "@/core/agent/executor";
import { EFFORT_LABEL, type Effort } from "@/core/effort";
import { kindOf, labelOf, modelListFor, formatModelDisplayName, type ProviderKey } from "@/core/providers";
import { discoverProject } from "@/core/skills/skills";
import { BUDDY_LOGO_ICON, BUDDY_SCHEDULE_MS, type BuddyConfig, type BuddyConnectorScope, type BuddyPerm, type BuddySchedule, type Session } from "@/core/types";
import { useStore } from "@/state/store";
import { BuddyAvatar } from "../BrandLogo";
import { Select } from "../pickers";
import { connectedProviders } from "../ComposerExtras";
import { IconX } from "../icons";
import { cx, DraftInput, DraftTextarea, Field, inputCls, Segmented, Toggle } from "../primitives";
import { SCHEDULE_LABEL } from "./common";
import { TeamTab } from "./TeamTab";

type Tab = "identity" | "team" | "model" | "tools" | "permissions";
/** "follow the global setting" in the dropdowns */
const GLOBAL = "__global__";
const ICONS = [BUDDY_LOGO_ICON, "🤖", "📬", "🔍", "📰", "🛠️", "🧑‍💻", "📈", "🗂️", "🧪", "🛡️", "✍️", "⚡"];

export const BuddyConfigPanel = memo(function BuddyConfigPanel({ session, onClose }: { session: Session; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(session.buddy!.team ? "team" : "identity");
  return (
    <aside className="buddy-config flex w-[360px] flex-none flex-col border-l border-line bg-panel" aria-label="SparkBuddy settings">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-line px-4">
        <span className="text-[13.5px] font-medium">Configure</span>
        <span className="truncate text-[12px] text-faint">{session.buddy!.name}</span>
        <button onClick={onClose} className="ml-auto grid size-7 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg" aria-label="Close settings">
          <IconX size={14} />
        </button>
      </header>
      <div className="flex-none border-b border-line px-3 py-2">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: "identity", label: "Identity" },
            ...(session.buddy!.team ? [{ value: "team" as const, label: "Team" }] : []),
            { value: "model", label: "Model" },
            { value: "tools", label: "Tools" },
            { value: "permissions", label: "Rules" },
          ]}
        />
      </div>
      <div key={tab} className="tab-in min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {tab === "identity" && <IdentityTab sid={session.id} b={session.buddy!} />}
        {tab === "team" && session.buddy!.team && <TeamTab sid={session.id} team={session.buddy!.team} />}
        {tab === "model" && <ModelTab sid={session.id} b={session.buddy!} />}
        {tab === "tools" && <ToolsTab session={session} />}
        {tab === "permissions" && <PermsTab sid={session.id} b={session.buddy!} />}
      </div>
    </aside>
  );
});

function IdentityTab({ sid, b }: { sid: string; b: BuddyConfig }) {
  const update = useStore((s) => s.updateBuddy);
  const patch = (p: Partial<BuddyConfig>) => update(sid, p);
  return (
    <div className="space-y-4">
      <Field label="Icon">
        <div className="flex flex-wrap gap-1.5">
          {ICONS.map((ic) => (
            <button
              key={ic}
              onClick={() => patch({ icon: ic })}
              className={cx("grid size-8 place-items-center rounded-lg border text-[16px]", b.icon === ic ? "border-tint/50 bg-hover" : "border-line hover:bg-hover")}
              aria-label={ic === BUDDY_LOGO_ICON ? "SparkBuddy logo" : `Icon ${ic}`}
              aria-pressed={b.icon === ic}
            >
              <BuddyAvatar icon={ic} size={18} />
            </button>
          ))}
        </div>
      </Field>
      <Field label="Name">
        <DraftInput className={inputCls} value={b.name} onCommit={(v) => patch({ name: v.trim().slice(0, 48) || "SparkBuddy" })} />
      </Field>
      <Field label="Mission / system instructions" hint="What this buddy is for. It's given to the model on every run.">
        <DraftTextarea
          className="min-h-[140px] w-full resize-y rounded-lg border border-line-strong bg-bg px-3 py-2 text-[12.5px] leading-relaxed text-fg outline-none focus:border-tint/30"
          value={b.mission}
          onCommit={(v) => patch({ mission: v })}
          placeholder="e.g. Triage my inbox every hour and draft replies — never send without asking."
        />
      </Field>
      <Field label="Schedule" hint={b.schedule === "manual" ? "Runs only when you start it (or from Telegram)." : "Runs on its own while a Spark Studio tab is open; the Local Bridge queues missed runs."}>
        <Select
          ariaLabel="Schedule"
          value={b.schedule}
          onChange={(v) => patch({ schedule: v })}
          options={(Object.keys(BUDDY_SCHEDULE_MS) as BuddySchedule[]).map((k) => ({ value: k, label: SCHEDULE_LABEL[k] }))}
        />
      </Field>
      {b.schedule !== "manual" && (
        <Field label="Scheduled task" hint="What each scheduled run is asked to do (defaults to the mission).">
          <DraftTextarea
            className="min-h-[70px] w-full resize-y rounded-lg border border-line-strong bg-bg px-3 py-2 text-[12.5px] leading-relaxed text-fg outline-none focus:border-tint/30"
            value={b.scheduledTask}
            onCommit={(v) => patch({ scheduledTask: v })}
            placeholder="Check for new work since your last run."
          />
        </Field>
      )}
      <Field label="Step budget per run" hint="Upper bound on model turns in one autonomous run (8–120).">
        <DraftInput
          className={inputCls}
          style={{ width: 96 }}
          inputMode="numeric"
          value={String(b.maxSteps)}
          onCommit={(v) => patch({ maxSteps: Math.max(8, Math.min(120, Math.round(Number(v)) || 40)) })}
        />
      </Field>
      <ToggleLine title="Paused" desc="Skips schedules and Telegram tasks until resumed." checked={b.paused} onChange={(v) => patch({ paused: v })} />
      <ToggleLine title="Mirror to Telegram" desc="Send status updates and permission requests to your phone (SparkBuddy → Remote Control)." checked={b.remote} onChange={(v) => patch({ remote: v })} />
    </div>
  );
}

function ToggleLine({ title, desc, checked, onChange }: { title: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start justify-between gap-3 rounded-xl border border-line px-3.5 py-2.5">
      <span>
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block text-[11.5px] text-faint">{desc}</span>
      </span>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </label>
  );
}

function ModelTab({ sid, b }: { sid: string; b: BuddyConfig }) {
  const update = useStore((s) => s.updateBuddy);
  const providers = useStore((s) => s.settings.providers);
  const globalProvider = useStore((s) => s.settings.provider);
  const models = useStore((s) => s.settings.models);
  const list = connectedProviders(providers);
  const prov = (b.provider as ProviderKey | undefined) ?? "";
  const options = useMemo(() => (prov ? modelListFor(kindOf(prov), providers[prov]) : []), [prov, providers]);
  return (
    <div className="space-y-4">
      <Field label="Provider" hint={`“Use global” follows the composer's choice (now ${labelOf(globalProvider, providers[globalProvider])}).`}>
        <Select
          ariaLabel="Provider"
          value={prov || GLOBAL}
          onChange={(v) => {
            const p = v === GLOBAL ? undefined : v;
            update(sid, { provider: p, model: p ? models[p] || undefined : undefined });
          }}
          options={[{ value: GLOBAL, label: "Use global", hint: labelOf(globalProvider, providers[globalProvider]) }, ...list.map((k) => ({ value: k, label: labelOf(k, providers[k]) }))]}
        />
      </Field>
      {prov && (
        <Field label="Model" hint={options.length ? `${options.length} models known for this provider — type to filter, or paste any model id.` : "Paste a model id."}>
          <Select
            ariaLabel="Model"
            searchable
            allowCustom
            customLabel={(v) => `Use model id “${v}”`}
            placeholder={models[prov] ? `Default (${formatModelDisplayName(models[prov])})` : "Choose a model"}
            value={b.model ?? ""}
            onChange={(v) => update(sid, { model: v.trim() || undefined })}
            options={options.slice(0, 400).map((m) => ({ value: m.id, label: m.label, text: `${m.label} ${m.id}`, hint: m.id }))}
            footer={
              b.model ? (
                <button type="button" onClick={() => update(sid, { model: undefined })} className="w-full px-3 py-2 text-left text-[12px] text-faint hover:text-muted">
                  Reset to the provider default
                </button>
              ) : undefined
            }
          />
        </Field>
      )}
      <Field label="Reasoning effort" hint="Applied when the model supports it.">
        <Select
          ariaLabel="Reasoning effort"
          value={b.effort ?? GLOBAL}
          onChange={(v) => update(sid, { effort: v === GLOBAL ? undefined : (v as Effort) })}
          options={[{ value: GLOBAL, label: "Use global" }, ...(Object.keys(EFFORT_LABEL) as Effort[]).map((k) => ({ value: k, label: EFFORT_LABEL[k] }))]}
        />
      </Field>
      <div className="rounded-xl border border-line px-3.5 py-2.5 text-[12px] text-faint">
        Runs with <span className="text-muted">{prov ? labelOf(prov, providers[prov]) : labelOf(globalProvider, providers[globalProvider])}</span> ·{" "}
        <span className="font-mono text-muted">{formatModelDisplayName(b.model || (prov ? models[prov] ?? "" : models[globalProvider] ?? "")) || "default model"}</span>. Tip: a fast, cheap model is plenty for triage; use a
        flagship model for coding.
      </div>
    </div>
  );
}

const CONNECTOR_ROWS: { key: keyof BuddyConnectorScope; title: string }[] = [
  { key: "web", title: "Web research (web_search, fetch_webpage, inspect_webpage_design)" },
  { key: "google", title: "Gmail & Google Drive" },
  { key: "github", title: "GitHub" },
  { key: "supabase", title: "Supabase" },
  { key: "mcp", title: "Remote MCP servers" },
  { key: "bridge", title: "Local Bridge (run_local_command, local files, local MCP servers)" },
];

function ToolsTab({ session }: { session: Session }) {
  const update = useStore((s) => s.updateBuddy);
  const conn = useStore((s) => s.settings.connectors);
  const webOn = useStore((s) => s.settings.webSearch);
  const globalSkills = useStore((s) => s.settings.skills);
  const files = useStore((s) => s.files);
  const b = session.buddy!;
  const configured: Record<keyof BuddyConnectorScope, boolean> = {
    web: webOn,
    google: conn.google.enabled && !!conn.google.accessToken,
    github: conn.github.enabled && !!conn.github.token,
    supabase: conn.supabase.enabled && !!conn.supabase.url,
    mcp: conn.mcp.some((m) => m.enabled),
    bridge: conn.bridge.enabled,
  };
  const skills = useMemo(() => {
    const project = discoverProject(files).skills;
    const names = new Set(project.map((s) => s.name));
    return [...project, ...globalSkills.filter((s) => s.enabled && !names.has(s.name))];
  }, [files, globalSkills]);
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1 text-[12.5px] font-medium">Connectors</div>
        <p className="mb-2 text-[11.5px] text-faint">Planning tools (create_plan, update_task_status) are always on. Connectors must also be set up in Settings → Connectors.</p>
        <div className="space-y-1.5">
          {CONNECTOR_ROWS.map((r) => (
            <label key={r.key} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
              <span className="min-w-0">
                <span className="block text-[12.5px]">{r.title}</span>
                <span className={cx("block text-[10.5px]", configured[r.key] ? "text-ok" : "text-dim")}>{configured[r.key] ? "set up" : "not set up in Settings"}</span>
              </span>
              <Toggle checked={b.connectors[r.key]} onChange={(v) => update(session.id, { connectors: { ...b.connectors, [r.key]: v } })} label={r.title} />
            </label>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-[12.5px] font-medium">Skills</div>
        {skills.length === 0 ? (
          <p className="text-[11.5px] text-faint">No skills yet — add some in Settings → Skills.</p>
        ) : (
          <div className="space-y-1.5">
            {skills.map((s) => {
              const on = !b.disabledSkills.includes(s.name);
              return (
                <label key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-mono text-[12px]">/{s.name}</span>
                    <span className="block truncate text-[10.5px] text-faint">{s.description || "(no description)"}</span>
                  </span>
                  <Toggle
                    checked={on}
                    onChange={(v) => update(session.id, { disabledSkills: v ? b.disabledSkills.filter((n) => n !== s.name) : [...b.disabledSkills, s.name] })}
                    label={`Skill ${s.name}`}
                  />
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function PermsTab({ sid, b }: { sid: string; b: BuddyConfig }) {
  const update = useStore((s) => s.updateBuddy);
  const global = useStore((s) => s.settings.permissions);
  return (
    <div className="space-y-2">
      <p className="mb-2 text-[11.5px] text-faint">
        This buddy's own rules. <span className="text-muted">Inherit</span> follows Settings → Permissions; <span className="text-muted">Ask</span> always asks (even if allowed globally);{" "}
        <span className="text-muted">Deny</span> blocks it outright.
      </p>
      {(Object.keys(CAPABILITY_LABEL) as Capability[]).map((cap) => {
        const v: BuddyPerm = b.permissions[cap] ?? "inherit";
        return (
          <div key={cap} className="rounded-lg border border-line px-3 py-2">
            <div className="mb-1.5 text-[12px]">{CAPABILITY_LABEL[cap]}</div>
            <div className="flex items-center gap-2">
              <Segmented<BuddyPerm>
                value={v}
                onChange={(nv) => update(sid, { permissions: { ...b.permissions, [cap]: nv } })}
                options={[
                  { value: "inherit", label: "Inherit" },
                  { value: "ask", label: "Ask" },
                  { value: "allow", label: "Allow" },
                  { value: "deny", label: "Deny" },
                ]}
              />
              {v === "inherit" && <span className="text-[10.5px] text-dim">global: {global[cap]}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
