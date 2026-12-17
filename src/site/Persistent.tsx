/* New in 7.6: Persistent Mode, the Effort slider, the Test tool, a calmer overlay and theme-true menus. */

const NEW: [string, string][] = [
  ["Persistent Mode", "Slide Effort all the way to the right. Spark does your task at maximum effort with Subagents on, then keeps going by itself, pass after pass, on the next most valuable improvement: features, edge cases, bugs. Press Finish and the improvement under way becomes the last one."],
  ["A slider for effort", "Effort is now a horizontal slider, lowest on the left. Ordinary levels fill a calm blue; reaching Persistent sends a purple wave across the track and a short purple pulse around the menu."],
  ["The Test tool", "Turn on Test in the message box and Spark stress-tests what it builds: odd inputs, rapid clicks, accounts and layout. It fixes what breaks, re-runs the build and the tests until they are green, and ends with a test report. Works with Goal and Persistent too."],
  ["Finish from anywhere", "A Finish button sits in the Persistent strip above the message box and on the task in Mission Control, so you can wrap up a long run from wherever you are, Mobile Remote included."],
  ["A calmer overlay", "Ctrl+E opens the overlay with a single bounce, a short beam glides once around its edge, a close button sits in the corner, and Ctrl+E now always closes it, wherever the keyboard is."],
  ["Menus that match your theme", "Every dropdown and popover, the overlay's included, now takes its colors and blur from your Background Theme, and the Ghosthand HUD wears the same Liquid Glass and colors as the app."],
];

const STOPS = ["Low", "Medium", "High", "Max", "Persistent"];

/** a still of the Effort slider set to Persistent */
function Still() {
  return (
    <div className="rounded-2xl border border-line-strong p-5 sm:p-6" style={{ boxShadow: "0 0 0 1px rgba(168,85,247,0.35), 0 0 28px -8px rgba(168,85,247,0.5)" }} aria-label="Example: the Effort slider set to Persistent, with a Finish button">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-[13px] text-faint">Reasoning effort · this conversation</span>
        <span className="text-[13px] text-faint">Auto</span>
      </div>
      <div className="mt-2 text-[17px] font-semibold" style={{ color: "#b57bff" }}>Persistent</div>
      <div className="relative mt-5 h-1.5 rounded-full bg-line">
        <div className="absolute inset-0 rounded-full" style={{ background: "linear-gradient(90deg, #7c3aed, #a855f7 60%, #c084fc)" }} />
        <div className="absolute right-0 top-1/2 size-4 -translate-y-1/2 translate-x-1/2 rounded-full bg-fg" />
      </div>
      <div className="mt-2.5 flex justify-between text-[12px] text-faint">
        {STOPS.map((s) => (
          <span key={s} style={s === "Persistent" ? { color: "#b57bff", fontWeight: 600 } : undefined}>{s}</span>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-2.5 rounded-xl border border-line px-3.5 py-2.5">
        <span className="size-2 flex-none rounded-full" style={{ background: "#a855f7" }} />
        <span className="min-w-0 flex-1 truncate text-[13.5px]">
          <span className="font-medium" style={{ color: "#b57bff" }}>Persistent</span>
          <span className="text-muted"> · pass 6 · keeps improving until you press Finish</span>
        </span>
        <span className="flex-none rounded-md px-2.5 py-1 text-[12.5px] font-semibold text-white" style={{ background: "#7c3aed" }}>Finish</span>
      </div>
      <div className="mt-2.5 flex items-center gap-2 text-[13px] text-muted">
        <span className="rounded-full border px-2.5 py-0.5 text-[12px] font-medium" style={{ borderColor: "rgba(245,165,36,0.5)", color: "#f5a524" }}>Test</span>
        stress-tests, fixes and re-runs until green
      </div>
    </div>
  );
}

export function Persistent() {
  return (
    <section id="persistent" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">Persistent Mode and the Test tool</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.6 keeps improving your project until you say stop, and checks its own work while it does.</p>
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
