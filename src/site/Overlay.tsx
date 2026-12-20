/* New in 7.3: the Spark Overlay, a Liquid Glass prompt over any app, and DeskShare. */

const NEW: [string, string][] = [
  ["Ctrl+E from anywhere", "Press Ctrl+E (Cmd+E on a Mac) in any app and a Liquid Glass pill opens a third of the way down your screen. Ask, and it grows downward as Spark works. Pick another shortcut in Settings → General."],
  ["Always ready", "Spark Studio can launch at startup and wait in the system tray on Windows and Linux, or the menu bar on a Mac. The overlay works with the main window closed."],
  ["The model with your terminal, or a SparkBuddy", "Send to an AI model that can run commands in your terminal, or to any SparkBuddy you've saved. Choose the model and effort and turn on Ghosthand right in the pill."],
  ["Screenshot and DeskShare", "One click attaches what's behind the overlay. DeskShare goes further and sends Spark a fresh look at your screen every couple of seconds while you talk. It can see but never clicks or types."],
];

export const RELEASES: [string, string][] = [
  ["8.1", "Clean native ray tracing out of the box: a built-in real-time denoiser that runs on any graphics card with ray tracing, and no more shimmering surfaces (9–17% of pixels changed from frame to frame before, 0.1–3% now). AI upscaling and frame generation are removed and the view draws at full resolution. The 3D view opens at a wider 60° with a Field of view slider from 50° to 110°, and WASD or the arrow keys work in Play: they steer what you control, or fly the camera."],
  ["8.0.1", "Steadier native ray tracing: fixes the flickering while the camera or an object moves, from a sub-pixel jitter that went the wrong way, the same view drawn again and again, no fresh start after a camera cut, and a denoiser that switched pictures. Frame-to-frame grain while turning is 3–4x lower, and dragged objects stay with the cursor. In the 3D sandbox, hold the right mouse button and drag to look around where you stand; the left button only selects and moves objects."],
  ["8.0", "A native DirectX 12 renderer for the 3D sandbox on Windows, with hardware ray tracing, drawn in its own window over the 3D view at the graphics card's full speed. A new Graphics panel picks Real-Time, Ray Traced (Low, Medium or High) or Path Traced lighting, and on supported cards AI upscaling, denoising and frame generation. A HUD shows the backend, card, lighting and frame rate. macOS, Linux and cards without ray tracing keep the in-app WebGL renderer."],
  ["7.8.1", "Fixes Connect in the desktop app: it could say the 1-click connectors weren't set up, because the app didn't pass Composio's readiness check on to Spark's server. Connect now works in the installed app as it does on the web."],
  ["7.8", "1-click connectors through Composio's managed OAuth: press Connect for GitHub, Gmail, Google Drive, Notion, Linear or Discord, sign in in your browser, done, with no OAuth apps to register, on desktop and web. The 3D sandbox flies with WASD or the arrow keys, runs up to 240 FPS while moving with adaptive resolution, adds rays per frame once still, always finishes at full resolution, and shows the graphics backend and card it runs on."],
  ["7.7", "1-click connectors: press Connect for GitHub, Google Drive and Gmail, Notion, Discord or Linear and sign in in your browser, with tokens kept encrypted and renewed in the background, and safe Google scopes by default. A bigger Effort slider that follows the pointer and settles on release, Extra High, a lasting purple glow on Persistent, and Subagents locked on while it's selected. Every menu and dialog is real Liquid Glass. The overlay has one crisp squircle corner and a faster, tapered beam."],
  ["7.6", "Persistent Mode at the top of a new horizontal Effort slider: maximum effort with Subagents on, and Spark keeps improving the project pass after pass until you press Finish, in the message box or in Mission Control. A purple wave marks Persistent. The Test tool stress-tests, fixes and re-runs until the build and tests are green. The overlay opens with one bounce, a short beam glides around its edge, it has a close button, and Ctrl+E always closes it. Menus, the overlay's dropdowns and the Ghosthand HUD now follow your Background Theme."],
  ["7.5", "Mission Control for every task across Chat, Code, Cowork, SparkBuddy, 3D and Ghosthand, with notes between conversations. Goal mode keeps working until a check passes, and Clear context & build starts a fresh, cheaper context from an approved plan. Fork to Worktree, the Token Doctor for skills and mods, a sanity and sandbox check before publishing, Resume interrupted work, and Mobile Remote with QR pairing."],
  ["7.4", "Spark Mods: ask Code mode to “make me a mod” for animated backgrounds, floating widgets, theme tokens and layout, all in a sealed sandbox with a Mods manager and safe mode. Addon packs that install several mods, themes, skills and projects in one click. Marketplace 2.0 with likes, comments, views, installs, verified items and an Official Spark section."],
  ["7.3.1", "A smoother overlay that opens without a flash and closes like a drop, Liquid Glass dropdowns everywhere, separate co-creator chats in Spark Cowork, a private workspace for every account on a shared computer, a sturdier Google sign-in, one-color Marketplace themes and many small fixes."],
  ["7.3", "The Spark Overlay: a system-wide Liquid Glass prompt on Ctrl+E that opens like a water droplet, with Screenshot, DeskShare, Ghosthand and SparkBuddies built in. Launch at startup and a tray icon on every platform."],
  ["7.2", "Ghosthand OS agent with a floating HUD and voice, 3-tier model routing, A4 pages and a light or dark paper in Spark Docs, a softer Light theme, one-color custom themes, no duplicate themes."],
  ["7.1", "Smart quotas with pace lines, local models through Ollama and LM Studio, and a free Cloud GPU."],
  ["7.0", "The Spark Cowork Suite: Docs, Slides, Sheets, Motion, SpeedMail and Canvas sharing one co-creator."],
];

const FEED = ["Reading package.json", "Running terminal: npm run build", "Looking at the shared screen"];

/** a still of the overlay over a desktop: the feed, the answer and the prompt bar */
function Still() {
  return (
    <div className="ov-demo" aria-label="Example: the Spark Overlay over a desktop, showing what Spark did and its answer, with the prompt bar below">
      <div className="ov-demo-glass">
        <div className="text-[12.5px] text-faint">Build the project and tell me if anything fails</div>
        <ul className="mt-2.5 space-y-1.5">
          {FEED.map((t, i) => (
            <li key={t} className="flex items-center gap-2 text-[13.5px]" style={{ opacity: 0.55 + i * 0.22 }}>
              <span className="ov-demo-tick" aria-hidden="true" />
              {t}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[14.5px] leading-relaxed">
          <b>The build passed</b> in 41 seconds, with no warnings.
        </p>
        <div className="mt-4 border-t border-white/10 pt-3">
          <div className="text-[14px] text-white/45">Ask Spark, or tell it what to do…</div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="ov-demo-chip">AI model + terminal</span>
            <span className="ov-demo-chip">Sonnet</span>
            <span className="ov-demo-chip">Ghosthand</span>
            <span className="ov-demo-chip" data-on="">
              <span className="ov-demo-live" aria-hidden="true" />
              DeskShare
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Overlay() {
  return (
    <section id="overlay" className="site-section">
      <h2 className="site-h2 max-w-[20ch]">Spark, one shortcut away in every app</h2>
      <p className="mt-6 max-w-[58ch] text-[18px] leading-[1.55] text-muted">Spark Studio 7.3 brings the Spark Overlay, a Liquid Glass prompt that floats over whatever you're doing, and DeskShare, so Spark can see your screen without touching it.</p>
      <div className="mt-14 grid items-start gap-x-16 gap-y-12 lg:grid-cols-[1fr_minmax(0,460px)]">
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
            <div key={v} className="grid gap-x-6 sm:grid-cols-[72px_1fr]">
              <dt className="text-[15.5px] font-semibold tabular-nums">v{v}</dt>
              <dd className="text-[15.5px] leading-relaxed text-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
