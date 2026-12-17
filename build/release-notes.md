## Spark Studio 7.7: Liquid Glass Fixes, Effort Slider Overhaul & 1-Click OAuth Connectors

**1-click connectors.** Settings → Connectors now has a **Connect** button for GitHub, Google Drive & Gmail, Notion, Discord and Linear. Spark opens the service's sign-in page in your own browser and comes straight back connected: no keys to create or copy. It listens on fixed local addresses (127.0.0.1 ports 42813, 42814, 42815, then `sparkstudio://`) so the services can match them exactly. Tokens are kept encrypted on your computer (Windows DPAPI, the macOS Keychain) and renewed in the background before they expire. Notion, Linear and Discord are new: search, read and create Notion pages, list and create Linear issues, and post to the Discord channel you pick while connecting (always with your OK). Pasting your own token still works under **Advanced / Custom token**.

**Safe Google defaults.** Google sign-in asks only for `drive.file` (files Spark creates or you open with it) and `gmail.send`, which any public app may use without Google's paid CASA review. A **Full Gmail and Drive access** switch asks for reading mail and all of Drive, which works for a Google Cloud app in Testing mode (up to 100 test users).

**Effort slider overhaul.** A wider menu, a thicker track and a bigger knob. Dragging follows the pointer 1:1 with no stepping, and on release the knob glides onto the nearest level. The knob stays exactly on the track's centre line (it used to drift up while dragging). Labels each get their own column, so Max and Persistent never overlap, and X-High is now **Extra High**. While Persistent is selected the menu keeps a soft, living purple glow.

**Subagents locked on in Persistent.** Persistent Mode needs its subagents, so the Subagents switch stays on and can't be turned off while it's selected ("Required while Persistent Mode is active").

**Real Liquid Glass everywhere.** Menus inside the message box used to come out flat gray, because the message box's own blur stopped them from seeing the page. Every popover, dropdown and dialog now uses your Background Theme's panel color, translucent, over a 24 px blur with more saturation.

**A crisper overlay.** The Ctrl+E overlay's layers share its exact squircle shape, so a second dark corner no longer peeks out. The outline beam is twice as fast and moves at a steady speed, fades at both ends, and dissolves into its starting point tip-first.
