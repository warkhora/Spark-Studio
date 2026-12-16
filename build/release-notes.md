## Spark Studio 7.4: Spark Mods, Addon Packs and Marketplace 2.0

**Spark Mods.** Ask Code mode to "make me a mod that…" and it builds one: an animated background behind the app (gradients, glows, particles), always-visible floating widgets (timers, clocks, status meters), theme tokens (colors, density, glass blur and tint), the sidebar on the left or right, and how much conversation history is sent. The Builder panel shows the mod running, with **Turn on in Spark** and **Publish**.

**Sealed by design.** A mod runs only in sandboxed frames with no network at all. It can't reach Spark's page, Electron IPC, your files, keys, sign-in, other accounts' data, or the Marketplace's Verified and Official marks. Its one way out is SparkModAPI, a short list of checked calls: read a small amount of status, set allowlisted tokens, keep up to 64 KB of its own storage, show an occasional notification and resize its widget. A mod that tries to navigate away is stopped at once.

**Mods manager and safe mode.** Settings → Mods lists every mod, with a switch for each, and lets you show hidden widgets or remove a mod. Safe mode turns all mods off at once. Ctrl+Alt+Shift+M switches it from anywhere, and after a crash Spark offers "Reload without mods".

**Addon packs.** Bundle mods, themes, skills and projects into one Addon. **Install addon** installs and turns on everything in it in one step, without adding what you already have twice. **Remove** takes it all out again.

**Marketplace 2.0.**
- **Counters and likes.** Live counters for likes, installs and views. Each person counts once, and the database rules stop anyone inflating them.
- **Comments.** Every item has a comment thread. A comment can be deleted by its writer and by Spark Studio.
- **Order.** Sort by newest, most liked or most installed. Verified items rank first.
- **Update and Remove.** Installed and published items now have a clear action bar with these buttons, instead of the cramped buttons in the corner.
- **Mods and Addons sections.** Both are new, with one-click install.

**Official and Verified.** Spark Studio's own account publishes Official Spark creations, labelled Spark Theme, Spark Mod, Spark Skill, Spark Project or Spark Addon and shown first in an Official Spark section. That account alone can verify community items. The Firestore rules enforce both, so no app, mod or request can fake them. Publishing an update clears Verified until it's checked again. The name "Spark Studio" is reserved.
