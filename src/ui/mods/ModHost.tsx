/* Where mods run: their background behind the app, their widgets floating over it, their
   tokens on the page, and the one bridge (SparkModAPI) their frames can talk to.

   Every frame is <iframe sandbox="allow-scripts"> with a srcdoc: an opaque origin, so it can't
   read this page, its storage or its cookies, and Electron answers IPC only from the top frame.
   Its own CSP blocks the network. If a frame navigates anywhere, the mod is stopped. */

import { noteModCall } from "@/state/doctor";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useShallow } from "zustand/react/shallow";
import { checkTokens, frameDoc, tokensCss, type ModWidget } from "@/core/mods/mod";
import { modData, runningMods, setModData, useMods, type InstalledMod } from "@/state/mods";
import { useStore } from "@/state/store";
import { IconX } from "../icons";

const SANDBOX = "allow-scripts";

/* ---------------- the bridge ---------------- */

interface FrameInfo {
  mod: string;
  widget?: string;
  /** a preview in Code mode: it can read and store, but changes nothing in Spark */
  preview?: { name: string; data: Record<string, unknown> };
}
const frames = new Map<Window, FrameInfo>();
const listeners = new Map<Window, Set<string>>();
const counts = new Map<string, { at: number; n: number; toastAt: number }>();

const post = (w: Window, msg: Record<string, unknown>) => {
  try {
    w.postMessage({ __sparkHost: 1, ...msg }, "*");
  } catch {
    /* the frame is gone */
  }
};

/** what a mod may know: nothing about files, keys, accounts or other people */
function snapshot() {
  const st = useStore.getState();
  const session = st.sessions.find((s) => s.id === st.activeId);
  let input = 0;
  let output = 0;
  for (const m of session?.messages ?? []) {
    input += m.usage?.input ?? 0;
    output += m.usage?.output ?? 0;
  }
  return {
    view: st.view,
    mode: session?.mode ?? "chat",
    appearance: document.documentElement.dataset.mode === "light" ? "light" : "dark",
    busy: !!st.running,
    messages: session?.messages.length ?? 0,
    tokens: { input, output },
  };
}

function handle(e: MessageEvent) {
  const w = e.source as Window | null;
  const info = w ? frames.get(w) : undefined;
  const d = e.data as { __sparkMod?: number; id?: number; op?: string; args?: unknown[] } | null;
  if (!w || !info || !d || d.__sparkMod !== 1 || typeof d.op !== "string") return;
  const reply = (value?: unknown, error?: string) => {
    // Token Doctor: how busy each installed mod is
    if (!info.preview) noteModCall(info.mod, !error);
    return typeof d.id === "number" && post(w, { id: d.id, value, error });
  };
  const mods = useMods.getState();
  const mod = info.preview ? { manifest: { name: info.preview.name } } : runningMods(mods).find((m) => m.manifest.id === info.mod);
  if (!mod) return reply(undefined, "This mod is off.");
  const preview = info.preview;
  // 40 calls a second is plenty for anything a mod should do
  const now = Date.now();
  const c = counts.get(info.mod) ?? { at: now, n: 0, toastAt: 0 };
  if (now - c.at > 1000) {
    c.at = now;
    c.n = 0;
  }
  counts.set(info.mod, c);
  if (++c.n > 40) return reply(undefined, "Too many calls. Slow down.");
  const args = Array.isArray(d.args) ? d.args : [];
  try {
    switch (d.op) {
      case "toast": {
        if (now - c.toastAt < 4000) return reply(undefined, "One notification every few seconds.");
        c.toastAt = now;
        const kind = args[1] === "success" || args[1] === "error" ? args[1] : "info";
        useStore.getState().toast(`${mod.manifest.name}: ${String(args[0] ?? "").slice(0, 140)}`, kind);
        return reply(true);
      }
      case "setTokens": {
        const { tokens, refused } = checkTokens(args[0]);
        if (!preview) mods.setLive(info.mod, { ...mods.live[info.mod], ...tokens });
        return reply({ applied: Object.keys(tokens), refused });
      }
      case "resetTokens":
        if (!preview) mods.setLive(info.mod, null);
        return reply(true);
      case "getState":
        return reply(snapshot());
      case "subscribe": {
        const ev = String(args[0]);
        if (ev !== "state") return reply(undefined, `There's no "${ev}" event.`);
        const set = listeners.get(w) ?? new Set();
        set.add(ev);
        listeners.set(w, set);
        post(w, { event: "state", value: snapshot() });
        return reply(true);
      }
      case "resize": {
        if (!info.widget) return reply(undefined, "Only a widget can change its size.");
        if (preview) return reply({ width: Number(args[0]) || 0, height: Number(args[1]) || 0 });
        const width = Math.round(Math.min(480, Math.max(120, Number(args[0]) || 0)));
        const height = Math.round(Math.min(420, Math.max(48, Number(args[1]) || 0)));
        mods.place(`${info.mod}/${info.widget}`, { w: width, h: height });
        return reply({ width, height });
      }
      case "storage.get": {
        const v = (preview ? preview.data : modData(info.mod))[String(args[0]).slice(0, 60)];
        return reply(v === undefined ? null : v);
      }
      case "storage.set": {
        const k = String(args[0]).slice(0, 60);
        const value = JSON.parse(JSON.stringify(args[1] ?? null)) as unknown;
        if (preview) {
          if (JSON.stringify({ ...preview.data, [k]: value }).length > 64_000) throw new Error("A mod can keep at most 64 KB.");
          preview.data[k] = value;
          return reply(true);
        }
        setModData(info.mod, { ...modData(info.mod), [k]: value });
        return reply(true);
      }
      case "storage.remove": {
        if (preview) {
          delete preview.data[String(args[0]).slice(0, 60)];
          return reply(true);
        }
        const data = modData(info.mod);
        delete data[String(args[0]).slice(0, 60)];
        setModData(info.mod, data);
        return reply(true);
      }
      default:
        return reply(undefined, `Mods can't use "${d.op.slice(0, 40)}".`);
    }
  } catch (err) {
    reply(undefined, (err as Error).message);
  }
}

/** tells the frames that asked when what they may see changes */
function useStatePush() {
  useEffect(() => {
    let last = "";
    let timer: number | undefined;
    const push = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!listeners.size) return;
        const s = snapshot();
        const key = JSON.stringify(s);
        if (key === last) return;
        last = key;
        for (const [w] of listeners) post(w, { event: "state", value: s });
      }, 200);
    };
    const off = useStore.subscribe(push);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, []);
}

/* ---------------- the host ---------------- */

export function ModHost() {
  const { mods, safeMode, stopped, live } = useMods(useShallow((s) => ({ mods: s.mods, safeMode: s.safeMode, stopped: s.stopped, live: s.live })));
  const running = useMemo(() => runningMods({ mods, safeMode, stopped }), [mods, safeMode, stopped]);

  useEffect(() => {
    window.addEventListener("message", handle);
    // safe mode from anywhere, even when a mod is in the way
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.shiftKey && e.code === "KeyM") {
        e.preventDefault();
        const on = !useMods.getState().safeMode;
        useMods.getState().setSafeMode(on);
        useStore.getState().toast(on ? "Safe mode: every mod is off." : "Safe mode is off: your mods are back.", "info");
      }
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("message", handle);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  useStatePush();

  // tokens: the manifests first, then what the mods set while running, in the order they're listed
  const css = useMemo(() => tokensCss(Object.assign({}, ...running.map((m) => ({ ...m.manifest.tokens, ...live[m.manifest.id] })))), [running, live]);
  useLayoutEffect(() => {
    let el = document.getElementById("spark-mod-tokens") as HTMLStyleElement | null;
    if (!css) return void el?.remove();
    if (!el) {
      el = document.createElement("style");
      el.id = "spark-mod-tokens";
      document.head.appendChild(el);
    }
    el.textContent = css;
  }, [css]);
  const side = running.find((m) => m.manifest.layout.sidebar)?.manifest.layout.sidebar;
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (side === "right") root.dataset.modSidebar = "right";
    else delete root.dataset.modSidebar;
  }, [side]);

  // one background at a time: the last one listed
  const bg = [...running].reverse().find((m) => m.manifest.background);
  return (
    <>
      {bg && <Backdrop key={`${bg.manifest.id}:${bg.installedAt}`} mod={bg} />}
      {running.flatMap((m) => m.manifest.widgets.map((w) => <Widget key={`${m.manifest.id}/${w.id}:${m.installedAt}`} mod={m} widget={w} />))}
    </>
  );
}

/** a preview frame (Code mode): known to the bridge until it goes */
export function usePreviewFrame(name: string, id: string, widget?: string) {
  const ref = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const [left, setLeft] = useState(false);
  useEffect(() => {
    const w = ref.current?.contentWindow;
    if (!w) return;
    frames.set(w, { mod: id, widget, preview: { name, data: {} } });
    return () => {
      frames.delete(w);
      listeners.delete(w);
    };
  }, [name, id, widget]);
  return { ref, left, onLoad: () => ++loads.current > 1 && setLeft(true) };
}

/** keeps a frame known to the bridge, and stops the mod if the frame goes somewhere else */
function useFrame(mod: InstalledMod, widget?: string) {
  const ref = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  useEffect(() => {
    const el = ref.current;
    const w = el?.contentWindow;
    if (!w) return;
    frames.set(w, { mod: mod.manifest.id, widget });
    return () => {
      frames.delete(w);
      listeners.delete(w);
    };
  }, [mod, widget]);
  const onLoad = () => {
    if (++loads.current > 1) useMods.getState().stop(mod.manifest.id, "It tried to open another page, so Spark stopped it.");
  };
  return { ref, onLoad };
}

function Backdrop({ mod }: { mod: InstalledMod }) {
  const doc = useMemo(() => frameDoc(mod, mod.manifest.background!, "background"), [mod]);
  const { ref, onLoad } = useFrame(mod);
  return (
    <iframe
      ref={ref}
      onLoad={onLoad}
      title={`${mod.manifest.name} background`}
      aria-hidden="true"
      tabIndex={-1}
      sandbox={SANDBOX}
      srcDoc={doc}
      className="mod-frame mod-backdrop pointer-events-none fixed inset-0 z-0 size-full border-0"
    />
  );
}

const GAP = 16;

function Widget({ mod, widget }: { mod: InstalledMod; widget: ModWidget }) {
  const key = `${mod.manifest.id}/${widget.id}`;
  const place = useMods((s) => s.places[key]);
  const doc = useMemo(() => frameDoc(mod, widget.file, "widget"), [mod, widget.file]);
  const { ref, onLoad } = useFrame(mod, widget.id);
  const [drag, setDrag] = useState<{ dx: number; dy: number; x: number; y: number } | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    const r = () => redraw((n) => n + 1);
    window.addEventListener("resize", r);
    return () => window.removeEventListener("resize", r);
  }, []);
  if (place?.hidden) return null;

  const w = place?.w ?? widget.width;
  const h = (place?.h ?? widget.height) + 26;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const ax = widget.anchor.endsWith("left") ? GAP : vw - w - GAP;
  const ay = widget.anchor.startsWith("top") ? 56 : vh - h - GAP - 64;
  const clamp = (x: number, y: number) => ({ x: Math.min(vw - w - 4, Math.max(4, x)), y: Math.min(vh - h - 4, Math.max(4, y)) });
  const at = clamp(drag?.x ?? place?.x ?? ax, drag?.y ?? place?.y ?? ay);

  const down = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ dx: e.clientX - at.x, dy: e.clientY - at.y, x: at.x, y: at.y });
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => drag && setDrag({ ...drag, x: e.clientX - drag.dx, y: e.clientY - drag.dy });
  const up = () => {
    if (!drag) return;
    useMods.getState().place(key, clamp(drag.x, drag.y));
    setDrag(null);
  };

  return (
    <div className="mod-widget glass fixed z-[45] flex flex-col overflow-hidden rounded-2xl border border-line-strong bg-panel shadow-2xl" style={{ left: at.x, top: at.y, width: w, height: h }} role="complementary" aria-label={`${widget.title}, from the mod ${mod.manifest.name}`}>
      <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className="flex h-[26px] flex-none cursor-grab select-none items-center gap-1.5 border-b border-line px-2.5 text-[11px] text-faint active:cursor-grabbing">
        <span className="rounded bg-tint/8 px-1 text-[9.5px] font-semibold uppercase tracking-wide">Mod</span>
        <span className="min-w-0 flex-1 truncate">{widget.title === mod.manifest.name ? widget.title : `${widget.title} · ${mod.manifest.name}`}</span>
        <button onClick={() => useMods.getState().place(key, { hidden: true })} aria-label={`Hide ${widget.title}`} title="Hide. Show it again in Settings, Mods." className="grid size-5 place-items-center rounded hover:bg-hover hover:text-fg">
          <IconX size={11} />
        </button>
      </div>
      <iframe ref={ref} onLoad={onLoad} title={widget.title} sandbox={SANDBOX} srcDoc={doc} className={`mod-frame min-h-0 w-full flex-1 border-0 bg-transparent ${drag ? "pointer-events-none" : ""}`} />
    </div>
  );
}
