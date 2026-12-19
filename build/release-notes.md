## Spark Studio 7.8.1: Connect works in the desktop app

**Fixed: 1-click connectors in the installed app.** In 7.8.0 the desktop app could treat Composio as not set up, so **Connect** in Settings → Connectors didn't start a sign-in. The app asks Spark's server whether Composio is ready with a GET request, and the app only passed POST requests to `/api/composio` on to the server; the GET got a 404. Both are now passed on, so Connect works in the desktop app as it does on the web.

Everything from 7.8.0 is included: Composio 1-click connectors for GitHub, Gmail, Google Drive, Notion, Linear and Discord, WASD / arrow-key free-fly in the 3D sandbox, faster path tracing, and the graphics backend and card in the 3D view.
