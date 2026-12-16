import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "esbuild";
import { defineConfig, type Connect, type Plugin } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------
   Local mirror of the Vercel Functions in api/. The SAME handler files
   run under `vite dev` and `vite preview` (Node ≥ 22.18 strips TS types
   natively), including vercel.json's /api/proxy/* → ?__path= rewrite —
   so proxy, search and fetch behave identically locally and on Vercel.
   ------------------------------------------------------------------ */
const ROUTES: Record<string, string> = {
  "/api/proxy": "api/proxy.ts",
  "/api/search": "api/search.ts",
  "/api/fetch-page": "api/fetch-page.ts",
  "/api/mcp-proxy": "api/mcp-proxy.ts",
};

type Handler = { default: { fetch: (r: Request) => Promise<Response> } };

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sparkApi(): Plugin {
  const mount = (middlewares: Connect.Server) =>
    middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const url = req.url ?? "";
      const route = Object.keys(ROUTES).find((r) => url === r || url.startsWith(`${r}/`) || url.startsWith(`${r}?`));
      if (!route) return next();
      try {
        const mod = (await import(pathToFileURL(path.resolve(root, ROUTES[route])).href)) as Handler;
        let target = url;
        if (route === "/api/proxy" && url.startsWith("/api/proxy/")) {
          const [p, q] = url.slice("/api/proxy/".length).split("?");
          target = `/api/proxy?__path=${encodeURIComponent(p)}${q ? `&${q}` : ""}`;
        }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === "string") headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(", "));
        }
        const hasBody = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
        const ac = new AbortController();
        res.on("close", () => {
          if (!res.writableFinished) ac.abort();
        });
        const request = new Request(`http://${req.headers.host ?? "localhost"}${target}`, {
          method: req.method,
          headers,
          body: hasBody ? new Uint8Array(await readBody(req)) : undefined,
          signal: ac.signal,
        });
        const response = await mod.default.fetch(request);
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        if (response.body) {
          const reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
        }
        res.end();
      } catch (e) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
        }
        res.end(JSON.stringify({ error: `Local API error: ${(e as Error).message}` }));
      }
    });
  return {
    name: "spark-local-api",
    // block bodies: returning a function from these hooks would register it as a post-hook
    configureServer(server) {
      mount(server.middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares);
    },
  };
}

/* The 3D sandbox's engine runs inside a preview frame, so it's a bundle of its own (with three.js and
   the physics in it): the app fetches /sandbox3d.js as text and publishes it into the frame. The
   website shows it too, in a page of its own. */
function sandbox3d(page: boolean): Plugin {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>3D sandbox</title></head><body><script src="/sandbox3d.js"></script></body></html>';
  const bundle = async (minify: boolean) =>
    (await build({ entryPoints: [path.resolve(root, "src/sandbox3d/runtime/main.ts")], bundle: true, minify, write: false, format: "iife", target: "es2022", legalComments: "none", logLevel: "warning" })).outputFiles[0].text;
  return {
    name: "spark-sandbox3d",
    configureServer(server) {
      server.middlewares.use("/sandbox3d.js", async (_req, res) => {
        res.setHeader("content-type", "text/javascript");
        res.end(await bundle(false));
      });
      if (page)
        server.middlewares.use("/sandbox3d.html", (_req, res) => {
          res.setHeader("content-type", "text/html");
          res.end(html);
        });
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: "sandbox3d.js", source: await bundle(true) });
      if (page) this.emitFile({ type: "asset", fileName: "sandbox3d.html", source: html });
    },
  };
}

/* Two products, one codebase:
     vite build                 → dist/          the product website (index.html → src/site)
     vite build --mode desktop  → dist-desktop/  the Spark Studio workspace (desktop.html → src),
                                                 loaded by Electron from app://spark/ */
export default defineConfig(({ mode }) => {
  const desktop = mode === "desktop";
  return {
    plugins: [react(), tailwindcss(), sparkApi(), sandbox3d(!desktop)],
    resolve: { alias: { "@": path.resolve(root, "src") } },
    // Tailwind runs via its Vite plugin; an inline (empty) PostCSS config stops
    // Vite from picking up stray postcss.config files in parent directories.
    css: { postcss: { plugins: [] } },
    // `desktop:dev` loads the page through Electron's app:// scheme, so HMR must be told where the socket lives
    server: desktop ? { port: 5199, strictPort: true, hmr: { protocol: "ws", host: "localhost", clientPort: 5199 } } : undefined,
    build: {
      target: "es2022",
      sourcemap: false,
      chunkSizeWarningLimit: 900,
      outDir: desktop ? "dist-desktop" : "dist",
      // the desktop build also has the Spark Overlay, a second window with its own small page
      rollupOptions: { input: desktop ? { desktop: path.resolve(root, "desktop.html"), overlay: path.resolve(root, "overlay.html") } : path.resolve(root, "index.html") },
    },
  };
});
