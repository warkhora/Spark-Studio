## Spark Studio 7.3.1: overlay polish, Liquid Glass dropdowns and a private workspace for every account

**The overlay opens and closes like water.** Ctrl+E (Cmd+E) no longer flashes the last frame before the droplet: the window stays invisible until the droplet's first frame. Closing it with the shortcut or Esc now plays a quick reverse animation: the glass draws back into a drop and dissolves before the window hides.

**Liquid Glass dropdowns everywhere.** Every native dropdown is gone, so the system menu never appears. That covers the overlay's target, model and effort pickers, the Spark Cowork toolbars and inspectors (Docs, Slides, Sheets, Motion, Canvas) and Settings. In the overlay, the list opens below the glass and the window grows to fit it. Arrow keys, Enter and Esc work everywhere.

**Separate co-creator chats in Spark Cowork.** The co-creator sidebar has a New chat button and a conversation switcher, so you can keep one thread for SpeedMail and another for Motion. Spark Cowork reopens the one you used last.

**The mode switcher follows your theme.** The Studio / Spark Cowork / SparkBuddy / Marketplace switcher no longer has a fixed dark background. It takes on the active theme and the sidebar's glass.

**A private workspace for every account.** On a shared computer, each Spark account now has its own chats, settings, themes, SparkBuddies, keys, Cowork files and checkpoints. When another account signs in, or you sign out, Spark puts the current account's data away and reloads into the other account's workspace, so nothing is shared, even in memory. Every new account gets the onboarding. If you already use Spark, your data stays with your account; nothing moves.

**Sturdier Google sign-in.** The sign-in page in your browser works whether it's reached as localhost or 127.0.0.1. Its local server answers with proper CORS headers for that page only, and the page allows its Google window, so the browser no longer logs cross-origin errors. The tab closes itself after you sign in.

**One-color themes in the Marketplace.** Themes with one to four colors now publish.

**Fixes.**
- Selecting an element on a slide could freeze Slides.
- A copy button, an unreadable pasted image, a failed "Save version" or a settings call while the window closed could pause a running agent. These now show a message or do nothing.
- Restoring an older Cowork version works even when its safety copy can't be saved.

Also in 7.3: the system-wide Liquid Glass overlay and DeskShare.
