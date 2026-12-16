/* New in 7.1: quotas that pace themselves, and models that cost nothing. */

const NEW: [string, string][] = [
  ["A monthly budget, from $0 to $100,000", "Pick Free, $5, $20, $100, $200 or any amount. Spark derives a weekly quota (the month ÷ 4.33) and a 12-hour quota (a seventh of the week), and counts every request to a hundredth of a cent."],
  ["A pace line on every bar", "Each quota bar shows where you should be by now, and Spark tells you how it looks: plenty of headroom, on track, or when it will run out at this pace."],
  ["Pause, then your call", "At 100% Spark finishes its step, pauses and sends a notification. Continue anyway, and the bar shows how far past the target you went."],
  ["Local models and a free Cloud GPU", "Ollama and LM Studio are found and connected in one click. Or run a model on a free Google Colab GPU with one copied cell. All counted at $0."],
];

/** a still of the two bars, with their pace lines */
function Bars() {
  const bars = [
    { label: "12-hour quota", used: 82, mark: 67, color: "#f5b000", note: "At this pace, runs out this evening" },
    { label: "Weekly quota", used: 24, mark: 28.6, color: "#4f9dff", note: "On track" },
  ];
  return (
    <div className="quota-demo rounded-2xl border border-line-strong p-6 sm:p-7" aria-label="Example: the 12-hour quota at 82% with its pace line at 67%, and the weekly quota at 24% with its pace line at 29%">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[16px] font-semibold">Quota & budget</span>
        <span className="text-[14px] font-medium" style={{ color: "#f08a3c" }}>
          At this pace, runs out this evening
        </span>
      </div>
      <p className="mt-1 text-[14px] text-muted">$18.62 left this month</p>
      <div className="mt-6 space-y-6">
        {bars.map((b) => (
          <div key={b.label}>
            <div className="flex justify-between text-[14px]">
              <span>{b.label}</span>
              <span className="tabular-nums text-muted">{b.used}% used</span>
            </div>
            <div className="relative mt-2.5 h-2 rounded-full" style={{ background: `color-mix(in oklab, ${b.color} 22%, transparent)` }}>
              <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${b.used}%`, background: b.color }} />
              <div className="site-pace absolute -bottom-1 -top-1 w-[2px] rounded-sm" style={{ left: `${b.mark}%` }} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-[14px]" style={{ borderColor: "rgb(220 38 38 / .35)", background: "rgb(220 38 38 / .07)" }}>
        <span className="flex-1">The 12-hour quota is reached. Spark paused before its next step.</span>
        <span className="rounded-lg px-3.5 py-1.5 text-[13.5px] font-semibold text-white" style={{ background: "#dc2626" }}>
          Continue anyway
        </span>
      </div>
    </div>
  );
}

export function Quota() {
  return (
    <section id="quota" className="site-section">
      <h2 className="site-h2 max-w-[18ch]">Spend at your own pace</h2>
      <p className="mt-6 max-w-[56ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.1 spreads a monthly budget over the week and the day, shows you the pace as you go, and runs local models for free.</p>
      <div className="mt-14 grid items-start gap-x-16 gap-y-12 lg:grid-cols-[1fr_minmax(0,460px)]">
        <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
          {NEW.map(([t, d]) => (
            <div key={t}>
              <dt className="text-[17px] font-semibold">{t}</dt>
              <dd className="mt-1.5 text-[15.5px] leading-relaxed text-muted">{d}</dd>
            </div>
          ))}
        </dl>
        <Bars />
      </div>
    </section>
  );
}
