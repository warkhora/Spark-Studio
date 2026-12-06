/* ============================================================
   Headless preview probe — powers read_preview_console and
   capture_preview_screenshot.
   Boots the workspace in a hidden, sandboxed iframe (same isolation as the
   visible Preview: NO allow-same-origin, and no modals so alert() can't
   block), collects everything it logs through the postMessage console
   bridge, and optionally asks it to snapshot itself (the boot script inlines
   computed styles into an SVG foreignObject and rasterizes it in-frame — no
   nested frames, no network, no access to the parent page).
   ============================================================ */

import type { Files } from "@/core/workspace/vfs";
import { buildPreview } from "./previewBuild";

export interface ProbeLog {
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  at: number;
}

export interface ProbeResult {
  ok: boolean;
  logs: ProbeLog[];
  /** text layout summary (always attempted) */
  metrics?: string;
  /** JPEG data URL (screenshot requests) */
  dataUrl?: string;
  error?: string;
  loadMs?: number;
}

const PROBE_SANDBOX = "allow-scripts allow-forms allow-pointer-lock";

export async function probePreview(
  files: Files,
  opts: { waitMs: number; screenshot: boolean; width?: number; height?: number; storageKey?: string; signal?: AbortSignal }
): Promise<ProbeResult> {
  const html = buildPreview(files, opts.storageKey);
  if (!html) return { ok: false, logs: [], error: "Nothing to preview: the workspace has no HTML entry file (index.html)." };

  const width = Math.min(1600, Math.max(320, opts.width ?? 1024));
  const height = Math.min(1200, Math.max(320, opts.height ?? 720));

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", PROBE_SANDBOX);
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // on-screen (off-screen cross-origin frames get their timers/rAF throttled), but invisible and inert
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;

  const logs: ProbeLog[] = [];
  const started = performance.now();
  let loadMs: number | undefined;
  let captureResolve: ((r: { metrics?: string; dataUrl?: string; error?: string }) => void) | null = null;
  const captureId = Math.random().toString(36).slice(2);

  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const d = e.data;
    if (d?.__sparkConsole && d.item) {
      if (logs.length < 400) logs.push({ level: d.item.level, text: String(d.item.text), at: Number(d.item.at) || 0 });
    } else if (d?.__sparkCaptureResult && d.id === captureId) captureResolve?.(d);
  };
  window.addEventListener("message", onMessage);

  const sleep = (ms: number) =>
    new Promise<void>((res, rej) => {
      const t = setTimeout(res, ms);
      opts.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        rej(new DOMException("aborted", "AbortError"));
      });
    });

  try {
    const loaded = new Promise<void>((res) => frame.addEventListener("load", () => res(), { once: true }));
    frame.srcdoc = html;
    document.body.appendChild(frame);
    await Promise.race([loaded, sleep(10_000)]);
    loadMs = Math.round(performance.now() - started);
    await sleep(Math.min(8000, Math.max(300, opts.waitMs)));

    type Capture = { metrics?: string; dataUrl?: string; error?: string };
    const capture = await Promise.race<Capture>([
      new Promise<Capture>((res) => {
        captureResolve = res;
        frame.contentWindow?.postMessage({ __sparkCapture: true, id: captureId, image: opts.screenshot }, "*");
      }),
      sleep(opts.screenshot ? 15_000 : 4000).then(() => ({ error: "The preview didn't answer the capture request (it may be frozen in a busy loop)." })),
    ]);
    return { ok: true, logs, metrics: capture.metrics, dataUrl: capture.dataUrl, error: capture.error, loadMs };
  } catch (e) {
    return { ok: false, logs, error: (e as Error).name === "AbortError" ? "Cancelled." : (e as Error).message, loadMs };
  } finally {
    window.removeEventListener("message", onMessage);
    frame.remove();
  }
}

/** compact console transcript for the model */
export function formatLogs(logs: ProbeLog[]): string {
  if (!logs.length) return "(no console output)";
  return logs.map((l) => `[${l.level}] ${(l.at / 1000).toFixed(2)}s  ${l.text}`).join("\n").slice(0, 16_000);
}
