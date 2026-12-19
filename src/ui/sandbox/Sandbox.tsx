/* The Builder panel in 3D: the scene, with what you can do to it around it. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { STARTERS } from "@/sandbox3d/scenes";
import { QUALITY, SCENE_FILE, type RenderMode } from "@/sandbox3d/types";
import { useBuilder } from "@/state/builder";
import { applyQuality, closeFrame, moveTo, parkFrame, readScene, sceneFrame, sceneUi, useSandbox, useSceneUi, type SandboxTab } from "@/state/sandbox";
import { isSceneFile } from "@/state/sandboxTools";
import { useStore } from "@/state/store";
import { askSpark } from "../builder/ask";
import { IconAlert, IconDownload, IconExpand, IconFrame, IconMove, IconPause, IconPlay, IconRedo, IconRestart, IconRotate, IconScale, IconUndo, IconX } from "../icons";
import { Button, cx, IconButton, inputCls, PopoverPanel, Segmented, useDismiss } from "../primitives";
import { editScene, saveGlb, stepScene, tellFrame, useSceneSteps } from "./edit";
import { PlayersDock } from "./PlayersDock";
import { SceneDock } from "./SceneDock";
import { StudioDock } from "./StudioDock";
import { TimelineDock } from "./TimelineDock";
import { GhosthandToggle } from "../GhosthandToggle";

export function Sandbox({ sid }: { sid: string }) {
  const has = useStore((s) => !!s.files[SCENE_FILE]);
  return has ? <Scene sid={sid} /> : <StartScene />;
}

function Scene({ sid }: { sid: string }) {
  const files = useStore((s) => s.files);
  const ui = useSceneUi(sid);
  const full = useBuilder((s) => s.full);
  const setBuilder = useBuilder((s) => s.set);
  const patch = useSandbox((s) => s.patch);
  const [epoch, setEpoch] = useState(0);

  // the files are the scene
  const sig = useMemo(() => Object.keys(files).filter(isSceneFile).map((p) => `${p}:${files[p].content.length}:${files[p].updatedAt}`).join("|"), [files]);
  const scene = useMemo(() => readScene(files), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = window.setTimeout(() => void sceneFrame(sid).sync(useStore.getState().files).catch(() => {}), 90);
    return () => window.clearTimeout(t);
  }, [sig, sid, epoch]);

  // what was moved by hand is written down
  useEffect(() => {
    const f = sceneFrame(sid);
    f.onEvent = (event, data) => {
      if (event === "undo" || event === "redo") return stepScene(event);
      if (event !== "moved") return;
      editScene((s) => {
        const o = s.objects.find((x) => x.id === data.id);
        if (o) Object.assign(o, { position: data.position, rotation: data.rotation, scale: data.scale });
      });
      f.remember(useStore.getState().files);
    };
    void f.call("quality", sceneUi(sid).quality).catch(() => {});
    return () => {
      f.onEvent = null;
    };
  }, [sid, epoch]);

  // Ctrl+Z, also when the scene itself has the keyboard (see onEvent)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== "z" && k !== "y")) return;
      if ((e.target as HTMLElement).closest?.("input:not([type=range]):not([type=color]), textarea, [contenteditable]")) return;
      e.preventDefault();
      stepScene(k === "y" || e.shiftKey ? "redo" : "undo");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // the studio has a stage of its own
  const spec = ui.tab === "studio" && ui.asset ? scene.assets[ui.asset] : null;
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const keep = !!spec && shown.current === ui.asset;
    shown.current = spec ? ui.asset : null;
    void sceneFrame(sid)
      .call("studio", { spec, keep })
      .then((stats) => patch(sid, { stats }))
      .catch(() => {});
  }, [sid, spec, ui.asset, patch, epoch]);

  const dock: Record<SandboxTab, ReactNode> = {
    scene: <SceneDock sid={sid} scene={scene.scene} assets={scene.assets} />,
    studio: <StudioDock sid={sid} assets={scene.assets} />,
    timeline: <TimelineDock sid={sid} scene={scene.scene} />,
    players: <PlayersDock sid={sid} scene={scene.scene} />,
  };

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex h-11 flex-none items-center gap-1.5 border-b border-line px-2">
        <div className="min-w-0 flex-1 overflow-x-auto">
          <Segmented<SandboxTab>
            size="sm"
            value={ui.tab}
            onChange={(tab) => patch(sid, { tab })}
            options={[
              { value: "scene", label: "Scene" },
              { value: "studio", label: "Asset Studio" },
              { value: "timeline", label: "Timeline" },
              { value: "players", label: "Players" },
            ]}
          />
        </div>
        <UndoButtons sid={sid} />
        <IconButton onClick={() => void saveGlb(sid, "scene")} aria-label="Download the scene" title="Download the scene (GLB, for Blender, Unity, Unreal…)">
          <IconDownload size={15} />
        </IconButton>
        <QualityMenu sid={sid} />
        <IconButton active={full} aria-pressed={full} onClick={() => setBuilder({ full: !full })} aria-label="Fill the window" title={full ? "Back to the conversation" : "Fill the window"}>
          <IconExpand size={15} />
        </IconButton>
      </div>
      <Split below={ui.tab === "timeline"} side={dock[ui.tab]}>
        <Viewport key={epoch} sid={sid} />
        {ui.tab !== "studio" && <Transport sid={sid} />}
        {ui.fatal && (
          <div className="absolute inset-0 z-10 grid place-items-center bg-bg/90 p-6">
            <div className="max-w-sm">
              <h3 className="text-[15px] font-medium">The 3D sandbox stopped</h3>
              <p className="mt-2 text-[13px] leading-relaxed text-muted">{ui.fatal}</p>
              <Button
                className="mt-4"
                onClick={() => {
                  closeFrame(sid);
                  patch(sid, { quality: QUALITY.realtime });
                  setEpoch((n) => n + 1);
                }}
              >
                Start it again
              </Button>
            </div>
          </div>
        )}
        <Errors sid={sid} />
      </Split>
    </div>
  );
}

function UndoButtons({ sid }: { sid: string }) {
  const steps = useSceneSteps((s) => s.steps[sid]);
  const now = useStore((s) => s.files[SCENE_FILE]?.content);
  const busy = useStore((s) => s.running === sid);
  const fits = !!steps && steps.last === now && !busy;
  if (!fits || (!steps.past.length && !steps.future.length)) return null;
  return (
    <>
      <IconButton disabled={!steps.past.length} onClick={() => stepScene("undo")} aria-label="Undo" title="Undo (Ctrl+Z)">
        <IconUndo size={15} />
      </IconButton>
      <IconButton disabled={!steps.future.length} onClick={() => stepScene("redo")} aria-label="Redo" title="Redo (Ctrl+Y)">
        <IconRedo size={15} />
      </IconButton>
    </>
  );
}

/** the scene's frame is older than this component, and outlives it */
function Viewport({ sid }: { sid: string }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const f = sceneFrame(sid);
    moveTo(slot.current!, f.el);
    return () => parkFrame(f);
  }, [sid]);
  return <div ref={slot} className="absolute inset-0 bg-[#d9dade]" />;
}

/** scene | tools: side by side when there's room, else stacked */
function Split({ below, side, children }: { below: boolean; side: ReactNode; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setWide(el.clientWidth > 560));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const row = wide && !below;
  return (
    <div ref={box} className={cx("flex min-h-0 flex-1", row ? "flex-row" : "flex-col")}>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
      <div className={cx("flex min-h-0 min-w-0 flex-none flex-col border-line bg-surface", row ? "w-[270px] border-l" : "h-[42%] max-h-[360px] border-t")}>{side}</div>
    </div>
  );
}

const GIZMOS = [
  { id: "translate", label: "Move", Icon: IconMove },
  { id: "rotate", label: "Turn", Icon: IconRotate },
  { id: "scale", label: "Resize", Icon: IconScale },
] as const;

function Transport({ sid }: { sid: string }) {
  const { status, gizmo } = useSceneUi(sid);
  const patch = useSandbox((s) => s.patch);
  const playing = !!status?.playing;
  const play = async () => {
    const f = sceneFrame(sid);
    await f.call(playing ? "pause" : "play").catch(() => {});
    if (!playing) {
      f.el.focus();
      f.el.contentWindow?.focus();
    }
  };
  const chip = "flex items-center gap-0.5 rounded-xl border border-line-strong bg-panel/95 p-1 shadow-lg";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[5] flex items-end justify-center gap-2 px-3">
      <div className={cx(chip, "pointer-events-auto")}>
        <button onClick={() => void play()} className="flex h-8 items-center gap-1.5 rounded-lg bg-fg px-3 text-[12.5px] font-medium text-bg">
          {playing ? <IconPause size={13} /> : <IconPlay size={13} />} {playing ? "Pause" : "Play"}
        </button>
        <IconButton onClick={() => void tellFrame(sid, "reset")} aria-label="Start over" title="Start over">
          <IconRestart size={15} />
        </IconButton>
        <IconButton onClick={() => void tellFrame(sid, "home")} aria-label="Camera back to the start" title="Camera back to the start">
          <IconFrame size={15} />
        </IconButton>
      </div>
      {!playing && status?.selected && (
        <div className={cx(chip, "pointer-events-auto")} role="group" aria-label="What dragging does">
          {GIZMOS.map(({ id, label, Icon }) => (
            <IconButton
              key={id}
              active={gizmo === id}
              aria-pressed={gizmo === id}
              aria-label={label}
              title={label}
              onClick={() => {
                patch(sid, { gizmo: id });
                void tellFrame(sid, "gizmo", { mode: id });
              }}
            >
              <Icon size={15} />
            </IconButton>
          ))}
        </div>
      )}
    </div>
  );
}

const MODES: { id: RenderMode; name: string; hint: string }[] = [
  { id: "realtime", name: "Real time", hint: "Fast. For building and playing." },
  { id: "ray", name: "Ray tracing", hint: "True reflections and soft shadows, as you move." },
  { id: "path", name: "Path tracing", hint: "Light bounces like in real life, as you move. Sharpens when you stop." },
];

function QualityMenu({ sid }: { sid: string }) {
  const { quality, status } = useSceneUi(sid);
  const busy = useStore((s) => s.running === sid);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const mode = MODES.find((m) => m.id === quality.mode)!;
  const set = (q: Parameters<typeof applyQuality>[1]) => void applyQuality(sid, q).catch(() => {});
  const refining = quality.mode !== "realtime" && status?.tracing && status.samples < quality.samples;
  return (
    <div ref={ref} className="relative flex-none">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        aria-expanded={open}
        className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12.5px] tabular-nums text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
        title={busy ? "Spark is working. You can change this when it's done." : "How the scene is drawn"}
      >
        {refining && <span className="size-1.5 rounded-full bg-spark pulse-dot" />}
        {mode.name}
        {quality.mode !== "realtime" && status?.tracing && <span className="text-faint">{Math.min(100, Math.round((status.samples / quality.samples) * 100))}%</span>}
      </button>
      <PopoverPanel open={open} role="menu" origin="top right" className="right-0 top-9 z-40 w-[300px] rounded-xl p-1.5">
          {MODES.map((m) => (
            <button key={m.id} role="menuitemradio" aria-checked={m.id === quality.mode} onClick={() => set({ mode: m.id })} className={cx("block w-full rounded-lg px-3 py-2 text-left", m.id === quality.mode ? "bg-hover" : "hover:bg-hover/60")}>
              <span className="block text-[13px] text-fg">{m.name}</span>
              <span className="block text-[12px] leading-snug text-faint">{m.hint}</span>
            </button>
          ))}
          {quality.mode !== "realtime" && (
            <div className="mt-1 grid gap-3 border-t border-line px-3 pb-2 pt-3">
              <Slider label="Rays per pixel while moving (more when still)" value={quality.rays} min={1} max={16} step={1} onChange={(rays) => set({ rays })} />
              <Slider label="Sharpen a still picture up to" value={quality.samples} min={100} max={4000} step={100} onChange={(samples) => set({ samples })} />
              <Slider label="Light bounces" value={quality.bounces} min={1} max={12} step={1} onChange={(bounces) => set({ bounces })} />
            </div>
          )}
          <div className="mt-1 border-t border-line px-3 pb-1.5 pt-2 text-[11.5px] leading-snug text-faint">
            {status?.gfx && (
              <div className="text-muted">
                {status.gfx.backend} · {status.gfx.gpu}
                {status.tracing && status.spp ? ` · ${status.spp} ray${status.spp > 1 ? "s" : ""}/px now` : ""} · {status.fps} fps
              </div>
            )}
            <div>Fly with WASD or the arrow keys · Shift faster · Space or E up, Q down</div>
          </div>
      </PopoverPanel>
    </div>
  );
}

export function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (n: number) => void }) {
  return (
    <label className="block text-[12px] text-muted">
      <span className="mb-1 flex justify-between">
        {label}
        <span className="tabular-nums text-fg">{value}</span>
      </span>
      <input type="range" className="spark-range w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

function Errors({ sid }: { sid: string }) {
  const { errors } = useSceneUi(sid);
  const running = useStore((s) => s.running === sid);
  const [hidden, setHidden] = useState("");
  const key = errors.join("\n");
  if (!errors.length || hidden === key || running) return null;
  return (
    <div className="absolute inset-x-3 top-3 z-10 flex items-start gap-2.5 rounded-xl border border-bad/30 bg-panel/95 px-3.5 py-2.5 shadow-lg">
      <IconAlert size={15} className="mt-0.5 flex-none text-bad" />
      <div className="max-h-24 min-w-0 flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words text-[12.5px] leading-relaxed">{key}</div>
      <Button size="sm" onClick={() => askSpark(`The 3D scene has these problems. Find the cause and fix them:\n\n${errors.map((e) => `- ${e}`).join("\n")}`)}>
        Fix with Spark
      </Button>
      <IconButton className="size-7" onClick={() => setHidden(key)} aria-label="Hide">
        <IconX size={13} />
      </IconButton>
    </div>
  );
}

/* ---------------- nothing here yet ---------------- */

const IDEAS: [string, string][] = [
  ["Chess match", "Set up 3D chess and let two agents, Agent White and Agent Black, play a full game against each other."],
  ["Driving game", "Build a small 3D driving game: a town with houses, trees and street lamps, a sports car I can drive, and checkpoints to race through against the clock."],
  ["Solar system", "Build the solar system in 3D with textured planets, moons and orbits, and a slow camera flight past all of them. Then record it as a video."],
];

function StartScene() {
  const [text, setText] = useState("");
  const busy = useStore((s) => !!s.running);
  const setFile = useStore((s) => s.setFileContent);
  const build = (t: string) => t.trim() && !busy && askSpark(`${t.trim()}\n\n(Use the 3D sandbox.)`);
  return (
    <div className="h-full overflow-y-auto">
      <form
        className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center p-8"
        onSubmit={(e) => {
          e.preventDefault();
          build(text);
        }}
      >
        <h3 className="text-[20px] font-semibold tracking-tight">What should be in the scene?</h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">Spark models it, gives it physics and rules, and plays it to check that it works. You can move anything by hand.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              build(text);
            }
          }}
          rows={3}
          placeholder="A lighthouse on a rocky island at sunset, with waves and gulls"
          aria-label="Describe the scene"
          className={cx(inputCls, "mt-4 h-auto resize-none rounded-xl py-2.5 leading-relaxed")}
        />
        <div className="mt-2.5 flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
            {busy ? "Spark is working…" : "Build it"}
          </Button>
          <GhosthandToggle />
          <span className="flex flex-wrap gap-x-3 gap-y-1 text-[12.5px]">
            {IDEAS.map(([label, prompt]) => (
              <button key={label} type="button" onClick={() => setText(prompt)} className="text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
                {label}
              </button>
            ))}
          </span>
        </div>
        <h4 className="mt-8 text-[13px] font-medium text-muted">Or start from a scene</h4>
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {STARTERS.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => Object.entries(s.files()).forEach(([p, c]) => setFile(p, c))} className="flex w-full items-baseline gap-3 px-1 py-2.5 text-left transition-colors hover:bg-hover/60">
                <span className="w-[140px] flex-none text-[13px]">{s.name}</span>
                <span className="text-[12.5px] text-faint">{s.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </form>
    </div>
  );
}
