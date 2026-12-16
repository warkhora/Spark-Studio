/* Desktop first launch for every account: theme → AI provider → folder & permissions → start.
   Shown until localStorage "spark_desktop_setup_complete" is set in that account's workspace. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Capability } from "@/core/agent/executor";
import { restoreBackup } from "@/core/backup";
import { weeklyOf, windowOf } from "@/core/budget";
import { desktop, isDesktop, type DesktopState } from "@/core/platform";
import { labelOf, PROVIDERS } from "@/core/providers";
import type { Mode, ProviderId } from "@/core/types";
import { useAccount } from "@/state/account";
import { SETUP_KEY, useStore, type PermLevel } from "@/state/store";
import { BrandLogo } from "./BrandLogo";
import { IconBot, IconChat, IconCheck, IconCode, IconFolder, IconKey, IconUsers } from "./icons";
import { Button, cx, inputCls, Segmented, Toggle } from "./primitives";
import { CliSetup } from "./settings/CliSetup";
import { LocalProviders } from "./settings/LocalModels";
import { BudgetPicker } from "./UsagePill";
import { ThemeStudio } from "./settings/ThemeStudio";
import { ThemeCards } from "./themes";

export function setupPending(): boolean {
  if (!isDesktop) return false;
  try {
    return !localStorage.getItem(SETUP_KEY);
  } catch {
    return false;
  }
}
/* The flag is per account: it lives in the signed-in account's own workspace (state/profiles),
   so every new account on this computer gets the onboarding. The account remembers it too. */
const markDone = () => {
  try {
    localStorage.setItem(SETUP_KEY, "true");
  } catch {
    /* optional */
  }
  if (useAccount.getState().status === "signedIn") void import("@/state/cloud").then((c) => c.markOnboarded()).catch(() => undefined);
};

const STEPS = ["Welcome", "Connect an AI provider", "Monthly budget", "Folder and permissions", "Ready to build"] as const;
const HEADINGS = ["Welcome. Pick a look.", "Connect your first AI provider", "How much API credit a month?", "Choose a folder and review permissions", "You're ready to build"];

export function SetupWizard({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const connected = useStore((s) => Object.values(s.settings.providers).some((p) => p?.validatedAt));
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    body.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  const finish = () => {
    markDone();
    onDone();
  };
  const last = step === STEPS.length - 1;

  return (
    <div className="app-bg fixed inset-0 z-[70] grid place-items-center p-6" role="dialog" aria-modal="true" aria-label="Set up Spark Studio">
      <div className="modal-panel relative flex h-[min(700px,100%)] w-full max-w-[980px] overflow-hidden rounded-[20px] border border-line-strong bg-panel">
        <aside className="hidden w-[252px] flex-none flex-col border-r border-line p-6 sm:flex">
          <BrandLogo variant="studio" size={56} className="-ml-2" />
          <div className="mt-2 text-[17px] font-semibold tracking-tight">Spark Studio</div>
          <ol className="mt-8 space-y-1">
            {STEPS.map((label, i) => (
              <li key={label}>
                <button
                  onClick={() => setStep(i)}
                  disabled={i > step}
                  aria-current={i === step ? "step" : undefined}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-[13px] transition-colors",
                    i === step ? "font-medium text-fg" : i < step ? "text-muted hover:bg-hover" : "text-faint"
                  )}
                >
                  <span
                    className={cx(
                      "grid size-6 flex-none place-items-center rounded-full border text-[11.5px] tabular-nums",
                      i === step ? "border-fg bg-fg text-bg" : i < step ? "border-line-strong text-fg" : "border-line-strong"
                    )}
                  >
                    {i < step ? <IconCheck size={12} strokeWidth={2.6} /> : i + 1}
                  </span>
                  {label}
                </button>
              </li>
            ))}
          </ol>
          <button onClick={finish} className="mt-auto self-start px-2 text-[12px] text-faint underline-offset-2 hover:text-fg hover:underline">
            Skip setup
          </button>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-8 py-8">
            <div key={step} className="tab-in">
              <h1 ref={heading} tabIndex={-1} className="text-[22px] font-semibold tracking-tight !outline-none">
                {HEADINGS[step]}
              </h1>
              {step === 0 && <ThemeStep />}
              {step === 1 && <ProviderStep />}
              {step === 2 && <BudgetStep />}
              {step === 3 && <WorkspaceStep />}
              {step === 4 && <ReadyStep onStart={finish} />}
            </div>
          </div>
          <footer className="flex flex-none items-center gap-3 border-t border-line px-8 py-4">
            {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
            <div className="flex-1" />
            {step === 1 && !connected && <span className="text-[12px] text-faint">You can add a key later in Settings.</span>}
            <Button variant="primary" onClick={() => (last ? finish() : setStep(step + 1))}>
              {last ? "Open Spark Studio" : step === 1 && !connected ? "Continue without a key" : "Continue"}
            </Button>
          </footer>
        </div>
      </div>
    </div>
  );
}

const Lead = ({ children }: { children: ReactNode }) => <p className="mt-2 max-w-[62ch] text-[13.5px] leading-relaxed text-muted">{children}</p>;

/* ---------------- 1 · theme ---------------- */

const LOOKS = {
  dark: { name: "Dark", bg: "#1e1e21", side: "#212124", card: "#2f2f35", line: "rgb(255 255 255 / .12)", fg: "#ececee" },
  light: { name: "Light", bg: "#f8f9fa", side: "#ffffff", card: "#e6e8ec", line: "#d8dce2", fg: "#111827" },
  custom: { name: "Custom", bg: "linear-gradient(135deg,#12355b,#1f6f78 55%,#8fc1a9)", side: "rgb(0 0 0 / .22)", card: "rgb(255 255 255 / .18)", line: "rgb(255 255 255 / .22)", fg: "#ffffff" },
} as const;
type Look = keyof typeof LOOKS;

function ThemeStep() {
  const theme = useStore((s) => s.settings.theme);
  const setTheme = useStore((s) => s.setTheme);
  const toast = useStore((s) => s.toast);
  const [making, setMaking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const current: Look = making || theme.startsWith("custom:") ? "custom" : theme === "light" ? "light" : "dark";

  const choose = (k: Look) => {
    setMaking(k === "custom");
    if (k === "light") setTheme("light");
    if (k === "dark" && (theme === "light" || theme.startsWith("custom:"))) setTheme("ash");
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      await restoreBackup(f);
      location.reload();
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  return (
    <>
      <Lead>Spark Studio runs on your computer. Your API keys, chats and files are stored here, not on our servers.</Lead>
      <div className="mt-3 text-[12.5px] text-muted">
        Used Spark Studio on the web before?{" "}
        <button className="font-medium text-fg underline underline-offset-2" onClick={() => file.current?.click()}>
          Import your backup file
        </button>{" "}
        to bring your keys and chats along.
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void importFile(f);
          }}
        />
      </div>
      <div className="mt-6 grid grid-cols-3 gap-3" role="radiogroup" aria-label="Theme">
        {(Object.keys(LOOKS) as Look[]).map((k) => {
          const c = LOOKS[k];
          const on = current === k;
          return (
            <button
              key={k}
              role="radio"
              aria-checked={on}
              onClick={() => choose(k)}
              className={cx("overflow-hidden rounded-xl border text-left transition-colors", on ? "border-fg/70" : "border-line-strong hover:border-tint/30")}
            >
              <div className="flex h-28" style={{ background: c.bg }} aria-hidden>
                <div className="w-1/4 space-y-1.5 p-2.5" style={{ background: c.side, borderRight: `1px solid ${c.line}` }}>
                  {[100, 70, 50].map((w) => (
                    <div key={w} className="h-1.5 rounded-full" style={{ width: `${w}%`, background: c.card }} />
                  ))}
                </div>
                <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                  <div className="ml-auto h-4 w-1/2 rounded-lg" style={{ background: c.card }} />
                  <div className="h-1.5 w-4/5 rounded-full opacity-70" style={{ background: c.fg }} />
                  <div className="h-1.5 w-3/5 rounded-full opacity-40" style={{ background: c.fg }} />
                  <div className="mt-auto h-5 rounded-lg" style={{ background: c.card, border: `1px solid ${c.line}` }} />
                </div>
              </div>
              <div className="flex items-center justify-between bg-panel px-3 py-2 text-[13px] font-medium">
                {c.name}
                {on && <IconCheck size={14} strokeWidth={2.4} />}
              </div>
            </button>
          );
        })}
      </div>
      {current === "custom" && (
        <div className="mt-5">
          <ThemeStudio />
        </div>
      )}
      {current === "dark" && (
        <div className="mt-5">
          <div className="mb-2 text-[12.5px] font-medium text-muted">All themes</div>
          <ThemeCards compact />
        </div>
      )}
    </>
  );
}

/* ---------------- 2 · provider ---------------- */

const STARTERS: { id: ProviderId; pitch: string; how: string }[] = [
  { id: "arena", pitch: "$50 in starter funds", how: "Sign in at arena.ai, open API keys, and create one." },
  { id: "gemini", pitch: "Free tier, no card needed", how: "Sign in with Google and press Create API key." },
  { id: "groq", pitch: "Free tier, very fast", how: "Create a free account, then press Create API Key." },
  { id: "openrouter", pitch: "Hundreds of models with one key", how: "Create a key, then add credit or use a free model." },
  { id: "anthropic", pitch: "Claude, straight from Anthropic", how: "Add credit to your account, then press Create Key." },
];

function ProviderStep() {
  const providers = useStore((s) => s.settings.providers);
  const setConfig = useStore((s) => s.setProviderConfig);
  const removeProvider = useStore((s) => s.removeProvider);
  const validate = useStore((s) => s.validateProvider);
  const update = useStore((s) => s.updateSettings);
  const [sel, setSel] = useState<ProviderId>("arena");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const info = STARTERS.find((s) => s.id === sel)!;
  const def = PROVIDERS[sel];
  const done = !!providers[sel]?.validatedAt;

  const pick = (id: ProviderId) => {
    if (busy) return;
    setSel(id);
    setKey("");
    setResult(null);
  };
  const connect = async () => {
    const k = key.trim();
    if (!k || busy) return;
    const prev = providers[sel];
    setBusy(true);
    setResult(null);
    setConfig(sel, { apiKey: k });
    const r = await validate(sel);
    setBusy(false);
    setResult({ ok: r.ok, text: r.message });
    if (r.ok) {
      update({ provider: sel });
      setKey("");
    } else if (!r.inconclusive) {
      // rejected by the provider: don't keep a key we know is bad
      if (prev) setConfig(sel, prev);
      else removeProvider(sel);
    }
  };

  return (
    <>
      <Lead>Spark Studio has no subscription. You bring your own API key and pay the AI provider directly for what you use. Not sure? Start with one of the first three.</Lead>
      <div className="mt-6 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="space-y-1.5" role="radiogroup" aria-label="Provider">
          {STARTERS.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={sel === s.id}
              onClick={() => pick(s.id)}
              className={cx(
                "flex w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors",
                sel === s.id ? "border-fg/60 bg-hover" : "border-line hover:border-line-strong hover:bg-hover/50"
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">{labelOf(s.id)}</span>
                <span className="block text-[12px] text-faint">{s.pitch}</span>
              </span>
              {providers[s.id]?.validatedAt && (
                <span className="flex items-center gap-1 text-[11.5px] text-ok">
                  <IconCheck size={13} strokeWidth={2.4} /> Connected
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-line p-5">
          <div className="text-[14px] font-medium">{done ? `${def.name} is connected` : `Connect ${def.name}`}</div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{info.how}</p>
          <a
            href={def.keyUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-line-strong px-3.5 text-[13px] font-medium hover:bg-hover"
          >
            Get a key from {def.keyUrl?.replace(/^https:\/\//, "").split("/")[0]}
          </a>
          <label className="mt-5 block">
            <span className="mb-1.5 block text-[12px] font-medium text-muted">Paste your key</span>
            <span className="relative block">
              <IconKey size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setResult(null);
                }}
                onKeyDown={(e) => e.key === "Enter" && void connect()}
                placeholder={done ? "Replace the saved key" : "API key"}
                className={cx(inputCls, "pl-9 font-mono text-[12.5px]")}
              />
            </span>
          </label>
          <Button variant="primary" className="mt-3 w-full" disabled={!key.trim() || busy} onClick={() => void connect()}>
            {busy ? "Testing the key…" : "Test and connect"}
          </Button>
          <div className={cx("mt-3 min-h-[18px] text-[12.5px]", result ? (result.ok ? "text-ok" : "text-bad") : "text-faint")} role="status">
            {result?.text ?? `Saved on this computer. Sent only to ${def.name}.`}
          </div>
        </div>
      </div>
      <section className="mt-7 border-t border-line pt-5" aria-labelledby="free-models">
        <h2 id="free-models" className="text-[14px] font-medium">
          Or start for free
        </h2>
        <p className="mt-1 max-w-[62ch] text-[12.5px] text-muted">Run open models on this computer with Ollama or LM Studio, or on a free Google Colab GPU. No key, no bill: Spark counts them at $0.</p>
        <div className="mt-3 max-w-[560px]">
          <LocalProviders compact />
        </div>
      </section>
    </>
  );
}

/* ---------------- 3 · budget ---------------- */

function BudgetStep() {
  const monthly = useStore((s) => s.settings.budget.monthly);
  const setBudget = useStore((s) => s.setBudget);
  return (
    <>
      <Lead>Pick the most you want to spend on AI requests in a month. Spark spreads it out: a weekly quota of the month ÷ 4.33, and a 12-hour quota of a seventh of that. When one is reached Spark pauses and asks, and you can always continue anyway. Change it any time in Settings, Usage & Budget.</Lead>
      <div className="mt-6">
        <BudgetPicker value={monthly} onChange={(v) => setBudget({ monthly: v })} />
      </div>
      {monthly != null && (
        <p className="mt-4 text-[13px] tabular-nums text-muted" role="status">
          {monthly === 0 ? (
            "Free plan: only free and local models run without asking."
          ) : (
            <>
              ${monthly.toLocaleString("en-US")} a month · <b className="font-medium text-fg">${weeklyOf(monthly).toFixed(2)}</b> a week · <b className="font-medium text-fg">${windowOf(monthly).toFixed(2)}</b> every 12 hours
            </>
          )}
        </p>
      )}
    </>
  );
}

/* ---------------- 4 · folder + permissions ---------------- */

const REVIEW: { cap: Capability; title: string; desc: string }[] = [
  { cap: "local_system", title: "Run terminal commands", desc: "And open or save files outside the folder you connected" },
  { cap: "overwrite", title: "Change your existing files", desc: "Creating new files never asks" },
  { cap: "delete", title: "Delete files or folders", desc: "From the folder you connected" },
  { cap: "web", title: "Search and read the web", desc: "Reads public pages; it can't sign in" },
  { cap: "email_send", title: "Send email", desc: "Only if you connect Gmail" },
];

function WorkspaceStep() {
  const perms = useStore((s) => s.settings.permissions);
  const setPermission = useStore((s) => s.setPermission);
  const [st, setSt] = useState<DesktopState | null>(null);
  useEffect(() => {
    void desktop?.state().then(setSt).catch(() => undefined);
  }, []);
  const folder = st?.projectsFolder;
  const chooseFolder = (which: "suggested" | "other") =>
    void desktop
      ?.chooseProjectsFolder(which)
      .then((next) => {
        setSt(next);
        void useStore.getState().refreshBridge();
      })
      .catch((e: unknown) => useStore.getState().toast(`Couldn't use that folder: ${(e as Error)?.message ?? e}`, "error"));

  return (
    <>
      <Lead>Terminal commands start in your projects folder. You can still connect any other folder to a chat.</Lead>
      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-line px-4 py-3.5">
        <IconFolder size={18} className={folder ? "text-ok" : "text-faint"} />
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-medium">{folder ? "Projects folder" : "Suggested projects folder"}</div>
          <div className="truncate font-mono text-[11.5px] text-faint" title={folder || st?.suggestedFolder}>
            {folder || st?.suggestedFolder || "…"}
          </div>
        </div>
        <Button size="sm" onClick={() => chooseFolder("other")}>
          Choose another…
        </Button>
        {!folder && (
          <Button size="sm" variant="primary" disabled={!st} onClick={() => chooseFolder("suggested")}>
            Use this folder
          </Button>
        )}
      </div>

      <h2 className="mt-7 text-[14px] font-medium">What agents may do</h2>
      <div className="mt-2 divide-y divide-line rounded-xl border border-line">
        {REVIEW.map((r) => (
          <div key={r.cap} className="flex items-center gap-4 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[13px]">{r.title}</div>
              <div className="text-[11.5px] text-faint">{r.desc}</div>
            </div>
            {r.cap === "email_send" ? (
              <span className="text-[12px] text-muted">Always asks</span>
            ) : (
              <Segmented<PermLevel>
                size="sm"
                value={perms[r.cap]}
                onChange={(v) => setPermission(r.cap, v)}
                options={[
                  { value: "ask", label: "Ask first" },
                  { value: "allow", label: "Allow" },
                ]}
              />
            )}
          </div>
        ))}
      </div>

      {st?.tray && (
        <>
          <h2 className="mt-7 text-[14px] font-medium">Background work</h2>
          <div className="mt-2 divide-y divide-line rounded-xl border border-line">
            <PrefRow
              title="Keep running when I close the window"
              desc="SparkBuddies and Telegram keep working from the system tray."
              checked={st.closeToTray}
              onChange={(v) => void desktop?.setPrefs({ closeToTray: v }).then(setSt)}
            />
            {st.canOpenAtLogin && (
              <PrefRow
                title="Start when I sign in to my computer"
                desc="Starts in the tray, so scheduled work doesn't wait for you."
                checked={st.openAtLogin}
                onChange={(v) => void desktop?.setPrefs({ openAtLogin: v }).then(setSt)}
              />
            )}
          </div>
        </>
      )}

      <h2 className="mb-2 mt-7 text-[14px] font-medium">Spark in your terminal</h2>
      <CliSetup />
    </>
  );
}

function PrefRow({ title, desc, checked, onChange }: { title: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{title}</div>
        <div className="text-[11.5px] text-faint">{desc}</div>
      </div>
      <Toggle checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

/* ---------------- 4 · ready ---------------- */

const START: { id: Mode | "buddy"; icon: typeof IconChat; title: string; desc: string }[] = [
  { id: "chat", icon: IconChat, title: "Chat", desc: "Ask questions and compare models" },
  { id: "code", icon: IconCode, title: "Code", desc: "Build an app with a live preview" },
  { id: "cowork", icon: IconUsers, title: "Cowork", desc: "Plan a big task and have it carried out" },
  { id: "buddy", icon: IconBot, title: "SparkBuddy", desc: "Set up an agent that works on a schedule" },
];

function ReadyStep({ onStart }: { onStart: () => void }) {
  const provider = useStore((s) => s.settings.provider);
  const cfg = useStore((s) => s.settings.providers[provider]);
  const bridge = useStore((s) => s.bridge.state);
  const setView = useStore((s) => s.setView);
  const newSession = useStore((s) => s.newSession);
  const [st, setSt] = useState<DesktopState | null>(null);
  useEffect(() => {
    void desktop?.state().then(setSt).catch(() => undefined);
  }, []);

  const rows: [string, string, boolean][] = [
    ["AI provider", cfg?.apiKey ? labelOf(provider, cfg) : "None yet. Add one in Settings.", !!cfg?.apiKey],
    ["Local Bridge", bridge === "online" ? "Running" : bridge === "off" ? "Off" : "Starting…", bridge === "online"],
    ["Projects folder", st?.projectsFolder || "Not set. Commands start in your home folder.", !!st?.projectsFolder],
  ];
  return (
    <>
      <dl className="mt-5 divide-y divide-line rounded-xl border border-line">
        {rows.map(([k, v, ok]) => (
          <div key={k} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className={cx("size-1.5 flex-none rounded-full", ok ? "bg-ok" : "bg-dim")} />
            <dt className="w-32 flex-none text-muted">{k}</dt>
            <dd className="min-w-0 truncate">{v}</dd>
          </div>
        ))}
      </dl>
      <h2 className="mt-7 text-[14px] font-medium">Where do you want to start?</h2>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {START.map((m) => (
          <button
            key={m.id}
            onClick={() => {
              if (m.id === "buddy") setView("buddy");
              else {
                setView("studio");
                newSession(m.id);
              }
              onStart();
            }}
            className="flex items-center gap-3 rounded-xl border border-line px-4 py-3 text-left transition-colors last:sm:col-span-2 hover:border-line-strong hover:bg-hover"
          >
            <m.icon size={18} className="flex-none text-muted" />
            <span>
              <span className="block text-[13.5px] font-medium">{m.title}</span>
              <span className="block text-[12px] text-faint">{m.desc}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
