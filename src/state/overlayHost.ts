/* ============================================================
   The app page's side of the Spark Overlay (electron/overlay.cjs).

   The overlay is a thin client: this module publishes what it shows (models, SparkBuddies,
   Ghosthand, DeskShare and the conversation's progress) and carries out what it asks for.
   Its conversations are ordinary sessions, so they're in the sidebar too:
     - target "model": a Code session with "This computer" (the terminal) switched on;
     - target a SparkBuddy: that buddy's own session, persona and all.
   ============================================================ */

import { effortSupport, type Effort } from "@/core/effort";
import { readPalette } from "@/ui/palette";
import { formatModelDisplayName } from "@/core/modelName";
import { desktop } from "@/core/platform";
import { BUILTIN_ORDER, kindOf, modelListFor, shortOf } from "@/core/providers";
import { activeStops, classifyTheme, hexToRgb, rgbToHsl, hslToRgb, rgbToHex } from "@/core/theme";
import type { Attachment, Block, UiMessage } from "@/core/types";
import type { OverlayCmd, OverlayLine, OverlayState } from "@/overlay/protocol";
import { deskFrame, deskShare } from "./deskshare";
import { ghostSupported, ghostWhyNot, useGhost } from "./ghost";
import { toggleGhosthand } from "./ghostControl";
import { selectModel, useStore } from "./store";

const SID_KEY = "spark.overlay.sid";
const TARGET_KEY = "spark.overlay.target";
/** the "This computer" tool group: the model runs terminal commands directly */
const TERMINAL = ["run_local_command", "start_dev_server", "read_process_logs", "stop_process", "local_read_file", "local_write_file", "local_list_dir"];

/** builtin themes are dark or grey: the sweep gets colors that glow */
const BEAMS: Record<string, string[]> = {
  ash: ["#f5b544", "#ffe6a8"],
  black: ["#ffffff", "#9ca3af"],
  night: ["#a78bfa", "#6366f1", "#e0d7ff"],
  aurora: ["#2dd4bf", "#a7f3d0", "#f472b6"],
  sunset: ["#fb923c", "#f472b6", "#fde68a"],
  cyber: ["#f0abfc", "#22d3ee", "#a78bfa", "#f472b6"],
  forest: ["#34d399", "#bef264"],
  ocean: ["#38bdf8", "#2dd4bf", "#bae6fd"],
  light: ["#3b82f6", "#a855f7", "#f59e0b"],
};

/** a theme's own colors, lifted until they glow on glass */
const glow = (hex: string) => {
  const [h, s, l] = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb([h, Math.max(s, 55), Math.min(78, Math.max(l, 62))]));
};

let sid: string | null = localStorage.getItem(SID_KEY);
let target = localStorage.getItem(TARGET_KEY) || "model";
let effort: Effort | undefined;
let epoch = 0;
/** where the overlay's view of a buddy's conversation starts (New chat) */
let since = 0;
/** the app answered an overlay command with an error toast (no key, task running…): shown in the overlay */
let notice: { text: string; at: number } | null = null;
let lastCmd = 0;

const save = () => {
  if (sid) localStorage.setItem(SID_KEY, sid);
  else localStorage.removeItem(SID_KEY);
  localStorage.setItem(TARGET_KEY, target);
};

/* ---------------- what the overlay shows ---------------- */

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function lineOf(b: Block): OverlayLine | null {
  if (b.type === "tool") {
    const verb = b.name.includes("command") || b.name.includes("dev_server") ? "Running terminal" : "";
    const text = b.summary?.trim() || b.name.replace(/_/g, " ");
    return { id: b.id, text: clip(verb && !/^run/i.test(text) ? `${verb}: ${text}` : text, 140), state: b.status === "failed" ? "failed" : b.status === "running" ? "running" : "done" };
  }
  if (b.type === "file") {
    const verb = b.op === "create" ? "Writing" : b.op === "delete" ? "Deleting" : "Editing";
    return { id: b.id, text: clip(`${verb} ${b.path}`, 140), state: b.status === "failed" ? "failed" : b.status === "synced" ? "done" : "running" };
  }
  if (b.type === "agents") return { id: b.id, text: clip(`Working with ${b.agents.length} agents: ${b.title}`, 140), state: "running" };
  return null;
}

function conversation(st: ReturnType<typeof useStore.getState>): OverlayState["conv"] {
  const empty = { sid, title: "", epoch, busy: false, prompt: "", lines: [], text: "", status: "", error: "", ask: null };
  const s = sid ? st.sessions.find((x) => x.id === sid) : undefined;
  if (!s) return empty;
  const msgs = s.messages.slice(target === "model" ? 0 : since);
  const lastUser = [...msgs].reverse().find((m) => m.role === "user" && !m.told);
  const last: UiMessage | undefined = [...msgs].reverse().find((m) => m.role === "assistant");
  if (!last) return { ...empty, title: s.title, prompt: lastUser?.text ?? "" };
  const blocks = last.blocks ?? [];
  const lines: OverlayLine[] = [];
  let text = "";
  let error = "";
  let ask: OverlayState["conv"]["ask"] = null;
  for (const b of blocks) {
    const l = lineOf(b);
    if (l) lines.push(l);
    if (b.type === "text") text += (text ? "\n\n" : "") + b.text;
    if (b.type === "notice" && b.tone === "error") error = b.text;
    if (b.type === "permission" && !b.decision) ask = { id: b.id, title: b.action, detail: b.target };
    if (b.type === "approval" && !b.decision) ask = { id: b.id, title: b.action, detail: b.detail };
  }
  const busy = st.running === s.id;
  if (busy && !text && !lines.some((l) => l.state === "running")) lines.push({ id: "thinking", text: blocks.some((b) => b.type === "reasoning") ? "Thinking…" : "Working…", state: "running" });
  return { sid: s.id, title: s.title, epoch, busy, prompt: clip(lastUser?.text ?? "", 300), lines: lines.slice(-40), text, status: last.status ?? "", error, ask };
}

function snapshot(): OverlayState {
  const st = useStore.getState();
  const set = st.settings;
  const provider = set.provider;
  const cfg = set.providers[provider];
  const model = selectModel(st);
  const ids = [...BUILTIN_ORDER.filter((p) => set.providers[p]?.apiKey), ...Object.keys(set.providers).filter((k) => k.startsWith("custom:") && set.providers[k]?.baseUrl)];
  if (!ids.includes(provider)) ids.unshift(provider);
  const providers = ids.map((id) => {
    const c = set.providers[id];
    const models = modelListFor(kindOf(id), c)
      .slice(0, 60)
      .map((m) => ({ id: m.id, label: m.label || formatModelDisplayName(m.id) }));
    const chosen = id === provider ? model : set.models[id];
    if (chosen && !models.some((m) => m.id === chosen)) models.unshift({ id: chosen, label: formatModelDisplayName(chosen) });
    return { id, label: shortOf(id, c), models };
  });
  const support = effortSupport(kindOf(provider), model, cfg);
  const session = sid ? st.sessions.find((x) => x.id === sid) : undefined;
  const custom = set.customThemes.find((t) => t.id === set.theme);
  const beam = custom ? activeStops(custom).map(glow) : (BEAMS[set.theme] ?? BEAMS.ash);
  const mode = custom ? classifyTheme(custom) : set.theme === "light" ? "light" : "dark";
  const buddies = st.sessions.filter((x) => x.buddy).map((x) => ({ id: x.id, name: `${x.buddy!.icon ? `${x.buddy!.icon} ` : ""}${x.buddy!.name}` }));
  if (target !== "model" && !buddies.some((b) => b.id === target)) target = "model";
  const g = useGhost.getState();
  const conv = conversation(st);
  if (notice && Date.now() - notice.at < 12_000 && !conv.busy && !conv.error) conv.error = notice.text;
  return {
    theme: { mode, beam: beam.length ? beam : BEAMS.ash, palette: readPalette() },
    providers,
    provider,
    model,
    efforts: support ? ["auto", ...support.levels] : null,
    effort: effort ?? session?.effort ?? set.effort ?? "auto",
    target,
    buddies,
    ghost: { supported: ghostSupported, why: ghostWhyNot, armed: !!sid && g.armed === sid, status: g.status },
    share: deskShare.on,
    conv,
    passthrough: !!sid && g.armed === sid && conv.busy,
  };
}

/* ---------------- what the overlay asks for ---------------- */

/** the overlay's conversation, made when it's first needed */
function ensureSession(): string {
  const st = useStore.getState();
  if (target !== "model") {
    sid = target;
    save();
    return sid;
  }
  const s = sid ? st.sessions.find((x) => x.id === sid) : undefined;
  if (s && !s.buddy) return s.id;
  st.newSession("code");
  sid = useStore.getState().activeId;
  useStore.getState().setTools(TERMINAL, true, sid);
  save();
  return sid;
}

const image = (name: string, dataUrl: string, size: number): Attachment => ({ id: Math.random().toString(36).slice(2, 12), name, kind: "image", mime: dataUrl.slice(5, dataUrl.indexOf(";")) || "image/jpeg", size, dataUrl });

async function handle(cmd: OverlayCmd) {
  const st = useStore.getState();
  if (cmd.type !== "frame" && cmd.type !== "wake" && cmd.type !== "hello") {
    lastCmd = Date.now();
    notice = null;
  }
  switch (cmd.type) {
    case "send": {
      const text = String(cmd.text ?? "").slice(0, 100_000);
      const images = (Array.isArray(cmd.images) ? cmd.images : []).filter((i) => typeof i?.dataUrl === "string" && i.dataUrl.startsWith("data:image/")).slice(0, 8);
      if (!text.trim() && !images.length) return;
      const id = ensureSession();
      useStore.getState().selectSession(id);
      if (target === "model" && effort) useStore.getState().setSessionEffort(effort === "auto" ? undefined : effort);
      const attachments = images.map((i) => image(i.name || "Screenshot.jpg", i.dataUrl, i.size || Math.round(i.dataUrl.length * 0.75)));
      if (deskShare.on) {
        deskShare.sid = id;
        const f = await deskFrame();
        if (f) attachments.push(image(`DeskShare ${new Date(f.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.jpg`, f.dataUrl, Math.round(f.dataUrl.length * 0.75)));
      }
      // Ghosthand types into the app under the overlay, not into the overlay
      if (useGhost.getState().armed === id) void desktop?.overlay?.yieldFocus();
      await useStore.getState().send(text || "(see the screenshot)", attachments);
      return;
    }
    case "stop":
      if (sid && st.running === sid) st.stop();
      return;
    case "new":
      if (sid && st.running === sid) return st.toast("Stop the running task before starting a new chat.", "error");
      epoch++;
      if (target === "model") sid = null;
      else since = st.sessions.find((x) => x.id === target)?.messages.length ?? 0;
      save();
      return;
    case "target":
      if (cmd.target === target) return;
      target = cmd.target === "model" || st.sessions.some((x) => x.id === cmd.target && x.buddy) ? cmd.target : "model";
      sid = target === "model" ? null : target;
      since = target === "model" ? 0 : (st.sessions.find((x) => x.id === target)?.messages.length ?? 0);
      epoch++;
      save();
      return;
    case "model":
      if (st.running) return st.toast("The model can't change while a task runs.", "error");
      if (cmd.provider && cmd.provider !== st.settings.provider && st.settings.providers[cmd.provider]) st.updateSettings({ provider: cmd.provider });
      if (cmd.model) useStore.getState().setModel(cmd.model);
      return;
    case "effort":
      effort = cmd.effort as Effort;
      return;
    case "ghost": {
      const id = ensureSession();
      toggleGhosthand(id);
      return;
    }
    case "share":
      deskShare.on = !!cmd.on;
      deskShare.sid = deskShare.on ? (sid ?? null) : null;
      return;
    case "decide":
      st.decidePermission(cmd.id, cmd.decision === "once" ? "once" : "deny");
      return;
    case "open":
      if (sid) st.selectSession(sid);
      return;
    default:
      return;
  }
}

/* ---------------- wiring ---------------- */

export function initOverlayHost(): () => void {
  const bridge = desktop?.overlay;
  if (!bridge) return () => undefined;
  let timer = 0;
  let last = "";
  const push = () => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      const snap = snapshot();
      const json = JSON.stringify(snap);
      if (json === last) return;
      last = json;
      void bridge.publish(snap).catch(() => undefined);
    }, 60);
  };
  bridge.onCommand((cmd) => {
    void handle(cmd as OverlayCmd)
      .catch((e) => useStore.getState().toast(`Spark Overlay: ${(e as Error).message}`, "error"))
      .finally(push);
  });
  const offStore = useStore.subscribe((now, before) => {
    // an error toast right after an overlay command is the overlay's to show
    if (now.toasts !== before.toasts && Date.now() - lastCmd < 3000) {
      const t = now.toasts.find((x) => x.tone === "error" && !before.toasts.some((y) => y.id === x.id));
      if (t) {
        notice = { text: t.text, at: Date.now() };
        window.setTimeout(push, 12_100);
      }
    }
    push();
  });
  const offGhost = useGhost.subscribe(push);
  // hello: the overlay's queued commands follow
  last = "";
  push();
  return () => {
    offStore();
    offGhost();
    window.clearTimeout(timer);
  };
}
