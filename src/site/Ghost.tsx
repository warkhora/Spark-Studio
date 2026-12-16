/* New in 7.2: Ghosthand, an agent that works your computer, and 3-tier model routing. */

const NEW: [string, string][] = [
  ["Ghosthand, in every message box", "Turn on the ghost button in Chat, Code, Cowork or SparkBuddy and Spark works your Windows apps for you: it reads each window through UI Automation and sends clicks, typing and shortcuts in fast batches, falling back to a screenshot only when it has to."],
  ["A floating HUD that keeps you in charge", "A small glass pill above the taskbar shows what Ghosthand is doing, even with Spark minimized. Press Esc twice, or Stop, to end it at once. Deleting files, sending messages, changing settings, paying or running commands pause for your Accept or Deny."],
  ["Talk to it", "Hold your hotkey (Alt+Space unless you pick another), say what you need, and Ghosthand starts. Speech goes to a local Whisper server or your own Groq, OpenAI or Gemini key."],
  ["3-tier model routing", "A planner model drafts the plan, a coding model builds it, and a fast model handles searches, UI steps, grammar checks and email triage. Auto-Optimize picks the three for you and saves about half your quota."],
];

const RELEASES: [string, string][] = [
  ["7.2", "Ghosthand OS agent with a floating HUD and voice, 3-tier model routing, A4 pages and a light or dark paper in Spark Docs, a softer Light theme, one-color custom themes, no duplicate themes."],
  ["7.1", "Smart quotas with pace lines, local models through Ollama and LM Studio, and a free Cloud GPU."],
  ["7.0", "The Spark Cowork Suite: Docs, Slides, Sheets, Motion, SpeedMail and Canvas sharing one co-creator."],
];

const TIERS = [
  { name: "Planner", model: "Opus-class", note: "Plans the work", color: "#a78bfa" },
  { name: "Builder", model: "Sonnet-class", note: "Writes the code", color: "#4f9dff" },
  { name: "Fast", model: "Haiku or local", note: "Clicks, searches, triage", color: "#34d399" },
];

/** a still of the HUD asking before a sensitive step, and the three routing tiers */
function Still() {
  return (
    <div className="space-y-5">
      <div className="ghost-demo rounded-2xl border border-line-strong p-5" aria-label="Example: the Ghosthand HUD paused before sending an email, with Accept and Deny buttons">
        <div className="flex items-center gap-3">
          <span className="ghost-orb" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="text-[14.5px] font-semibold">Ghosthand is waiting for you</div>
            <div className="truncate text-[13.5px] text-muted">Send the email "Q3 numbers" to the finance team</div>
          </div>
        </div>
        <div className="mt-4 flex gap-2.5">
          <span className="flex-1 rounded-lg bg-fg py-2 text-center text-[13.5px] font-semibold text-bg">Accept</span>
          <span className="flex-1 rounded-lg border border-line-strong py-2 text-center text-[13.5px] font-medium">Deny</span>
        </div>
        <p className="mt-3 text-[12.5px] text-faint">Press Esc twice to stop Ghosthand at any time.</p>
      </div>
      <div className="grid grid-cols-3 gap-2.5" aria-label="The three routing tiers">
        {TIERS.map((t) => (
          <div key={t.name} className="rounded-xl border border-line-strong p-3.5">
            <span className="block h-1.5 w-8 rounded-full" style={{ background: t.color }} />
            <div className="mt-3 text-[14.5px] font-semibold">{t.name}</div>
            <div className="text-[13px] text-muted">{t.model}</div>
            <div className="mt-1.5 text-[12.5px] leading-snug text-faint">{t.note}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Ghost() {
  return (
    <section id="ghosthand" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">An agent with a hand on your computer</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.2 brings Ghosthand, an agent that works the apps on your Windows PC while you watch, and routes every request to the model it needs.</p>
      <div className="mt-14 grid items-start gap-x-16 gap-y-12 lg:grid-cols-[1fr_minmax(0,440px)]">
        <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
          {NEW.map(([t, d]) => (
            <div key={t}>
              <dt className="text-[17px] font-semibold">{t}</dt>
              <dd className="mt-1.5 text-[15.5px] leading-relaxed text-muted">{d}</dd>
            </div>
          ))}
        </dl>
        <Still />
      </div>
      <div className="mt-16 border-t border-line-strong pt-8">
        <h3 className="text-[15px] font-semibold uppercase tracking-[0.08em] text-faint">Release notes</h3>
        <dl className="mt-5 grid gap-y-4">
          {RELEASES.map(([v, d]) => (
            <div key={v} className="grid gap-x-6 sm:grid-cols-[64px_1fr]">
              <dt className="text-[15.5px] font-semibold tabular-nums">v{v}</dt>
              <dd className="text-[15.5px] leading-relaxed text-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
