import { useCallback, useEffect, useRef, useState } from "react";
import { xfetch } from "@/core/platform";
import { LOCAL_PRESETS, newCustomKey, type LocalKind, type ProviderKey } from "@/core/providers";
import { useStore } from "@/state/store";
import { IconCheck } from "../icons";
import { Button, cx, Field, inputCls, Modal } from "../primitives";

/* ============================================================
   Free models: Ollama and LM Studio on this computer, any other local
   OpenAI-compatible server, and a Cloud GPU on Google Colab. They are custom
   presets marked `local`, so every token they use costs $0.
   ============================================================ */

type Found = { models: string[] } | null;

/** GET {base}/models within a second and a half: is anything there? */
async function probe(base: string, token = ""): Promise<{ ok: boolean; models: string[]; status: number | null }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await xfetch(`${base.replace(/\/+$/, "")}/models`, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: ctrl.signal });
    if (!res.ok) return { ok: false, models: [], status: res.status };
    const j = (await res.json().catch(() => ({}))) as { data?: { id?: string }[]; models?: { id?: string; name?: string }[] };
    const list = (j.data ?? j.models ?? []).map((m) => (m as { id?: string; name?: string }).id ?? (m as { name?: string }).name ?? "").filter(Boolean);
    return { ok: true, models: list, status: res.status };
  } catch {
    return { ok: false, models: [], status: null };
  } finally {
    clearTimeout(t);
  }
}

/** looks for Ollama and LM Studio on their usual ports */
export function useLocalDiscovery() {
  const [found, setFound] = useState<Record<"ollama" | "lmstudio", Found>>({ ollama: null, lmstudio: null });
  const [busy, setBusy] = useState(false);
  const scan = useCallback(async () => {
    setBusy(true);
    const [o, l] = await Promise.all([probe(LOCAL_PRESETS.ollama.baseUrl), probe(LOCAL_PRESETS.lmstudio.baseUrl)]);
    setFound({ ollama: o.ok ? { models: o.models } : null, lmstudio: l.ok ? { models: l.models } : null });
    setBusy(false);
  }, []);
  useEffect(() => {
    void scan();
  }, [scan]);
  return { found, busy, scan };
}

/** the preset for this kind, made if it isn't there yet; then checked, and made the active provider */
export async function connectLocal(kind: LocalKind, opts: { baseUrl?: string; apiKey?: string; name?: string } = {}): Promise<{ key: ProviderKey; ok: boolean; message: string }> {
  const st = useStore.getState();
  const existing = kind === "local" ? undefined : Object.entries(st.settings.providers).find(([k, c]) => k.startsWith("custom:") && c?.local === kind)?.[0];
  const key = existing ?? newCustomKey();
  const preset = LOCAL_PRESETS[kind];
  const prev = st.settings.providers[key];
  st.setProviderConfig(key, {
    apiKey: opts.apiKey ?? prev?.apiKey ?? "",
    name: opts.name ?? prev?.name ?? preset.name,
    baseUrl: (opts.baseUrl ?? prev?.baseUrl ?? preset.baseUrl).trim().replace(/\/+$/, ""),
    local: kind,
  });
  const r = await useStore.getState().validateProvider(key);
  if (r.ok) useStore.getState().updateSettings({ provider: key });
  return { key, ok: r.ok, message: r.message };
}

const INSTALL: Record<"ollama" | "lmstudio", { url: string; how: string }> = {
  ollama: { url: "https://ollama.com/download", how: "Install it, then run a model once, e.g. ollama run qwen3:8b." },
  lmstudio: { url: "https://lmstudio.ai", how: "Download a model, then turn on the server in the Developer tab." },
};

/** the free options, one row each */
export function LocalProviders({ onConnected, compact }: { onConnected?: (key: ProviderKey) => void; compact?: boolean }) {
  const { found, busy, scan } = useLocalDiscovery();
  const providers = useStore((s) => s.settings.providers);
  const toast = useStore((s) => s.toast);
  const [working, setWorking] = useState<LocalKind | null>(null);
  const [gpu, setGpu] = useState(false);
  const [custom, setCustom] = useState(false);
  const connected = (kind: LocalKind) => Object.values(providers).some((c) => c?.local === kind && c.validatedAt);
  const go = async (kind: LocalKind) => {
    setWorking(kind);
    const r = await connectLocal(kind);
    setWorking(null);
    toast(r.ok ? `${LOCAL_PRESETS[kind].name} connected. ${r.message}` : `${LOCAL_PRESETS[kind].name}: ${r.message}`, r.ok ? "success" : "error");
    if (r.ok) onConnected?.(r.key);
  };
  const row = (kind: "ollama" | "lmstudio") => {
    const f = found[kind];
    const done = connected(kind);
    return (
      <div key={kind} className="flex items-center gap-3 rounded-lg border border-line px-3.5 py-2.5">
        <span className={cx("size-2 flex-none rounded-full", f ? "bg-ok" : "bg-dim")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            {LOCAL_PRESETS[kind].name}
            <span className="rounded-full border border-ok/30 px-1.5 text-[10.5px] font-normal text-ok-fg">$0</span>
          </div>
          <div className="truncate text-[11.5px] text-faint">
            {busy ? "Looking…" : f ? `Running on ${LOCAL_PRESETS[kind].baseUrl.replace(/^https?:\/\//, "").replace(/\/v1$/, "")} · ${f.models.length} model${f.models.length === 1 ? "" : "s"}` : `Not running. ${INSTALL[kind].how}`}
          </div>
        </div>
        {f ? (
          <Button size="sm" variant={done ? "ghost" : "primary"} disabled={working != null} onClick={() => void go(kind)}>
            {working === kind ? "Connecting…" : done ? "Refresh models" : "Connect"}
          </Button>
        ) : (
          <a href={INSTALL[kind].url} target="_blank" rel="noopener noreferrer" className="text-[12px] text-muted underline underline-offset-2 hover:text-fg">
            Get {LOCAL_PRESETS[kind].name}
          </a>
        )}
      </div>
    );
  };
  return (
    <div className={cx("space-y-2", compact && "space-y-1.5")}>
      {row("ollama")}
      {row("lmstudio")}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" variant="outline" onClick={() => setGpu(true)}>
          Connect Cloud GPU
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setCustom(true)}>
          Other local endpoint
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void scan()}>
          {busy ? "Looking…" : "Look again"}
        </Button>
      </div>
      <CloudGpuDialog open={gpu} onClose={() => setGpu(false)} onConnected={onConnected} />
      <EndpointDialog open={custom} onClose={() => setCustom(false)} onConnected={onConnected} />
    </div>
  );
}

/** any OpenAI-compatible server on this machine or the local network */
function EndpointDialog({ open, onClose, onConnected }: { open: boolean; onClose: () => void; onConnected?: (key: ProviderKey) => void }) {
  const [name, setName] = useState("Local endpoint");
  const [url, setUrl] = useState(LOCAL_PRESETS.local.baseUrl);
  const [token, setToken] = useState("");
  const [state, setState] = useState<{ busy: boolean; msg: string | null; ok: boolean }>({ busy: false, msg: null, ok: false });
  const connect = async () => {
    setState({ busy: true, msg: null, ok: false });
    const r = await connectLocal("local", { baseUrl: url, apiKey: token.trim(), name: name.trim() || "Local endpoint" });
    setState({ busy: false, msg: r.message, ok: r.ok });
    if (r.ok) {
      onConnected?.(r.key);
      onClose();
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Other local endpoint" subtitle="vLLM, llama.cpp, Jan, LocalAI or anything that speaks the OpenAI API. Counted at $0." width="max-w-lg">
      <div className="space-y-4 p-6">
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Base URL" hint="Up to and including /v1.">
          <input value={url} onChange={(e) => setUrl(e.target.value)} className={cx(inputCls, "font-mono text-[12.5px]")} spellCheck={false} />
        </Field>
        <Field label="API key (optional)">
          <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" className={cx(inputCls, "font-mono text-[12.5px]")} />
        </Field>
        {state.msg && <p className={cx("text-[12.5px]", state.ok ? "text-ok-fg" : "text-bad-fg")}>{state.msg}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!url.trim() || state.busy} onClick={() => void connect()}>
            {state.busy ? "Testing…" : "Test & connect"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- Cloud GPU (Google Colab) ---------------- */

/** pasted into one Colab cell: Ollama on the free GPU, a token check in front of it, and a public tunnel */
export const COLAB_SNIPPET = `# Spark Studio · Cloud GPU
# In Colab: Runtime > Change runtime type > T4 GPU, then run this cell.
MODEL = "qwen2.5-coder:7b"   # any model from ollama.com/library that fits the GPU
TOKEN = ""                    # leave empty to get a random one

import os, re, secrets, subprocess, threading, time, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = TOKEN or secrets.token_urlsafe(18)
subprocess.run("apt-get -qq install -y pciutils lshw > /dev/null && curl -fsSL https://ollama.com/install.sh | sh > /dev/null", shell=True, check=True)
subprocess.Popen(["ollama", "serve"], env={**os.environ, "OLLAMA_HOST": "127.0.0.1:11434"}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(5)
subprocess.run(["ollama", "pull", MODEL], check=True)

# only requests that carry the token reach the model
class Gate(BaseHTTPRequestHandler):
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "authorization, content-type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()
    def relay(self):
        if self.headers.get("Authorization", "") != "Bearer " + TOKEN:
            self.send_response(401); self.cors(); self.end_headers(); return
        n = int(self.headers.get("Content-Length") or 0)
        req = urllib.request.Request("http://127.0.0.1:11434" + self.path, data=self.rfile.read(n) if n else None,
                                     method=self.command, headers={"Content-Type": "application/json"})
        try: r = urllib.request.urlopen(req, timeout=900)
        except urllib.error.HTTPError as e: r = e
        self.send_response(r.status); self.cors()
        self.send_header("Content-Type", r.headers.get("Content-Type", "application/json")); self.end_headers()
        while chunk := r.read1(65536): self.wfile.write(chunk); self.wfile.flush()
    do_GET = do_POST = relay
    def log_message(self, *a): pass

threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", 8000), Gate).serve_forever, daemon=True).start()

subprocess.run("wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O cloudflared && chmod +x cloudflared", shell=True, check=True)
tunnel = subprocess.Popen(["./cloudflared", "tunnel", "--url", "http://127.0.0.1:8000", "--no-autoupdate"], stderr=subprocess.PIPE, text=True)
for line in tunnel.stderr:
    if m := re.search(r"https://[\\w-]+\\.trycloudflare\\.com", line):
        print("\\nPaste these into Spark Studio:\\n  Endpoint URL:", m.group(0) + "/v1", "\\n  API token:   ", TOKEN)
        break
`;

/** set up a free Colab GPU and connect to it */
export function CloudGpuDialog({ open, onClose, onConnected }: { open: boolean; onClose: () => void; onConnected?: (key: ProviderKey) => void }) {
  const existing = useStore((s) => Object.values(s.settings.providers).find((c) => c?.local === "colab"));
  const [url, setUrl] = useState(existing?.baseUrl ?? "");
  const [token, setToken] = useState(existing?.apiKey ?? "");
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<{ busy: boolean; msg: string | null; ok: boolean }>({ busy: false, msg: null, ok: false });
  const pre = useRef<HTMLPreElement>(null);
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(COLAB_SNIPPET);
      ok = true;
    } catch {
      // no clipboard permission: select the code, and try the older way
      const el = pre.current;
      if (el) {
        const r = document.createRange();
        r.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
        try {
          ok = document.execCommand("copy");
        } catch {
          ok = false;
        }
      }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else setState({ busy: false, ok: false, msg: "Couldn't copy. The code is selected: press Ctrl+C." });
  };
  const base = url.trim().replace(/\/+$/, "");
  const fixed = base && !/\/v1$/.test(base) ? `${base}/v1` : base;
  const connect = async () => {
    if (!/^https:\/\//i.test(fixed)) return setState({ busy: false, ok: false, msg: "The endpoint URL starts with https://, as Colab prints it." });
    setState({ busy: true, msg: null, ok: false });
    const r = await connectLocal("colab", { baseUrl: fixed, apiKey: token.trim(), name: "Cloud GPU (Colab)" });
    setState({ busy: false, ok: r.ok, msg: r.ok ? r.message : `${r.message} Is the Colab cell still running?` });
    if (r.ok) {
      onConnected?.(r.key);
      window.setTimeout(onClose, 900);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Connect Cloud GPU" subtitle="Run an open model on a free Google Colab GPU and use it from Spark Studio. Counted at $0." width="max-w-2xl">
      <ol className="cloud-gpu space-y-5 p-6 text-[13px]">
        <li className="flex gap-3">
          <Step n={1} />
          <div className="min-w-0 flex-1">
            <p className="font-medium">Open a new Colab notebook with a GPU</p>
            <p className="mt-0.5 text-[12.5px] text-faint">
              <a href="https://colab.research.google.com/#create=true" target="_blank" rel="noopener noreferrer" className="text-muted underline underline-offset-2 hover:text-fg">
                Open Google Colab
              </a>
              , then Runtime, Change runtime type, T4 GPU.
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <Step n={2} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium">Paste this into a cell and run it</p>
              <Button size="sm" variant={copied ? "ghost" : "primary"} onClick={() => void copy()}>
                {copied ? (
                  <>
                    <IconCheck size={13} className="mr-1 inline" />
                    Copied
                  </>
                ) : (
                  "Copy code"
                )}
              </Button>
            </div>
            <p className="mt-0.5 text-[12.5px] text-faint">It installs Ollama, downloads the model, puts a token check in front of it and opens a tunnel. It takes a few minutes, then prints a URL and a token.</p>
            <pre ref={pre} className="mt-2 max-h-48 overflow-auto rounded-lg border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-muted">{COLAB_SNIPPET}</pre>
          </div>
        </li>
        <li className="flex gap-3">
          <Step n={3} />
          <div className="min-w-0 flex-1 space-y-3">
            <p className="font-medium">Paste what it printed</p>
            <Field label="Endpoint URL">
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://something.trycloudflare.com/v1" className={cx(inputCls, "font-mono text-[12.5px]")} spellCheck={false} />
            </Field>
            <Field label="API token" hint="Optional for endpoints without one. Stays on this computer.">
              <input value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" className={cx(inputCls, "font-mono text-[12.5px]")} />
            </Field>
            {state.msg && (
              <p role="status" className={cx("text-[12.5px]", state.ok ? "text-ok-fg" : "text-bad-fg")}>
                {state.msg}
              </p>
            )}
            <div className="flex justify-end">
              <Button variant="primary" disabled={!url.trim() || state.busy} onClick={() => void connect()}>
                {state.busy ? "Testing…" : "Test & connect"}
              </Button>
            </div>
          </div>
        </li>
      </ol>
    </Modal>
  );
}

const Step = ({ n }: { n: number }) => <span className="grid size-6 flex-none place-items-center rounded-full border border-line-strong text-[12px] tabular-nums text-muted">{n}</span>;
