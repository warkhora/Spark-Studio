/* Bundles the API handlers the desktop app runs locally (page reader, remote-MCP client).
   api/search is NOT bundled: it needs the server-side search key, so the app calls the website. */
import { build } from "esbuild";

await build({
  entryPoints: ["api/fetch-page.ts", "api/mcp-proxy.ts"],
  outdir: "electron/server",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
});

/* The page that signs in to a Spark account with Google, shown in the system browser (electron/account.cjs). */
await build({
  entryPoints: { signin: "src/desktop-signin/page.ts" },
  outdir: "electron/server",
  bundle: true,
  minify: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
});
