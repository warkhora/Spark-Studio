# Spark Studio v6.1

A multi-provider, agentic AI workspace for Windows, macOS and Linux. Bring your own key and pick any model. The agent plans, writes, patches and verifies files in your real folders.

This repository builds three things:

| | Command | Output |
|---|---|---|
| **The desktop app** (Electron): the whole workspace | `npm run desktop:build` | `release/` |
| **The `spark` command**: the same agent in a terminal | `npm run cli:build`, or `npm run cli:pack` for a release | `packages/spark-cli/dist/`, `release/cli/` |
| **The product website** (Vercel): sparkstudioai.vercel.app | `npm run build` | `dist/` |

## Quick start

```bash
npm install
npm run desktop:dev     # the app, with hot reload
npm run desktop:build   # the installer for the system you're on
npm run dev             # the website, http://localhost:5173
npm run build           # typecheck + website → dist/
```

### The `spark` command

**On its own**, without the desktop app:

```powershell
irm https://sparkstudioai.vercel.app/install.ps1 | iex            # Windows
```

```bash
curl -fsSL https://sparkstudioai.vercel.app/install.sh | sh       # macOS, Linux
npm install -g https://github.com/warkhora/Spark-Studio/releases/latest/download/spark-cli.tgz   # with Node.js 20 or newer
```

The scripts (`public/install.*`) install for the current user. On a computer without Node.js they also fetch a private copy from nodejs.org. `spark update` gets the newest version; once a day `spark` looks whether there is one (`SPARK_NO_UPDATE_CHECK=1` turns that off).

**With the desktop app:** Settings → Desktop app → **Install 'spark' CLI to PATH** (the first-launch setup offers it too), then open a new terminal. It uses the providers, models, permissions and skills you set up in the app, and is updated with it. Installing copies your API keys to a private file in the app's data folder; removing the command deletes it.

**From source** (Node.js 22 or newer):

```bash
npm install
npm run cli:build
npm link                # puts `spark` on your PATH; undo with: npm unlink -g spark-studio
```

Without the app, set a key in the terminal: `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `ARENA_API_KEY` or `OPENAI_API_KEY`.

```bash
spark                                                  # a conversation in this folder
spark "build a landing page for a coffee shop"         # do one thing, then exit
git diff | spark "review this"                         # use what another program prints
spark --yes --model haiku "fix the typos in README.md" # accept edits without asking
spark --help
```

In a conversation:

| | |
|---|---|
| `@src/app.ts`, `@src/ui/` | send a file or folder along; Tab completes the name |
| `!npm test` | run a command yourself; Spark sees what came out |
| `/btw what's a monad?` | ask something on the side |
| `/diff`, `/undo`, `/redo`, `/rewind` | what Spark changed, and back to before any message, files included |
| `/subagents on`, `/worktrees on` | several agents at once, each in its own git worktree; the results are merged into your folder, and nothing is committed |
| `/review src` | a command of your own: the text in `.spark/commands/review.md`, `.claude/commands/` or `~/.spark/commands/`, with `$ARGUMENTS`, `$1`… filled in |
| `/resume`, `/mode`, `/model`, `/effort`, `/status`, `/clear`, `/help`, `/exit` | |

With Edge, Chrome or Chromium on the computer, Spark can also use a browser without a window (`SPARK_BROWSER` names another one). Conversations are shared with the app: `spark --continue` carries on with this folder's last one, `spark --resume` lets you pick. Ctrl+C or Escape stops what Spark is doing.

The command only reads and changes files in the folder it's started in. It asks before running a command, unless you pass `--allow-commands`, and before reading files such as `.env`.

### Releasing the desktop app

1. Push the project to GitHub, write `build/release-notes.md` (the release's text, also shown in the app's update window), then push a tag such as `v6.1.0`. `.github/workflows/release-desktop.yml` builds the Windows, macOS and Linux installers and the `spark` command, and attaches them to a GitHub Release.
2. That's it: the website's download buttons always point at the newest release of `warkhora/Spark-Studio`. To use another repository, set `VITE_GITHUB_REPO` to `owner/name` in Vercel and redeploy.

Installed apps find the release through its `latest.yml` (`latest-linux.yml`) and update themselves with electron-updater (`electron/update.cjs`). The macOS app and the portable Windows app can't: without a paid signing certificate, macOS doesn't let an app replace itself. They open the download page instead.

The installers aren't code-signed, so Windows and macOS show a warning the first time. `server-secrets/` is git-ignored; on Vercel, set `LANGSEARCH_API_KEY` if you deploy from GitHub.

### Cloud accounts and sync

The app opens on a sign-in screen; a sign-in is remembered and works offline. The `spark` command needs no account. Accounts live in the Firebase project `webify-ff374` (`src/core/firebase.ts`). Override any value with `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and so on in `.env`.

- **What syncs:** custom themes and appearance, SparkBuddies (not their conversations), skills, lifetime usage totals, and model and search preferences, in `users/{uid}/spark/*`. Conversations, files, tokens and permission rules don't. API keys only if the user turns it on, encrypted on the device with a passphrase.
- **The Marketplace** is in `marketplace_items/{id}`, its files in `marketplace_items/{id}/content/*` (Firestore, not Storage, so it works on Firebase's free plan; up to about 4 MB packed per item). Anyone can read; signed-in people can publish; only the author can change or remove.
- **Rules:** `firestore.rules`. Publishing **replaces every Firestore rule in the project**, so merge first if another app uses it:

  ```bash
  npx firebase-tools login
  npx firebase-tools deploy --only firestore:rules --project webify-ff374
  ```

- **Google sign-in on the desktop** opens a one-shot page on `http://localhost` in the system browser (`electron/account.cjs`), so `localhost` must stay in Firebase → Authentication → Settings → Authorized domains.
- **Testing without the real project:** `npx firebase-tools emulators:start --project demo-spark` (needs Java), then build with `VITE_FIREBASE_EMULATOR=1 VITE_FIREBASE_PROJECT_ID=demo-spark`.

### Deploying the website

Run `vercel --prod`, or upload `spark-studio-vercel-deploy.zip`. `vercel.json` pins `npm run build` → `dist/`.

## What's new in v6.1

- **AI browser.** A real browser the agent opens, reads, clicks and types in, with the console, the network and screenshots. It's in the **Browser** tab, where you can watch and take over. Off until a task needs it, so it costs no tokens before that. It isn't signed in anywhere, asks before it clicks on a website, and never fills in passwords or cards. Searching needs no search service.
- **Undo.** Spark remembers what every file was before it changed it. **Changes** (the side panel, or `/diff`) shows it line by line; `/undo`, `/redo` and the arrow under your messages go back to before any message. It covers Spark's own edits, not what a command did.
- **@file and @folder** in a message, a **queue** for messages you write while Spark works, **/btw** for questions on the side, **macros** (Settings → Skills & macros, or `.spark/commands/*.md`) and **Ctrl+K** to find any conversation, file, setting or command.
- **Lifetime usage** (Settings → Usage & Budget): everything spent since the start, by model, mode and SparkBuddy, the same on every computer.
- **A tidier message box:** one line, whatever the window's width and the model's name. Model names are cleaned up (`moonshotai/kimi-k3p1-pro:free` is Kimi K3.1 Pro Free), and the usage bar lost its box.
- **3D sandbox:** undo and redo for what you move by hand, and the whole scene as a GLB file.
- **Terminal:** the same undo, mentions and macros, `!commands`, the browser, and a git worktree for every subagent.
- **Fixed:** edits of several lines in files with Windows line endings.

## What's new in v6.0

- **Far fewer tokens.** Agents get six essential tools and a two-line hint about the rest. They switch on a group (3D sandbox, Asset Studio, web, connectors…) with `discover_tools` when a task needs it, or you do in the **Tools** menu under the message box.
- **Token & Context** (Settings): send the full conversation, a summary plus the 10 newest messages (Standard), or only the 3 newest as plain text (Low).
- **Usage & Budget** (Settings): a dollar budget of your own, with what's left under the message box. At 99% Spark stops neatly. **Dynamic Usage Pacing** adds a 5-hour and a 7-day window.
- **Cheaper-model handoff:** with less than 10% left, an agent on an expensive model wraps up, writes down where it was, and a cheaper model carries on.
- **Models** are sorted with the newest flagships first. Very expensive and restricted ones are marked, and so are the highest effort level and subagents.
- **Real glass:** at 100% transparency panels have no color of their own, and the conversation scrolls visibly underneath the message box.
- **Updates itself:** a window with what's new and one button (Settings → About). `spark update` in the terminal.
- **The `spark` command without the app.**
- **Sign-in is required** when the app opens.

## What's new in v5.1

- **Real-time path tracing** in the 3D sandbox: one ray per pixel, in every frame, also while the camera and objects move. What earlier frames saw is carried along and a three-pass denoiser on the graphics card smooths the rest; a picture that stands still keeps getting sharper. Nothing is computed on the main thread but the moving objects' positions.
- **Liquid Glass** (Settings → Appearance): Panel Transparency from solid to the bare background, Glass Blur from 2 to 24 px, and refraction that bends what's behind menus and other glass.
- **Themes that color everything:** panels and dialogs take their color from a custom theme's own gradient. Choose Auto, Dark Base or Light Base for each; its colors are only changed as far as readable text needs.
- **Floating Sidebar** (Settings → Appearance).
- **A calmer Light theme**, with visible borders and panels.
- **Share your themes** in the Marketplace. Others see them as they'll look and apply them with one click.

## What's new in v5.0

- **Plan is part of Cowork.** For a big or risky job, Cowork asks what it needs to know, shows a plan with milestones, and starts when you press **Start**. Conversations from Plan mode open in Cowork.
- **Marketplace** (top of the sidebar): projects and skills people shared. Try a project in a sandboxed preview, open your own copy in a new conversation, or import a skill. Publishing needs a Spark account, takes the cover picture for you, and leaves out files that look like they hold a password or a key.
- **3D sandbox** (the builder's 2D / 3D switch): scenes and games with physics, as ordinary workspace files (`scene.json`, `scene.js`, `assets/*.asset.json`).
  - **Rendering:** real time, ray traced or path traced, with the samples and bounces you choose.
  - **Asset Studio:** model, texture, unwrap and animate objects, yourself or with an agent; export GLB.
  - **Timeline:** keyframes for the camera and objects, recorded as MP4 or WebM.
  - **Players:** agents that play or test what you built, against each other or against you. 3D chess has the full rules.
- **Subagents** (the switch under the message box): the agent hands out parts of a job to several agents that work at the same time.
- **Agent Teams** (SparkBuddy): a crew of specialists that work one after another or side by side, with an optional review round.
- **Terminal** (Ctrl+`): a command line under the chat, with colors, history, the files each command changed, and what the agent runs. Dev servers are in its Processes tab.
- **One conversation, two places:** what you start in the `spark` command shows up in the app as it happens, and the other way round.
- **English installer** on Windows.

## What's new in v4.2

- **Website builder** (the eye button, or the panel's Preview tab): a live preview with desktop, tablet and phone sizes, next to the code.
  - Click an element to edit its text, colors, type, spacing and alignment, or double-click to type in place. The change is written to the HTML, JSX or CSS it came from, also in a connected folder, and can be undone.
  - React and plain HTML projects are compiled in the app with esbuild. Anything else (Vue, Svelte, Next.js…) is shown through its dev server.
  - The preview runs on its own `preview://` origin in a sandboxed frame, and never gets `allow-same-origin`.
- **Automatic check:** after the agent changes a site, Spark compiles and runs it, and sends build errors, runtime errors and console output back to be fixed. Turn it off under Settings → Agent & search.
- **The `spark` command:** see above.
- **Processes drawer** (bottom right): dev servers and other programs agents started, with their output, address and a stop button.
- **Folder watcher:** changes other programs make in a connected folder show up at once.
- **Calmer composer:** `+`, mode, compare, effort and search on the left as plain text; model, folder, tokens and send on the right.
- **Spring animations** between Studio and SparkBuddy, and for panels, drawers and dialogs, using only transforms and opacity. Settings → Appearance → Animations: Full Spring, Reduced or Off.
- **Desktop:** the Spark icon on the window and taskbar, minimize to the tray, and a choice to start hidden.

## What's new in v4.1

- **Optional account and cloud sync** (Settings → Account & sync): sign in with Google or an email and password, and your themes, SparkBuddies, skills and preferences follow you to your other computers, live. Chats, files and tokens stay on the computer.
- **API key sync**, off by default, encrypted on the device with a passphrase only you know.

## What's new in v4.0

- **Desktop app** (`electron/`): the page runs on a private `app://spark/` origin, with context isolation and a sandbox.
  - The Local Bridge, stdio MCP servers and Telegram start by themselves. There's nothing to pair.
  - Provider calls go straight from the app, with no CORS proxy. Web search still uses the website's `/api/search`, which holds the search key.
  - Closing the window keeps SparkBuddies working in the system tray (Settings → Desktop app).
  - A four-step setup runs on first launch, and can import a backup from the old web version.
- **Back up and restore** (Settings → Data). The file contains your API keys, so keep it private.
- **Product website** (`src/site/`): a download hub that detects your system, a working demo of all five modes, a searchable feature list and a beginner's guide. People who used the web version are offered a backup of the data in their browser.

## What's new in v3.2

- **Dual-theme brand logos:**
  - `<BrandLogo variant="studio" | "buddy">` shows `/icons/*_LightTheme.png` on Light (or on a custom theme classified light) and `/icons/*_DarkTheme.png` on every dark theme, cross-fading when the theme changes.
  - It's used in the sidebar header, the Studio / SparkBuddy switcher, the empty-state hero, the SparkBuddy page, and as the default avatar for new buddies.
- **Custom theme generator** (Settings → Appearance → Create custom theme):
  - **Gradient:** 2, 3 or 4 colour stops, each with a Spark colour picker.
  - **Direction:** presets (To Bottom Right / To Right / To Bottom / Radial) plus a 0–360° angle slider.
  - **Sliders:** saturation and surface tint intensity.
  - **Live preview:** a miniature Spark Studio with chat bubbles, borders and a glass panel.
  - **Automatic dark/light:** the average perceived luminance of the stops (L = 0.299R + 0.587G + 0.114B) decides the mode; 128 or more is **light**. The mode switches the logos, text colour and contrast rules.
  - **Saving:** themes are stored in this browser and appear in the theme grid and the sidebar switcher. The saved theme is applied before first paint, so there's no flash.
- **No native dropdowns:**
  - Every `<select>` and `<datalist>` is replaced by a Spark `<Select>`: a Liquid Glass popover (8px blur, 1px specular rim, 14px radius, scale/fade). It supports search and custom values for model ids.
  - Keyboard: ↑/↓/Home/End, Enter, Escape (which never closes the dialog underneath). Click outside also closes it.
  - The composer menus (mode, model, effort, +, folder) also gained arrow-key navigation and return focus to their trigger.
- **Context-aware notifications:** when a run finishes, fails or pauses, needs approval, asks a question, compares models, or crosses a spend alert:
  1. **Spark Studio isn't the active tab or window:** an OS notification with the theme-matched logo. It's tagged per session/agent, so a newer notification replaces the older one, and clicking it opens that conversation or SparkBuddy. Without OS permission, the event waits and appears in-app when you come back.
  2. **You're watching that exact conversation or SparkBuddy:** no notification.
  3. **You're somewhere else in the app** (another chat, Settings, Studio while a buddy works): a Liquid Glass toast in the bottom-right. Click it to jump there.
  - On first launch, a small prompt offers **Enable OS Notifications / Not now**. Either answer is remembered in `spark_os_notif_prompted`.
- **Fixes:**
  - `public/icons` is now lowercase, matching the `/icons/...` URLs; Vercel paths are case-sensitive.
  - SparkBuddy Telegram summaries now include the final answer.

## What's new in v3.1

- **Fixes:**
  - `+ New Skill` no longer crashes with React error #185 ("Maximum update depth exceeded"). The skill editor's store selector returned a new array on every render; it now selects a stable reference and derives the list with `useMemo`.
  - Settings no longer lags:
    - Tabs mount only when opened.
    - The modal uses a single `rgba(0,0,0,0.65)` backdrop with no stacked `backdrop-filter` blur, and a solid panel with `will-change: transform, opacity`.
    - Heavy tabs are wrapped in `React.memo`, and store subscriptions are narrowed.
    - Text fields keep a local draft and commit to the store after a short pause, on blur, or on Enter, so typing doesn't re-render the app.
    - Persistence writes only the slices that changed.
- **SparkBuddy:** persistent autonomous agents. Use the **Studio / SparkBuddy** switch at the top of the sidebar.
  - **Agents list:** live badges show *Running*, *Waiting for approval*, *Scheduled · 24/7*, *Idle* or *Paused*. Use **+ New SparkBuddy** to create one, starting from a template or from scratch.
  - **Live console:**
    - the thought stream plus tool activity, and a live plan that the agent maintains with `create_plan` and `update_task_status`;
    - a token, t/s and cost HUD;
    - Run now, Stop, Pause and Resume.
    - Type at any time. While a run is going, your message **steers** the agent's next step; when it's idle, the message starts a new run.
  - **Convert to SparkBuddy Agent:** a top-bar button in any Cowork session turns that thread, with its context and files, into a buddy.
  - **Per-buddy configuration** (drawer):
    - **Identity:** icon, name, mission (system instructions), schedule (manual, or every 15m to 24h), scheduled task, step budget, and Paused.
    - **Model:** provider, model and effort, overriding the global choice.
    - **Tools:** which connectors and skills this buddy may use.
    - **Rules:** an Inherit / Ask / Allow / Deny choice for each capability. *Ask* always asks, even when the capability is allowed globally; *Deny* blocks it outright.
- **Gmail & Google Drive connector** (Settings → Connectors): `gmail_search_messages`, `gmail_read_message`, `gmail_draft_email`, `gmail_send_email`, `gdrive_search_files`, `gdrive_read_file` and `gdrive_create_file`.
  - Sign in with your own Google OAuth Client ID (Google Identity Services), or paste a short-lived access token.
  - Sending email **always asks**, every single time, and has no "allow forever" option. Creating Drive files asks unless you allow it.
- **Remote control from your phone** (SparkBuddy → Remote Control): connect a Telegram bot from @BotFather, then enter its token and your chat ID.
  - The Local Bridge long-polls Telegram from your machine, so no webhook or server is involved, and it only accepts messages from your chat.
  - Send `/list`, `/status`, `/run <buddy> <task>`, or plain text, which goes to the last buddy you used.
  - Get status updates, and answer permission requests with inline **Allow once / Deny** buttons.
- **spark-bridge 1.1:** a daemon for SparkBuddy.
  - It persists buddies, the task queue and the Telegram settings in `~/.spark-bridge/state.json` (mode 600).
  - It keeps schedules ticking and Telegram tasks queued while the browser tab is closed. They run as soon as Spark Studio is open again; agents run in the browser, where your keys live.

## What's new in v3.0

- **Connectors** (Settings → Connectors):
  - **Remote MCP servers** over Streamable HTTP or legacy SSE, through `/api/mcp-proxy` (public hosts only; private and loopback addresses are refused). Each server's tools are listed and can be refreshed, and custom headers are supported.
  - **GitHub** with a personal access token: six tools: list repos, search code and read files, plus gated writes (create a branch, commit files, open a pull request).
  - **Supabase**: list tables, query, and gated mutations and SQL.
  - **Local Bridge** (`packages/spark-bridge`): an optional CLI on `127.0.0.1:4311` with a pairing token and a status pill in the top bar. It adds `run_local_command`, local stdio MCP servers and file access anywhere on your machine. Every local action asks first ("Allow once"; never "forever").
- **Claude-compatible Skills**: `SKILL.md` files (frontmatter plus Markdown) are found automatically in `.claude/skills/**`, `.spark/skills/**`, `CLAUDE.md` and `SPARK.md`. A skill without a frontmatter `name` takes its folder name, as in Claude Code. Settings → Skills is a global library with create, edit, import/export and enable toggles. You can also "Save workflow as Skill", and typing `/` opens an autocomplete menu of skills and commands.
- **Self-verifying preview tools**: `diff_edit_file` (with a red/green collapsible diff), `read_preview_console`, and `capture_preview_screenshot`. Vision models get the image; other models get DOM metrics. The snapshot is taken inside the sandboxed iframe, which never gets `allow-same-origin`.
- **Dynamic question cards**: `ask_user_question` supports single choice, multi choice, text input and permission gates, with option styles, free-text answers, and an OS notification when the tab is hidden.
- **Compare and context**:
  - The Compare toggle, or `/compare`, streams Model A and Model B side by side, each with its own HUD, and "Use this response" keeps the one you pick.
  - A context meter shows usage (for example `18.4k / 200k`).
  - `/compact` writes a checkpoint with the active model, and `/clear` asks for confirmation first.

### Local Bridge quick start

```bash
node packages/spark-bridge/index.js                       # prints a pairing token
node packages/spark-bridge/index.js --origin https://your-deployment.vercel.app
```

Paste the token into **Settings → Connectors → Local Bridge**. See `packages/spark-bridge/README.md` for the security model.

## What's new in v2.3

- **Preview execution fix**: classic `<script>` tags (including `<script src defer>` in `<head>`) are inlined once, in order, at the end of `<body>`, so `getContext` and other DOM lookups never run before the page exists. The preview iframe takes focus on load and click, and the arrow keys, Space, Enter, W/A/S/D and R are forwarded into it.
- **Per-session isolation**: files, the active file, preview `localStorage` and the connected local folder all belong to one session. A new session starts empty. Recent folders are remembered as metadata only and are never auto-connected.
- **Cross-session memory** (Settings → Memory, off by default) stores only short, high-level preferences. It never stores code, file contents or transcripts.
- **Unified composer toolbar**: mode pill, `+` attachments, Web Search toggle (on by default), Provider · Model picker, Effort pill, and a Folder menu (Code and Cowork modes).
- **Liquid Glass & Flowing Bubbles** (Settings → Appearance, on by default): 8px frosted surfaces with a soft rim. Turning it off gives solid rounded cards.
- **Motion**: the Settings modal scales in, tabs crossfade, the Files/Preview drawer slides (not while resizing), and timeline steps stagger in. Reduced-motion is respected.
- **Settings**: a larger modal (960×700, max 92vw×88vh), "Permissions" naming, and a confirmation before a conversation is permanently deleted.

## What's new in v2.2

LangSearch server-side web search (`/api/search`, the key stays on the server), page fetching (`/api/fetch-page`), an interactive preview, Discord-style themes, spend alerts, pause/resume, direct local-folder editing and a permissions system.

## What's new in v2.1

- **Resizable split pane:** drag the divider between chat and Files/Preview. Default is 50%, clamped to 25–67%, and the width is remembered. Double-click resets it, arrow keys nudge it, and iframes ignore the pointer while dragging.
- **Open Preview card:** appears after turns that write HTML/CSS/JS, or on the latest Code/Cowork turn when the workspace is previewable. It opens the panel on Preview and reloads it. Local `.jsx`/`.tsx` scripts compile in the iframe with Babel standalone, and bare `react` imports resolve through an import map.
- **Spark web tools in every mode:** `web_search` and `fetch_webpage`, natively or via `<search>`/`<fetch>` text tags. They run through `api/search.ts` and `api/fetch-page.ts`. Search uses Brave, Tavily or Serper when a key is set in **Settings → Agent & search**. Without a key it falls back to free official APIs (DuckDuckGo Instant Answers, Marginalia, Wikipedia), which work with zero setup but have **limited coverage**. A free Brave key is recommended. `fetch_webpage` only reads public URLs (private and loopback addresses are blocked, and redirects are re-checked).
- **Model-aware effort:** the Effort pill in the prompt box shows only the levels the active model accepts and maps them per provider (`core/effort.ts`):
  - Anthropic: `output_config.effort`, or `thinking.budget_tokens` on older models.
  - OpenRouter: `reasoning.effort`, with per-model levels from its catalog.
  - Gemini and Groq: `reasoning_effort`.
  - If a provider rejects the field, the agent retries once at the model's default.
- **Caching and replay:** Anthropic caches the system prompt, the tool list, and a moving breakpoint on the newest message (caching is GA, so no beta header is needed). OpenRouter → Claude models get the same breakpoints. Thinking signatures (Anthropic), `reasoning_details` (OpenRouter) and Gemini thought signatures are replayed in tool loops so multi-step agent runs don't 400. The HUD shows cached tokens and the $ they saved.
- **Custom OpenAI-compatible presets:** add as many as you want, each with a display name, base URL, optional key, manual model IDs plus "Fetch /models", and an optional route through `/api/proxy/custom` (public hosts only).
- **Themes:** Ash Gray (default), Complete Black, Night Sky, Aurora Borealis, Sunset and Light. Change them in Settings → Appearance or from the sidebar quick-switcher.

## Architecture

```
electron/                    desktop shell: main process, preload, native files, Google sign-in (connector + account)
src/site/                    the product website
src/
  core/                      framework-free domain logic
    types.ts                 domain + UI message model
    providers.ts             provider registry — the ONLY place that knows endpoints/headers/extras
    pricing.ts               bundled price table, id-shape-agnostic lookup, cost + cache savings
    models.ts                vision / tool-calling capability heuristics
    llm/
      client.ts              unified streaming client (OpenAI + Anthropic wires, native tool calls, citations, usage)
      wire.ts                provider-neutral history → wire formats (+ prompt-cache breakpoints)
      validate.ts            key validation + model/price discovery against the SELECTED provider
      errors.ts              typed LlmError with friendly + raw detail
    agent/
      tools.ts               JSON-schema tool catalogue + per-mode scoping
      textTags.ts            streaming <run>/<read>/<write>/<edit>/<plan> fallback parser
      executor.ts            the single place tools touch the workspace (mode + permission enforcement)
      engine.ts              the agent loop (capability fallback, retries, pause/resume)
      workers.ts             subagents and Agent Teams
      players.ts             agents that play in the 3D sandbox
      prompts.ts             cache-stable system prompts per mode
    workspace/
      vfs.ts                 in-memory workspace, search, symbols, exact-match edit, diff
      shell.ts               sandboxed mini shell (`test` → verification loop)
      checks.ts              static verification (JSON, JS syntax, braces, HTML structure, refs)
      disk.ts                File System Access API: sequential, coalescing, retrying write queue
    runtime/
      clock.ts               Web-Worker timers + performance.now() (background-tab immune), wake lock
      meter.ts               live telemetry (tokens, t/s, cost) sampled by the HUD
  sandbox3d/                 the 3D sandbox's file formats, starter scenes and engine (runtime/, its own bundle)
  core/market/               what can be published, and how it's packed
  state/market*.ts           the Marketplace
  state/terminal.ts          the terminal panel (its shells run in packages/spark-bridge/terminal.js)
  state/cliSync.ts           conversations shared with the `spark` command
  state/cloud.ts             accounts + Firestore sync (merge rules in core/cloud/)
  state/store.ts             zustand store: sessions, runs, approvals, ledger, persistence
  ui/                        components (chat blocks, composer, HUD, panels, modals)
```

### Providers

| Id | Base URL | Auth | Validation | Extras |
|---|---|---|---|---|
| `arena` | `https://api.arena.ai/v1` | Bearer (or `x-api-key` in Anthropic-compatible mode → `/v1/messages`) | `GET /models` | pinned `coding-router-preview` ("Max") |
| `openrouter` | `https://openrouter.ai/api/v1` | Bearer | `GET /models` + `GET /key` | `openrouter:web_search` / `web_fetch` server tools or `web` plugin; `response-healing`; `context-compression` for large histories; live pricing from the catalog |
| `groq` | `https://api.groq.com/openai/v1` | Bearer | `GET /models` | `browser_search`, `code_execution` + standard function tools |
| `anthropic` | `https://api.anthropic.com/v1` | `x-api-key` + `anthropic-version: 2023-06-01` | 1-token probe (or save directly) | prompt caching (system, tools, moving message breakpoint), `web_search_20260209`, streamed tool input |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | Bearer | `GET /models` | Google Search grounding tool |
| `custom` | user-defined | Bearer | `GET /models` | — |

The key is never checked against a prefix. Requests go **only** to the selected provider.

#### CORS proxy (Arena & Anthropic)

`api.arena.ai` and `api.anthropic.com` don't allow arbitrary browser origins, so Spark sends those two providers through its own origin:

| Browser calls | Forwarded to |
|---|---|
| `/api/proxy/arena/*` | `https://api.arena.ai/*` |
| `/api/proxy/anthropic/*` | `https://api.anthropic.com/*` |

- **Production:** `api/proxy.ts` is a Vercel Function (Node.js runtime, `maxDuration` 300s). `vercel.json` rewrites `/api/proxy/<provider>/<path>` to `/api/proxy?__path=<provider>/<path>`; a plain `api/` file is matched by its literal name, so a `[...path].ts` catch-all would never be hit and POSTs would fall through to `index.html` (405). It forwards only auth and version headers, streams the upstream body unbuffered so SSE and live t/s keep working, aborts upstream when the user stops, and stores nothing.
- **Local:** `vite dev` and `vite preview` mirror the same paths through Vite's proxy (`vite.config.ts`).
- **Bypass:** a custom base URL, or **Settings → Provider → Connect directly**, skips the proxy (for hosting outside Vercel).
- OpenRouter, Groq and Gemini allow browser CORS and are always called directly. If a provider rejects server tools or function tools with a 400, the engine retries once without them (switching to text-tag mode if needed) and shows a notice.

### Modes

- **Code**: full workspace read/write/edit/delete, sandbox shell, verification loop, symbol search, permission gate (auto-accept edits or ask every time; deletes always ask).
- **Cowork**: plans and carries out bigger jobs: `ask_user_question` before planning, `propose_plan` with milestones and dependencies (the run waits for **Start**), then file and document batching, `request_approval` gates and artifacts.
- **Chat**: live artifact preview panel, `/compact` context compressor, persistent memory.

Slash commands: `/compact`, `/clear`, `/new`, `/compare`, `/preview`, `/memory`, `/usage`, `/skills`, `/help`, and `/skill-name` for any enabled skill.

## Audit of v1 (what was left behind)

The v1 source is preserved in `legacy-v1/` for reference. It is excluded from the build and the deploy ZIP.

| Problem in v1 | v2 resolution |
|---|---|
| The model id's vendor prefix silently **overrode the selected provider** (`anthropic/…` on an OpenRouter key was routed to Anthropic with no key) | Routing comes strictly from the selected provider (`providers.ts`) |
| Arena routing **hardcoded** inside `resolveRoute`, outside the registry | Arena is a normal registry entry with its own wire switch |
| Google requests rewritten to native `streamGenerateContent` with the **API key in the URL query**, but parsed as OpenAI SSE | OpenAI-compatible endpoint with Bearer auth |
| No native function calling at all — regex tags only, and tool results never fed back to the model properly | Native tool calls on both wires, with the text-tag parser kept as a streaming fallback |
| Write queue deduped by **array index into a queue that shifts** (wrong job updated / lost writes) | Coalescing by path, and the in-flight job is never mutated |
| `removeProviderKey` wiped **every** provider's key, and `saveProviderKey` wrote stale state | Per-provider config objects |
| Anthropic system block set twice; `max_tokens` 8192; no tool loop | One cache-marked system block, 32k output, full tool_use/tool_result loop |
| Raw error bodies hidden entirely, so debugging was impossible | Friendly title plus a truncated provider message |
| Free-form `Anthropic key looks valid` regex used to accept unreachable keys | Explicit "Save without validating" button |
| 100 KB `App.tsx` god component with 54 hooks | Framework-free `core/` plus a single store |
| Fixed Gemini 4 Carbon promo price (ended 2026-11-30) | Table updated; Anthropic first-party rates added, with explicit cache-read rates |
