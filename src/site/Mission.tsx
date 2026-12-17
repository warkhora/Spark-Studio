/* New in 7.5: Mission Control, goal loops, worktrees, the Token Doctor and Mobile Remote. */

const NEW: [string, string][] = [
  ["Goal mode", "Turn on Goal, say what has to be true (“npm test passes”, “the page loads with no console errors”) and pick how many passes. After every pass the fast model checks the evidence, and Spark keeps going until the goal is met, the pass limit is reached or your budget says stop."],
  ["Clear context & build", "Approve a plan and build it with a fresh context: the long planning conversation is dropped and the build starts from your request and the approved plan alone, so every step after it costs far fewer tokens."],
  ["Mission Control", "One view of every conversation: what's working, what's waiting for your OK, what's paused and what finished today, across Chat, Code, Cowork, SparkBuddy, the 3D sandbox, Ghosthand and subagents. Accept or deny, pause, stop, resume or jump in. Ctrl+Shift+M opens it."],
  ["Notes between conversations", "Send findings from one conversation to another, from Mission Control, from any answer, or by the agent itself with its new message_session tool. The note arrives with the next message, clearly marked as information rather than an instruction."],
  ["Fork to Worktree", "Fork a Code conversation into its own Git worktree: a new branch in a folder of its own, so the agent can try something bold without touching your checkout. Merge it back with one click, or discard it."],
  ["Token Doctor, and a check before you publish", "See what every skill and mod costs: tokens per run, how often it's used, calls per minute and whether it's loaded. Publishing a mod, skill or addon now runs a sanity and sandbox check first, and blocks anything that reaches for keys, desktop access or the agent's instructions."],
  ["Picks up where it stopped", "If Spark closes in the middle of a task, a Resume interrupted work card is waiting when it opens again, and one click carries on from the last saved step."],
  ["Mobile Remote", "Scan a QR code and your phone follows every task, sends prompts and answers Spark's and Ghosthand's Accept or Deny prompts from its browser. Nothing to install; the link lasts 12 hours or until you turn it off."],
];

const ROWS = [
  { title: "Refactor the billing module", kind: "Code", note: "Waiting for your OK", dot: "#f5a524", ask: "Run npm install stripe" },
  { title: "Make the tests pass", kind: "Code", note: "Goal pass 2 of 5 · 2 tests still fail", dot: "var(--color-spark)" },
  { title: "Landing page copy", kind: "Cowork", note: "Paused, can resume", dot: "#f5a524" },
  { title: "Explain CRDTs", kind: "Chat", note: "Finished", dot: "#34d399" },
];

/** a still of Mission Control with a prompt waiting */
function Still() {
  return (
    <div className="mission-demo rounded-2xl border border-line-strong p-5 sm:p-6" aria-label="Example: Mission Control listing four conversations, one waiting for Accept or Deny">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[16px] font-semibold">Mission Control</span>
        <span className="text-[13px] text-faint">Ctrl+Shift+M</span>
      </div>
      <div className="mt-4 space-y-2.5">
        {ROWS.map((r) => (
          <div key={r.title} className="rounded-xl border border-line px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <span className="size-2 flex-none rounded-full" style={{ background: r.dot }} />
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{r.title}</span>
              <span className="flex-none rounded border border-line px-1.5 text-[11px] text-faint">{r.kind}</span>
            </div>
            <div className="mt-0.5 pl-[18px] text-[13px] text-muted">{r.note}</div>
            {r.ask && (
              <div className="mt-2.5 ml-[18px] flex items-center gap-2 rounded-lg border px-3 py-2" style={{ borderColor: "rgba(245,165,36,0.4)" }}>
                <span className="min-w-0 flex-1 truncate text-[13px]">{r.ask}</span>
                <span className="rounded-md px-2.5 py-1 text-[12.5px] text-muted">Deny</span>
                <span className="rounded-md bg-fg px-2.5 py-1 text-[12.5px] font-semibold text-bg">Accept</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Mission() {
  return (
    <section id="mission" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">Mission Control, goal loops and worktrees</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.5 keeps working until the job is actually done, shows every task in one place, and lets you steer it from your phone.</p>
      <div className="mt-14 grid grid-cols-1 items-start gap-x-16 gap-y-12 lg:grid-cols-[1fr_minmax(0,440px)]">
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
    </section>
  );
}
