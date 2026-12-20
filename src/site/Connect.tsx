/* New in 7.8: 1-click connectors through Composio, and a faster 3D sandbox you can fly through. */

const NEW: [string, string][] = [
  ["Connect, and that's it", "Press Connect next to GitHub, Gmail, Google Drive, Notion, Linear or Discord, sign in in your browser, and Spark shows you as connected. No apps to register and no keys to copy, in the desktop app and on the web."],
  ["Managed sign-in", "Connections run through Composio's managed OAuth: it keeps the tokens and renews them, and Spark's server adds nothing but its own key. Each install has a private id of its own, so your connections are only yours."],
  ["Paste a token if you like", "Power users can still use their own token under Advanced / Custom token, for any service."],
  ["Fly through your scenes", "WASD or the arrow keys move the 3D camera, Shift goes faster, Space or E rises and Q sinks, and holding the right mouse button looks around. Games that use the keys keep them."],
  ["Faster path tracing", "Up to 240 FPS while the camera moves, with resolution that adapts instead of stuttering, and more rays per frame once it stops. The denoiser keeps its history while you move, and a still picture always finishes at full resolution."],
  ["Know what's drawing", "The 3D view shows the graphics backend and card it runs on, for example Direct3D 11 on an RTX 5070, with the frame rate and rays per pixel."],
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
      <p className="mt-3 text-[12.5px] text-faint">Signs in in your browser. Composio keeps the tokens and renews them.</p>
    </div>
  );
}

export function Connect() {
  return (
    <section id="connect" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">Connect in one click</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.8 connects to your tools in one click, with nothing to set up, and makes the 3D sandbox fast enough to fly through.</p>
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
