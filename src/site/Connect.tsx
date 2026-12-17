/* New in 7.7: 1-click connectors, the Effort slider overhaul and real Liquid Glass everywhere. */

const NEW: [string, string][] = [
  ["1-click connectors", "Press Connect next to GitHub, Google Drive and Gmail, Notion, Discord or Linear, sign in in your own browser, and you're back in Spark, connected. No keys to create or copy; power users can still paste one under Advanced."],
  ["Stays signed in", "Tokens are kept encrypted on your computer and renewed in the background before they expire, so Google doesn't sign you out every hour."],
  ["Safe Google defaults", "Out of the box Spark asks Google only for the files it creates and for sending mail, scopes that need no paid security review. Full Gmail and Drive access is one switch away for your own Google Cloud app in Testing mode."],
  ["An Effort slider that glides", "A bigger track and knob that follow your finger 1:1 and settle softly on the nearest level when you let go. Labels have room to breathe, X-High is now Extra High, and Persistent keeps a soft purple glow for as long as it's selected."],
  ["Subagents stay on in Persistent", "Persistent Mode needs its subagents, so their switch is locked on while it's selected and tells you why."],
  ["Real Liquid Glass", "Every menu, dropdown and dialog now blurs what's behind it in your theme's colors (24 px blur, more saturation) instead of turning flat gray."],
  ["A crisper overlay", "Ctrl+E's squircle has exactly one corner, and its light beam runs twice as fast at a steady speed, tapered at both ends, dissolving into where it started."],
];

const SERVICES = [
  { name: "GitHub", who: "@octocat", on: true },
  { name: "Google Drive & Gmail", who: "you@gmail.com", on: true },
  { name: "Notion", who: "", on: false },
  { name: "Linear", who: "", on: false },
  { name: "Discord", who: "", on: false },
];

/** a still of Settings → Connectors */
function Still() {
  return (
    <div className="rounded-2xl border border-line-strong p-5 sm:p-6" aria-label="Example: Settings, Connectors, with GitHub and Google connected and Connect buttons for Notion, Linear and Discord">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[16px] font-semibold">Connectors</span>
        <span className="text-[13px] text-faint">Settings</span>
      </div>
      <div className="mt-4 space-y-2.5">
        {SERVICES.map((s) => (
          <div key={s.name} className="flex items-center gap-3 rounded-xl border border-line px-3.5 py-3">
            <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{s.name}</span>
            {s.on ? (
              <span className="flex-none text-[13px]" style={{ color: "#34d399" }}>
                ✓ {s.who}
              </span>
            ) : (
              <span className="flex-none rounded-md bg-fg px-2.5 py-1 text-[12.5px] font-semibold text-bg">Connect</span>
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-[12.5px] text-faint">Signs in in your browser. Tokens stay encrypted on this computer.</p>
    </div>
  );
}

export function Connect() {
  return (
    <section id="connect" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">Connect in one click</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.7 connects to your tools without a single API key, and makes every menu real Liquid Glass.</p>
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
