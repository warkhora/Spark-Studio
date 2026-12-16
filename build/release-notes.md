## What's new in Spark Studio 7.2: Ghosthand and 3-tier model routing

**Ghosthand, an agent that works your computer (Windows).** Every message box (Chat, Code, Cowork and its partner sidebars, SparkBuddy, the 3D Sandbox and the Builder) has a ghost button. Turn it on and the session can use the apps on your PC: Ghosthand reads the window in front through Windows UI Automation, then sends clicks, typing, shortcuts and scrolling in fast batches through native input. It takes a screenshot only when a window can't be read, and skips the image when nothing changed. Click the button again to turn it off.

**A floating HUD.** While Ghosthand is on, a small glass pill sits above the taskbar, always on top and visible with Spark minimized. It shows what Ghosthand is doing, a Stop button and a Permissions shortcut. Minimizing Spark keeps Ghosthand going; closing the window ends it and the HUD.

**You stay in charge.** Press Esc twice within half a second anywhere in Windows, or Stop in the HUD, and Ghosthand stops at once. Deleting files, sending emails or messages, changing system settings, payments and terminal commands follow your rules in Settings, Permissions: when a step needs your OK, Ghosthand pauses and the HUD opens with what it wants to do, plus Accept and Deny. Payments always ask. Ghosthand never types passwords, card numbers or one-time codes.

**Talk to it.** Hold Alt+Space (or the shortcut you choose in Settings, Ghosthand), say what you need, and Ghosthand starts. Speech goes to a local Whisper server or to your own Groq, OpenAI or Gemini key.

**3-tier model routing.** Settings, Models & Routing gives each kind of work its own model: a planner (Opus-class) for plans, a builder (Sonnet-class) for code, and a fast model (Haiku-class or local) for file searches, Ghosthand steps, grammar checks and email triage. Auto-Optimize (Save ~50% Quota) picks the three from the keys you have.

**Spark Docs on real pages.** Documents now sit on A4 sheets with three-line top and bottom margins. Text that reaches the bottom margin flows onto the next sheet, mid-paragraph when it has to, and flows back when you delete. Headers, footers and page numbers show on every sheet. The paper has its own Light or Dark theme, apart from the app theme: switch it in the Docs toolbar or in Settings, Appearance.

**Theme polish.** The Light theme moves to a soft #DDDDDD with matching glass and darker text. Custom themes can now use one to four colors. Installing a Marketplace theme you already have shows "Already in your themes", and duplicate saved themes are merged on startup.

Also in 7.1: smart quotas with pace lines, local models and a free Cloud GPU.
