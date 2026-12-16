/* What Code mode is told when someone asks for a mod, or works on one. */

import { MOD_LIMITS, TOKEN_RULES } from "./mod";

const ASKS = /\b(make|build|create|write|design|code|give)\b[^.?!\n]{0,60}\b(spark\s*)?mods?\b|\bspark\s*mod\b/i;

/** the guide, when the prompt asks for a mod or the workspace already is one */
export function modGuide(text: string, isMod: boolean): string {
  if (!isMod && !ASKS.test(text)) return "";
  return `SPARK MODS: the user wants a Spark Mod (or this workspace is one). A mod customises Spark Studio itself, not a website. Build it as these files at the workspace root, nothing else:
- manifest.json: {"spark":"mod","id":"kebab-id","name":"…","version":"1.0","description":"…", optional: "background":"background.html", "widgets":[{"id":"…","title":"…","file":"widget.html","anchor":"top-left|top-right|bottom-left|bottom-right","width":120-480,"height":48-420}], "tokens":{"--color-spark":"#ff7ab6",…}, "glass":{"blur":0-40,"clear":0-1,"light":0-1,"tint":"rgb(…)"}, "layout":{"sidebar":"left|right"}, "pacing":{"history":"full|standard|low"}}
- background.html: drawn full-screen BEHIND the app (pointer events off). Use CSS keyframe gradients, glows or a <canvas> particle loop with requestAnimationFrame. Keep it subtle and cheap: the UI sits on top.
- widget.html: a small always-visible floating card (Spark adds a titled, draggable frame around it). Transparent background, light text that also works on dark.
- Optional .css/.js files, linked with <link rel="stylesheet" href="x.css"> and <script src="x.js"></script>; Spark inlines them.
Allowed tokens: ${Object.keys(TOKEN_RULES).join(", ")} (colours as hex/rgb/hsl; --spacing 0.18rem–0.32rem sets density). Nothing else applies.
Each frame is sandboxed with NO network: no fetch, no CDNs, no external fonts or images (use data: URLs or draw them). No access to the app's DOM, files, keys or accounts. Its only way out is the global \`spark\` (SparkModAPI), all promise-based:
  spark.getState() → {view, mode, appearance:"dark"|"light", busy, messages, tokens:{input,output}}
  spark.on("state", fn) → fn(state) whenever it changes; returns an unsubscribe function
  spark.setTokens({"--color-spark":"#…"}) / spark.resetTokens() → change allowed tokens while running
  spark.storage.get(key) / .set(key, jsonValue) / .remove(key) → this mod's own storage, ${MOD_LIMITS.storage / 1000} KB
  spark.toast(text, "info"|"success"|"error") → at most one every few seconds
  spark.resize(width, height) → a widget changes its own size
At most ${MOD_LIMITS.files} files and ${MOD_LIMITS.bytes / 1000} KB. The Builder panel shows the mod live, with "Turn on in Spark" and "Publish". Don't write index.html, package.json or a server. When done, tell the user to open the Builder panel and click "Turn on in Spark".`;
}
