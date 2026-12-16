/* Ghosthand's spoken prompts: what's said, as text.
   Whisper on a local or OpenAI-compatible endpoint, Groq's Whisper, or Gemini. Chromium's own
   speech recognition doesn't work in a desktop app, so the audio goes to one of these. */

import { xfetch } from "../platform";
import type { ProviderConfig } from "../providers";

export type SttEngine = "auto" | "endpoint" | "groq" | "gemini";

export interface GhostSettings {
  /** a global hotkey starts and stops a spoken prompt */
  voice: boolean;
  /** Electron accelerator, e.g. Alt+Space */
  hotkey: string;
  stt: SttEngine;
  /** OpenAI-compatible base URL with /audio/transcriptions (a local Whisper server, OpenAI…) */
  sttUrl: string;
  sttKey: string;
  sttModel: string;
  /** Spark Studio's window steps aside when Ghosthand starts working */
  minimize: boolean;
}

export const DEFAULT_GHOST: GhostSettings = { voice: true, hotkey: "Alt+Space", stt: "auto", sttUrl: "", sttKey: "", sttModel: "", minimize: true };

export function normalizeGhost(raw: unknown): GhostSettings {
  const g = (raw && typeof raw === "object" ? raw : {}) as Partial<GhostSettings>;
  const s = (v: unknown, d: string) => (typeof v === "string" ? v.trim() : d);
  return {
    voice: g.voice !== false,
    hotkey: s(g.hotkey, DEFAULT_GHOST.hotkey) || DEFAULT_GHOST.hotkey,
    stt: g.stt === "endpoint" || g.stt === "groq" || g.stt === "gemini" ? g.stt : "auto",
    sttUrl: s(g.sttUrl, ""),
    sttKey: s(g.sttKey, ""),
    sttModel: s(g.sttModel, ""),
    minimize: g.minimize !== false,
  };
}

/** which engine "auto" ends up with, or why none can */
export function sttEngine(g: GhostSettings, providers: Record<string, ProviderConfig>): { engine: Exclude<SttEngine, "auto"> | null; label: string } {
  const has = (k: string) => !!providers[k]?.apiKey?.trim();
  const want = g.stt;
  if (want === "endpoint" || (want === "auto" && g.sttUrl)) return g.sttUrl ? { engine: "endpoint", label: `Whisper at ${hostOf(g.sttUrl)}` } : { engine: null, label: "Add the Whisper endpoint's address" };
  if (want === "groq" || (want === "auto" && has("groq"))) return has("groq") ? { engine: "groq", label: "Groq Whisper (fast, cloud)" } : { engine: null, label: "Connect Groq in Providers first" };
  if (want === "gemini" || (want === "auto" && has("gemini"))) return has("gemini") ? { engine: "gemini", label: "Gemini (cloud)" } : { engine: null, label: "Connect Gemini in Providers first" };
  return { engine: null, label: "Connect Groq or Gemini, or add a local Whisper endpoint" };
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

async function multipart(fd: FormData): Promise<{ body: ArrayBuffer; type: string }> {
  const r = new Response(fd);
  return { body: await r.arrayBuffer(), type: r.headers.get("content-type") ?? "multipart/form-data" };
}

async function whisper(url: string, key: string, model: string, audio: Blob): Promise<string> {
  const fd = new FormData();
  fd.append("file", audio, `prompt.${audio.type.includes("ogg") ? "ogg" : "webm"}`);
  fd.append("model", model);
  fd.append("response_format", "json");
  const { body, type } = await multipart(fd);
  const headers: Record<string, string> = { "content-type": type };
  if (key) headers.authorization = `Bearer ${key}`;
  const res = await xfetch(`${url.replace(/\/+$/, "")}/audio/transcriptions`, { method: "POST", headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`Speech to text failed (${res.status}): ${text.slice(0, 160)}`);
  try {
    return String((JSON.parse(text) as { text?: string }).text ?? "").trim();
  } catch {
    return text.trim();
  }
}

async function gemini(key: string, audio: Blob): Promise<string> {
  const bytes = new Uint8Array(await audio.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const res = await xfetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: audio.type.split(";")[0] || "audio/webm", data: btoa(bin) } }, { text: "Transcribe this spoken instruction exactly, in its own language. Reply with the words only." }] }],
      generationConfig: { temperature: 0 },
    }),
  });
  const j = (await res.json().catch(() => ({}))) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; error?: { message?: string } };
  if (!res.ok) throw new Error(`Speech to text failed (${res.status}): ${j.error?.message ?? ""}`.trim());
  return (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim();
}

export async function transcribe(audio: Blob, g: GhostSettings, providers: Record<string, ProviderConfig>): Promise<string> {
  const { engine, label } = sttEngine(g, providers);
  if (!engine) throw new Error(`No speech to text: ${label} (Settings → Ghosthand).`);
  if (engine === "endpoint") return whisper(g.sttUrl, g.sttKey, g.sttModel || "whisper-1", audio);
  if (engine === "groq") return whisper(providers.groq?.baseUrl?.trim() || "https://api.groq.com/openai/v1", providers.groq!.apiKey, g.sttModel || "whisper-large-v3-turbo", audio);
  return gemini(providers.gemini!.apiKey, audio);
}

/* ---------------- the microphone ---------------- */

export class Recorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stream: MediaStream | null = null;
  private done: ((b: Blob) => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  get active() {
    return !!this.rec;
  }

  async start(maxMs = 120_000, onLimit?: () => void): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.onstop = () => {
      const blob = new Blob(this.chunks, { type: this.rec?.mimeType || "audio/webm" });
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.rec = null;
      this.done?.(blob);
      this.done = null;
    };
    this.rec.start(250);
    this.timer = setTimeout(() => onLimit?.(), maxMs);
  }

  stop(): Promise<Blob> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    return new Promise((resolve) => {
      if (!this.rec) return resolve(new Blob());
      this.done = resolve;
      this.rec.stop();
    });
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.done = null;
    try {
      this.rec?.stop();
    } catch {
      /* stopped */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.rec = null;
    this.stream = null;
  }
}
