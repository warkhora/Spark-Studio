/* ============================================================
   Headless preview probe — powers read_preview_console,
   capture_preview_screenshot and auto-verify.
   Compiles the workspace and boots it in a hidden, sandboxed iframe (same
   isolation as the visible preview: NO allow-same-origin, and no modals so
   alert() can't block), collects everything it logs through the postMessage
   console bridge, and optionally asks it to snapshot itself (the boot script
   inlines computed styles into an SVG foreignObject and rasterizes it in-frame:
   no nested frames, no network, no access to the parent page).
   ============================================================ */

import { checkable, checkSyntax, formatProblem, type Problem } from "@/core/builder/compile";
import type { Files } from "@/core/workspace/vfs";
import { buildTarget, isSerious, problemOf, uniqueProblems, type Built, type ConsoleItem } from "./builder/sandbox";

export interface ProbeResult {
  ok: boolean;
  logs: ConsoleItem[];
  /** build errors, uncaught errors, files that didn't load, console.error */
  problems: Problem[];
  /** text layout summary (always attempted) */
  metrics?: string;
  /** JPEG data URL (screenshot requests) */
  dataUrl?: string;
  error?: string;
  loadMs?: number;
}

export interface ProbeOptions {
  waitMs: number;
  screenshot: boolean;
  width?: number;
  height?: number;
  session: string;
  storageKey: string;
  /** the session's preview shows this dev server */
  server?: string | null;
  /** the connected folder */
  root?: string | null;
  signal?: AbortSignal;
}

const PROBE_SANDBOX = "allow-scripts allow-forms allow-pointer-lock";

export async function probePreview(files: Files, opts: ProbeOptions): Promise<ProbeResult> {
  let built: Built | null;
  try {
    built = await buildTarget({ key: `probe:${opts.session}`, storageKey: opts.storageKey, files, server: opts.server ?? null, root: opts.root ?? null });
  } catch (e) {
    return { ok: false, logs: [], problems: [], error: `The sandbox couldn't start: ${(e as Error).message}` };
  }
  if (!built) return { ok: false, logs: [], problems: [], error: "Nothing to preview: the workspace has no HTML entry file (index.html)." };
  const broken = built.problems.filter((p) => p.kind === "build");
  if (broken.length) return { ok: false, logs: broken.map((p) => ({ level: "error", text: `Build error: ${formatProblem(p)}`, at: 0 })), problems: built.problems, error: "The site doesn't compile.", loadMs: built.ms };

  const width = Math.min(1600, Math.max(320, opts.width ?? 1024));
  const height = Math.min(1200, Math.max(320, opts.height ?? 720));

  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", PROBE_SANDBOX);
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // on-screen (off-screen cross-origin frames get their timers/rAF throttled), but invisible and inert
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;

  const logs: ConsoleItem[] = [];
  const started = performance.now();
  let loadMs: number | undefined;
  let captureResolve: ((r: { metrics?: string; dataUrl?: string; error?: string }) => void) | null = null;
  const captureId = Math.random().toString(36).slice(2);

  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const d = e.data;
    if (d?.__sparkConsole && d.item) {
      if (logs.length < 400) logs.push({ ...d.item, text: String(d.item.text), at: Number(d.item.at) || 0 });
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
  const problems = () => uniqueProblems([...built.problems, ...logs.map((l) => problemOf(l, built.site)).filter((p): p is Problem => !!p)]);

  try {
    const loaded = new Promise<void>((res) => frame.addEventListener("load", () => res(), { once: true }));
    if (built.url) frame.src = built.url;
    else frame.srcdoc = built.html ?? "";
    document.body.appendChild(frame);
    await Promise.race([loaded, sleep(12_000)]);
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
    return { ok: true, logs, problems: problems(), metrics: capture.metrics, dataUrl: capture.dataUrl, error: capture.error, loadMs };
  } catch (e) {
    return { ok: false, logs, problems: problems(), error: (e as Error).name === "AbortError" ? "Cancelled." : (e as Error).message, loadMs };
  } finally {
    window.removeEventListener("message", onMessage);
    frame.remove();
  }
}

export interface Verdict {
  ok: boolean;
  /** one line for the timeline */
  summary: string;
  /** for the agent when something is wrong */
  report: string;
}

/** Auto-verify: does what the agent just wrote compile and run? null = nothing to check */
export async function verifyWork(files: Files, changed: string[], opts: Omit<ProbeOptions, "waitMs" | "screenshot">): Promise<Verdict | null> {
  const web = /\.(html?|css|m?[jt]sx?|json|svg)$/i;
  const touched = changed.filter((p) => web.test(p) || !files[p]);
  if (!touched.length) return null;
  const r = await probePreview(files, { ...opts, waitMs: 1600, screenshot: false });
  if (opts.signal?.aborted) return null;
  // no page: at least make sure the code parses
  if (!r.ok && !r.problems.length) {
    const code = touched.filter((p) => files[p] && checkable(p));
    if (!code.length || !/Nothing to preview/.test(r.error ?? "")) return null;
    const bad = await checkSyntax(files, code);
    return verdict(bad, `${code.length} file${code.length === 1 ? "" : "s"} checked, no syntax errors`);
  }
  const bad = r.problems.filter(isSerious);
  if (!bad.length && /visible elements \(0\)/.test(r.metrics ?? "") && !/canvas/.test(r.metrics ?? "")) bad.push({ kind: "runtime", text: "The page loads without errors but shows nothing: no element is visible." });
  return verdict(bad, "Compiles and runs without errors");
}

function verdict(problems: Problem[], good: string): Verdict {
  if (!problems.length) return { ok: true, summary: good, report: "" };
  const n = problems.length;
  return { ok: false, summary: `${n} problem${n === 1 ? "" : "s"} found`, report: problems.slice(0, 12).map((p) => `- [${p.kind}] ${formatProblem(p)}`).join("\n") };
}
