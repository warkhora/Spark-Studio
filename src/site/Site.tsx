/* sparkstudioai.vercel.app: the product website. The workspace itself is the desktop app. */

import { useEffect, useState, type ReactNode } from "react";
import { downloadBackup, hasWorkspaceData } from "@/core/backup";
import { IconChat, IconDownload, IconFolder, IconGlobe, IconKey, IconUser, IconX } from "@/ui/icons";
import { cx, Segmented } from "@/ui/primitives";
import { Browse } from "./Browse";
import { BuilderDemo } from "./Builder";
import { Catalog } from "./Catalog";
import { Logo, setSiteMode, useSiteMode } from "./common";
import { DownloadLink, DownloadPanel, DownloadProvider, InstallSteps, OS, REPO, ScrollCue, useHub } from "./downloads";
import { Market } from "./Market";
import { Mission } from "./Mission";
import { Persistent } from "./Persistent";
import { Connect } from "./Connect";
import { Showcase } from "./Showcase";
import { Ghost } from "./Ghost";
import { Overlay } from "./Overlay";
import { Quota } from "./Quota";
import { Suite } from "./Suite";
import { Terminal } from "./Terminal";
import { World } from "./World";

export function Site() {
  return (
    <DownloadProvider>
      <a href="#main" className="site-skip">
        Skip to content
      </a>
      <Nav />
      <main id="main">
        <MoveBanner />
        <Hero />
        <Showcase />
        <Connect />
        <Persistent />
        <Mission />
        <Overlay />
        <Ghost />
        <Quota />
        <Suite />
        <BuilderDemo />
        <Browse />
        <World />
        <Market />
        <Why />
        <MeetBuddy />
        <Terminal />
        <Catalog />
        <Guide />
      </main>
      <Footer />
    </DownloadProvider>
  );
}

/* ---------------- nav ---------------- */

const LINKS = [
  ["#modes", "Modes"],
  ["#connect", "7.8"],
  ["#suite", "Suite"],
  ["#builder", "Builder"],
  ["#browser", "Browser"],
  ["#sandbox", "3D"],
  ["#marketplace", "Mods & Marketplace"],
  ["#terminal", "Terminal"],
  ["#features", "Features"],
  ["#start", "Get started"],
] as const;

function Nav() {
  return (
    <header className="sticky top-3 z-30 px-3">
      <nav className="site-glass site-nav mx-auto flex h-[54px] max-w-[1180px] items-center gap-1 pl-4 pr-2" aria-label="Main">
        <a href="#main" className="flex items-center gap-2.5 text-[15.5px] font-semibold tracking-[-0.01em]">
          <Logo size={26} /> Spark Studio
        </a>
        <div className="ml-6 hidden items-center lg:flex">
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} className="rounded-full px-3 py-1.5 text-[14px] text-muted transition-colors hover:text-fg">
              {label}
            </a>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          <a href="/chat" className="inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-[14px] font-medium text-muted transition-colors hover:bg-tint/8 hover:text-fg" title="Spark Chat in your browser (sign in with your Spark account)">
            <IconChat size={15} /> Chat
          </a>
          <a href="#download" className="site-cta inline-flex h-10 items-center gap-2 !rounded-full px-4 text-[14px] font-medium">
            <IconDownload size={15} /> Download
          </a>
        </div>
      </nav>
    </header>
  );
}

function ThemeToggle() {
  const mode = useSiteMode();
  const next = mode === "dark" ? "light" : "dark";
  return (
    <button onClick={() => setSiteMode(next)} aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`} className="grid size-10 place-items-center rounded-full text-muted transition-colors hover:bg-tint/8 hover:text-fg">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {mode === "dark" ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1" />
          </>
        ) : (
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
        )}
      </svg>
    </button>
  );
}

/* ---------------- for people who used the web version ---------------- */

const MOVED_KEY = "spark.site.moveDismissed";

function MoveBanner() {
  const [show, setShow] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    try {
      setShow(!localStorage.getItem(MOVED_KEY) && hasWorkspaceData());
    } catch {
      /* storage blocked: nothing to move */
    }
  }, []);
  if (!show) return null;
  return (
    <div className="site-wrap pt-8">
      <div className="site-glass flex flex-wrap items-center gap-x-6 gap-y-3 py-4 pl-5 pr-3" role="region" aria-label="Move your workspace">
        <p className="min-w-[260px] flex-1 text-[14.5px] leading-relaxed">
          {saved ? (
            <>Backup saved. Install Spark Studio and choose the file during setup. It contains your API keys, so keep it private.</>
          ) : (
            <>
              <b className="font-semibold">Spark Studio is now a desktop app.</b> Your chats and keys are still saved in this browser. Download a backup to take them with you.
            </>
          )}
        </p>
        <button
          onClick={() => {
            downloadBackup();
            setSaved(true);
          }}
          className="inline-flex h-10 items-center gap-2 rounded-full border border-line-strong px-4 text-[14px] font-medium hover:bg-tint/8"
        >
          <IconDownload size={15} /> Download backup
        </button>
        <button
          aria-label="Hide this message"
          onClick={() => {
            localStorage.setItem(MOVED_KEY, "1");
            setShow(false);
          }}
          className="grid size-9 place-items-center rounded-full text-faint hover:bg-tint/8 hover:text-fg"
        >
          <IconX size={15} />
        </button>
      </div>
    </div>
  );
}

/* ---------------- hero ---------------- */

function Hero() {
  return (
    <section className="site-wrap grid items-end gap-x-16 gap-y-12 pb-20 pt-14 sm:pt-20 lg:grid-cols-[1.35fr_1fr]">
      <div>
        <a href="#connect" className="site-new mb-7 inline-flex items-center gap-2.5 rounded-full border border-line-strong py-1.5 pl-1.5 pr-4 text-[14px] text-muted transition-colors hover:text-fg">
          <span className="rounded-full bg-fg px-2.5 py-0.5 text-[12.5px] font-semibold text-bg">v7.8</span>
          Composio 1-Click Connectors, Faster Path Tracing & Free-Fly 3D Camera
        </a>
        <h1 className="site-h1">The AI workspace you own</h1>
        <p className="mt-7 max-w-[46ch] text-[19px] leading-[1.55] text-muted">
          Spark Studio is a free app for your computer. Connect your own AI keys, pay providers only for what you use, and let agents work with your real files. No subscription.
        </p>
        <div className="mt-7">
          <ScrollCue to="#modes">See it working</ScrollCue>
        </div>
      </div>
      <DownloadPanel />
    </section>
  );
}

/* ---------------- why ---------------- */

const REASONS: [string, string][] = [
  ["Your keys, your price", "Spark adds nothing on top. You pay Anthropic, Google or whoever you choose exactly what they charge, and you can see the cost of every prompt."],
  ["Every model, side by side", "Switch models in the middle of a conversation, or type /compare to put one question to two of them."],
  ["Your whole computer", "Agents can edit files, run commands and start local servers. They ask before running a command or leaving the folder you gave them."],
  ["A free account", "Sign in with Google or your email, and your setup is the same on every computer you use. Chats and files stay where they are."],
];

function Why() {
  return (
    <section id="why" className="site-section">
      <h2 className="site-h2 max-w-[15ch]">Your work stays on your computer</h2>
      <DataMap />
      <dl className="mt-20 grid gap-x-16 gap-y-10 sm:grid-cols-2">
        {REASONS.map(([t, d]) => (
          <div key={t}>
            <dt className="text-[19px] font-semibold tracking-[-0.01em]">{t}</dt>
            <dd className="mt-2 max-w-[48ch] text-[16px] leading-relaxed text-muted">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Where = "cloud" | "local";

/** what stays and what leaves, for an online or a local model */
function DataMap() {
  const [where, setWhere] = useState<Where>("cloud");
  const local = where === "local";
  const here: [typeof IconKey, string, string][] = [
    [IconKey, "API keys", "Sent only to the provider each one belongs to"],
    [IconChat, "Chats and memory", "Saved on your disk"],
    [IconFolder, "Files", "Opened only in folders you connect, or when you say yes"],
  ];
  return (
    <div className="mt-10">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-[15px] text-muted">Show what happens with</span>
        <Segmented<Where>
          value={where}
          onChange={setWhere}
          options={[
            { value: "cloud", label: "an online model" },
            { value: "local", label: "a model on your PC" },
          ]}
        />
      </div>
      <div className="mt-6 grid items-stretch lg:grid-cols-[1.1fr_120px_1fr]">
        <div className="site-glass p-6 sm:p-8">
          <div className="flex items-center gap-3 text-[18px] font-semibold">
            <Logo size={30} /> Your computer
          </div>
          <ul className="mt-6 space-y-4">
            {here.map(([Icon, t, d]) => (
              <li key={t} className="flex gap-3.5">
                <Icon size={18} className="mt-0.5 flex-none text-faint" />
                <span>
                  <span className="block text-[15.5px] font-medium">{t}</span>
                  <span className="block text-[14.5px] text-muted">{d}</span>
                </span>
              </li>
            ))}
            <li className={cx("flex gap-3.5 transition-opacity duration-300", !local && "opacity-0")} aria-hidden={!local}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="mt-0.5 flex-none text-faint" aria-hidden>
                <rect x="6" y="6" width="12" height="12" rx="2" />
                <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
              </svg>
              <span>
                <span className="block text-[15.5px] font-medium">The AI model</span>
                <span className="block text-[14.5px] text-muted">Through Ollama or LM Studio</span>
              </span>
            </li>
          </ul>
        </div>

        <div className="data-lines" data-local={local} aria-hidden>
          <i />
          <i />
        </div>

        <div className="grid gap-4">
          <div className={cx("rounded-[24px] border p-6 transition-opacity duration-300", local ? "border-dashed border-line-strong opacity-55" : "border-line-strong")}>
            <div className="text-[17px] font-semibold">The AI provider you pick</div>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">{local ? "Not used. Your prompts don't leave the computer." : "Gets your prompt, plus the files it needs to answer. It goes straight there, not through Spark."}</p>
          </div>
          <div className="rounded-[24px] border border-line-strong p-6">
            <div className="flex items-center gap-2.5 text-[17px] font-semibold">
              <IconGlobe size={17} className="text-faint" /> Spark's search server
            </div>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Gets the search words, and only when an agent looks something up on the web.</p>
          </div>
          <div className="rounded-[24px] border border-dashed border-line-strong p-6">
            <div className="flex items-center gap-2.5 text-[17px] font-semibold">
              <IconUser size={17} className="text-faint" /> Your Spark account
            </div>
            <p className="mt-2 text-[15px] leading-relaxed text-muted">Keeps your themes, SparkBuddies, skills and preferences the same on every computer. Not your chats or files, and not your keys unless you encrypt them with a passphrase.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- SparkBuddy ---------------- */

const DAY: { name: string; what: string; at: number[]; color: string }[] = [
  { name: "Morning brief", what: "Daily at 7:30", at: [7.5], color: "var(--c-chat)" },
  { name: "Inbox triage", what: "Every hour", at: Array.from({ length: 24 }, (_, i) => i), color: "var(--c-cowork)" },
  { name: "Repo watcher", what: "Every 6 hours", at: [0, 6, 12, 18], color: "var(--c-buddy)" },
];

const TRAITS: [string, ReactNode][] = [
  ["It remembers", "Each buddy keeps its own memory, separate from your chats and from other buddies."],
  ["It knows its limits", "You choose which apps, folders and skills each one may use. Sending an email always needs your yes."],
  ["It keeps going", "Close the window and it works on from the system tray, for as long as your computer is on."],
  ["It finds you", "Give it tasks and answer its questions from Telegram on your phone."],
];

function MeetBuddy() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const hour = now.getHours() + now.getMinutes() / 60;
  const pct = (h: number) => `${(h / 24) * 100}%`;
  return (
    <section id="sparkbuddy" className="site-section">
      <div className="flex flex-wrap items-center gap-5">
        <Logo variant="buddy" size={64} />
        <h2 className="site-h2">Meet SparkBuddy</h2>
      </div>
      <p className="mt-6 max-w-[54ch] text-[18px] leading-relaxed text-muted">A chat ends when you stop typing. A SparkBuddy is an agent with a job: give it a goal and a schedule, and it gets on with it.</p>

      <div className="site-glass mt-10 p-5 sm:p-8" role="img" aria-label="Example day: the morning brief runs at 7:30, inbox triage every hour, and the repo watcher every six hours.">
        <div className="buddy-day">
          {DAY.map((b) => (
            <div key={b.name} className="contents">
              <div className="py-3">
                <div className="text-[15px] font-medium leading-tight">{b.name}</div>
                <div className="text-[13px] text-faint">{b.what}</div>
              </div>
              <div className="buddy-row">
                {b.at.map((h) => (
                  <i key={h} style={{ left: pct(h + 0.5 / 24), background: b.color }} data-past={h <= hour} />
                ))}
              </div>
            </div>
          ))}
          <div />
          <div className="relative h-5 text-[12.5px] tabular-nums text-faint">
            {[0, 6, 12, 18].map((h) => (
              <span key={h} className="absolute" style={{ left: pct(h) }}>
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          <div className="buddy-now-layer">
            <div className="buddy-now" style={{ left: pct(hour) }}>
              <span>{now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            </div>
          </div>
        </div>
      </div>

      <dl className="mt-14 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
        {TRAITS.map(([t, d]) => (
          <div key={t}>
            <dt className="text-[17px] font-semibold">{t}</dt>
            <dd className="mt-1.5 text-[15px] leading-relaxed text-muted">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------------- guide ---------------- */

const KEYS: [name: string, note: string, url: string][] = [
  ["Google AI Studio", "Free tier", "https://aistudio.google.com/app/apikey"],
  ["Groq", "Free tier, very fast", "https://console.groq.com/keys"],
  ["Arena.ai", "Free to start", "https://arena.ai"],
  ["OpenRouter", "One key, hundreds of models", "https://openrouter.ai/keys"],
  ["Anthropic", "Claude models", "https://console.anthropic.com/settings/keys"],
];

function Guide() {
  return (
    <section id="start" className="site-section">
      <h2 className="site-h2">Get started</h2>
      <ol className="mt-12">
        <Step n={1} title="Install Spark Studio" id="install">
          <InstallSteps />
        </Step>
        <Step n={2} title="Add an API key">
          <p className="site-prose">
            An API key is a password that lets Spark Studio use an AI company's models on your behalf. The company bills you directly for what you use, and some let you start free. Make a key on one of these sites, then
            paste it into the setup screen.
          </p>
          <ul className="mt-5 max-w-[560px]">
            {KEYS.map(([name, note, url]) => (
              <li key={name} className="border-t border-line last:border-b">
                <a href={url} target="_blank" rel="noopener noreferrer" className="group flex items-baseline gap-4 py-3">
                  <span className="text-[15.5px] font-medium underline-offset-4 group-hover:underline">{name}</span>
                  <span className="ml-auto text-[14px] text-muted">{note}</span>
                </a>
              </li>
            ))}
          </ul>
        </Step>
        <Step n={3} title="Pick a mode, or make a SparkBuddy">
          <p className="site-prose">
            Use <b>Chat</b> for questions, <b>Code</b> to build something, and <b>Cowork</b> for bigger jobs it should plan first. If it should happen again and again, make a <b>SparkBuddy</b>.
          </p>
        </Step>
        <Step n={4} title="Connect your things">
          <p className="site-prose">
            Choose a folder to work in. Add GitHub, Gmail, Supabase or any MCP server under <b>Settings</b>, <b>Connectors</b>. Drop a <code>SKILL.md</code> into <code>.claude/skills/</code> to teach agents how you like things done.
          </p>
        </Step>
      </ol>
    </section>
  );
}

function Step({ n, title, id, children }: { n: number; title: string; id?: string; children: ReactNode }) {
  return (
    <li id={id} className="grid scroll-mt-28 gap-x-10 gap-y-4 border-t border-line py-10 md:grid-cols-[88px_minmax(0,5fr)_minmax(0,7fr)]">
      <span className="site-num" aria-hidden>
        {n}
      </span>
      <h3 className="site-h3 max-w-[14ch]">{title}</h3>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

/* ---------------- footer ---------------- */

function Footer() {
  const { os, openGuide } = useHub();
  const x = OS[os ?? "windows"];
  return (
    <footer className="mt-12 border-t border-line">
      <div className="site-wrap flex flex-wrap items-center gap-x-8 gap-y-4 py-10 text-[14.5px] text-muted">
        <span className="flex items-center gap-2.5 font-medium text-fg">
          <Logo size={24} /> Spark Studio
        </span>
        <span className="flex flex-wrap gap-x-6 gap-y-2 sm:ml-auto">
          <DownloadLink file={x.file} className="hover:text-fg">
            Download for {x.name}
          </DownloadLink>
          <a href="/chat" className="hover:text-fg">
            Spark Chat on the web
          </a>
          <button onClick={openGuide} className="hover:text-fg">
            Build it yourself
          </button>
          {REPO && (
            <a href={`https://github.com/${REPO}`} target="_blank" rel="noopener noreferrer" className="hover:text-fg">
              GitHub
            </a>
          )}
        </span>
      </div>
    </footer>
  );
}
