/* ============================================================
   Isolated JavaScript runner for the run_javascript tool.
   Code runs in a hidden <iframe sandbox="allow-scripts"> WITHOUT
   allow-same-origin, so it gets an opaque origin: it cannot read the
   app's localStorage (API keys), IndexedDB (folder handles), cookies,
   or the parent DOM. Results come back over postMessage.
   ============================================================ */

export interface JsRunResult {
  logs: string[];
  result?: string;
  error?: string;
  timedOut?: boolean;
}

const RUNNER = `<!doctype html><script>
const fmt = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v, (k, x) => typeof x === "bigint" ? x + "n" : x, 2) ?? String(v); } catch { return String(v); } };
window.addEventListener("message", async (e) => {
  const { id, code } = e.data || {};
  const logs = [];
  const push = (lvl) => (...a) => logs.length < 400 && logs.push((lvl ? lvl + ": " : "") + a.map(fmt).join(" "));
  console.log = push(""); console.info = push("info"); console.warn = push("warn"); console.error = push("error");
  try {
    // indirect eval → global scope; the value of the last expression is returned
    let result = (0, eval)(code);
    if (result && typeof result.then === "function") result = await result;
    parent.postMessage({ id, logs, result: result === undefined ? undefined : fmt(result) }, "*");
  } catch (err) {
    parent.postMessage({ id, logs, error: String(err && err.stack || err) }, "*");
  }
});
</script>`;

export function runJavaScript(code: string, timeoutMs = 5000): Promise<JsRunResult> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.style.display = "none";
    frame.srcdoc = RUNNER;
    const id = Math.random().toString(36).slice(2);
    let settled = false;
    const finish = (r: JsRunResult) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMsg);
      clearTimeout(timer);
      frame.remove(); // also kills infinite loops
      resolve(r);
    };
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.data?.id !== id) return;
      finish({ logs: e.data.logs ?? [], result: e.data.result, error: e.data.error });
    };
    window.addEventListener("message", onMsg);
    const timer = setTimeout(() => finish({ logs: [], timedOut: true, error: `Timed out after ${timeoutMs} ms` }), timeoutMs);
    frame.onload = () => frame.contentWindow?.postMessage({ id, code }, "*");
    document.body.appendChild(frame);
  });
}
