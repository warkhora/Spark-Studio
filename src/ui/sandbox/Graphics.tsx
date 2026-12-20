/* v8: the 3D sandbox's Graphics settings: which renderer draws the scene (Spark's native Direct3D 12
   + DXR renderer on Windows, or the in-app WebGL one), the lighting (Real-Time, Ray Traced, Path
   Traced) and the camera's field of view. Also the HUD over the viewport. Since 8.1 the native
   renderer's ray traced light is denoised by NVIDIA's Real-Time Denoisers (NRD), always on. */

import { useRef, useState, type ReactNode } from "react";
import type { RenderMode } from "@/sandbox3d/types";
import { FOV_DEFAULT, FOV_MAX, FOV_MIN, nativeAvailable, nativeHud, nativeSummary, restartNative, useNative, type RtPreset } from "@/state/native";
import { applyQuality, useSceneUi } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { Button, cx, PopoverPanel, Segmented, useDismiss } from "../primitives";

const LIGHTING: { id: RenderMode; name: string; hint: string; webgl: string }[] = [
  { id: "realtime", name: "Real-Time", hint: "Fast rasterized lighting. For building and playing.", webgl: "Fast. For building and playing." },
  { id: "ray", name: "Ray Traced", hint: "Ray-traced shadows, reflections and light, as you move.", webgl: "True reflections and soft shadows, as you move." },
  { id: "path", name: "Path Traced", hint: "Full path tracing with DirectX Raytracing: light bounces like in real life.", webgl: "Light bounces like in real life, as you move. Sharpens when you stop." },
];
const PRESETS: { value: string; label: string }[] = [
  { value: "0", label: "Low" },
  { value: "1", label: "Medium" },
  { value: "2", label: "High" },
];
/** the toolbar button and its popover */
export function GraphicsMenu({ sid }: { sid: string }) {
  const { quality, status } = useSceneUi(sid);
  const busy = useStore((s) => s.running === sid);
  // what is on screen: WebGL draws the Asset Studio's mesh, UV and normal views and recordings
  const drawing = useNative((s) => s.drawing && s.showing);
  const prefs = useNative((s) => s.prefs);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(open, ref, () => setOpen(false));
  const light = LIGHTING.find((m) => m.id === quality.mode)!;
  const name = quality.mode === "ray" && drawing ? `${light.name} · ${PRESETS[prefs.rtPreset].label}` : light.name;
  const refining = !drawing && quality.mode !== "realtime" && status?.tracing && status.samples < quality.samples;
  return (
    <div ref={ref} className="relative flex-none">
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={busy}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12.5px] tabular-nums text-muted transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
        title={busy ? "Spark is working. You can change this when it's done." : "Graphics"}
      >
        {refining && <span className="size-1.5 rounded-full bg-spark pulse-dot" />}
        {name}
        {!drawing && quality.mode !== "realtime" && status?.tracing && <span className="text-faint">{Math.min(100, Math.round((status.samples / quality.samples) * 100))}%</span>}
      </button>
      <PopoverPanel open={open} role="dialog" origin="top right" className="right-0 top-9 z-40 max-h-[min(640px,calc(100vh-120px))] w-[352px] overflow-y-auto rounded-xl p-1.5">
        <GraphicsPanel sid={sid} />
      </PopoverPanel>
    </div>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line px-3 pb-3 pt-2.5 first:border-t-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-[11.5px] font-medium uppercase tracking-wide text-faint">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function GraphicsPanel({ sid }: { sid: string }) {
  const { quality, status } = useSceneUi(sid);
  const { prefs, setPrefs, phase, caps, why, drawing } = useNative();
  const nativeStatus = useNative((s) => s.status);
  const canNative = nativeAvailable();
  const native = canNative && prefs.renderer === "native";
  const set = (q: Parameters<typeof applyQuality>[1]) => void applyQuality(sid, q).catch(() => {});
  const traced = quality.mode !== "realtime";

  return (
    <div className="text-[12.5px]">
      {canNative && (
        <Section
          title="Renderer"
          aside={
            native && (
              <span className={cx("text-[11.5px]", phase === "on" ? "text-ok" : phase === "starting" ? "text-muted" : "text-bad")}>
                {phase === "on" ? (drawing ? "Drawing" : "Ready") : phase === "starting" ? "Starting…" : phase === "unavailable" ? "Not available" : phase === "stopped" ? "Stopped" : ""}
              </span>
            )
          }
        >
          <Segmented<"native" | "webgl">
            size="sm"
            value={prefs.renderer}
            onChange={(renderer) => setPrefs({ renderer })}
            options={[
              { value: "native", label: "DirectX 12 (native)", title: "Spark's own renderer: Direct3D 12 with DirectX Raytracing" },
              { value: "webgl", label: "WebGL (in-app)", title: "The renderer inside the app, as on macOS and Linux" },
            ]}
          />
          {native && why && (
            <div className="mt-2 text-[11.5px] leading-snug text-muted">
              {why} {phase === "unavailable" || phase === "stopped" ? "The in-app renderer draws the scene meanwhile." : ""}
              {phase === "stopped" && (
                <Button size="sm" className="ml-0 mt-2 block" onClick={() => restartNative()}>
                  Start it again
                </Button>
              )}
            </div>
          )}
        </Section>
      )}

      <Section title="Lighting">
        <div role="radiogroup" aria-label="Lighting" className="-mx-1.5 grid gap-0.5">
          {LIGHTING.map((m) => (
            <button
              key={m.id}
              role="radio"
              aria-checked={m.id === quality.mode}
              onClick={() => set({ mode: m.id })}
              className={cx("block w-full rounded-lg px-3 py-1.5 text-left", m.id === quality.mode ? "bg-hover" : "hover:bg-hover/60")}
            >
              <span className="block text-[13px] text-fg">
                {m.name}
                {m.id === "realtime" && <span className="ml-1.5 text-[11px] text-faint">default</span>}
              </span>
              <span className="block text-[11.5px] leading-snug text-faint">{drawing ? m.hint : m.webgl}</span>
            </button>
          ))}
        </div>
        {drawing && quality.mode === "ray" && (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-muted">Ray tracing quality</span>
            <Segmented size="sm" value={String(prefs.rtPreset)} onChange={(v) => setPrefs({ rtPreset: Number(v) as RtPreset })} options={PRESETS} />
          </div>
        )}
        {drawing && quality.mode === "path" && (
          <div className="mt-2.5">
            <Slider label="Light bounces" value={quality.bounces} min={1} max={12} step={1} onChange={(bounces) => set({ bounces })} />
          </div>
        )}
        {drawing && traced && (
          <div className="mt-2 text-[11.5px] leading-snug text-faint">
            Denoised with NVIDIA Real-Time Denoisers ({quality.mode === "ray" ? "ReBLUR" : "ReLAX"}, and SIGMA for sun shadows){caps?.denoiser ? ` · ${caps.denoiser}` : ""}
          </div>
        )}
        {!drawing && traced && (
          <div className="mt-2.5 grid gap-3">
            <Slider label="Rays per pixel while moving (more when still)" value={quality.rays} min={1} max={16} step={1} onChange={(rays) => set({ rays })} />
            <Slider label="Sharpen a still picture up to" value={quality.samples} min={100} max={4000} step={100} onChange={(samples) => set({ samples })} />
            <Slider label="Light bounces" value={quality.bounces} min={1} max={12} step={1} onChange={(bounces) => set({ bounces })} />
          </div>
        )}
      </Section>

      <Section title="Camera" aside={prefs.fov !== FOV_DEFAULT ? <button className="text-[11.5px] text-faint hover:text-muted" onClick={() => setPrefs({ fov: FOV_DEFAULT })}>Reset</button> : undefined}>
        <Slider label="Field of view" value={prefs.fov} min={FOV_MIN} max={FOV_MAX} step={1} unit="°" onChange={(fov) => setPrefs({ fov })} />
        <div className="mt-1 text-[11.5px] leading-snug text-faint">Vertical, while you build and play. Timeline camera moves keep their own.</div>
      </Section>

      <div className="border-t border-line px-3 pb-1.5 pt-2 text-[11.5px] leading-snug text-faint">
        {drawing && caps?.ok ? (
          <div className="text-muted">{nativeSummary(nativeStatus, caps)}</div>
        ) : (
          status?.gfx && (
            <div className="text-muted">
              {status.gfx.backend} · {status.gfx.gpu}
              {status.tracing && status.spp ? ` · ${status.spp} ray${status.spp > 1 ? "s" : ""}/px now` : ""} · {status.fps} fps
            </div>
          )
        )}
        <div>Hold the right mouse button and drag to look around · WASD or the arrow keys to fly · Shift faster · Space or E up, Q down</div>
      </div>
    </div>
  );
}

export function Slider({ label, value, min, max, step, unit = "", onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (n: number) => void }) {
  return (
    <label className="block text-[12px] text-muted">
      <span className="mb-1 flex justify-between">
        {label}
        <span className="tabular-nums text-fg">
          {value}
          {unit}
        </span>
      </span>
      <input type="range" className="spark-range w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** over the viewport while the native renderer draws: what draws it, and the game's own text */
export function NativeHud({ sid }: { sid: string }) {
  const drawing = useNative((s) => s.drawing && s.showing);
  const caps = useNative((s) => s.caps);
  const status = useNative((s) => s.status);
  const { status: scene } = useSceneUi(sid);
  if (!drawing || !caps?.ok) return null;
  const hud = scene?.hud;
  return (
    <>
      {hud && (
        <div data-native-hole className="pointer-events-none absolute left-3 top-3 z-[4] max-w-[60%] whitespace-pre-wrap rounded-lg bg-black/55 px-2.5 py-1.5 text-[13.5px] font-medium leading-snug text-white">
          {hud}
        </div>
      )}
      <div
        data-native-hole
        role="status"
        aria-label={`${nativeSummary(status, caps)}. ${caps.adapter ?? ""}`}
        className="pointer-events-none absolute right-2.5 top-2.5 z-[4] max-w-[calc(100%-20px)] rounded-[7px] bg-black/50 px-2 py-[3px] text-right text-[11px] font-medium leading-[1.45] text-white/85 tabular-nums"
      >
        {nativeHud(status, caps).map((line, i) => line && (
          <div key={i} className={cx("overflow-hidden text-ellipsis whitespace-nowrap", i && "text-white/70")}>
            {line}
          </div>
        ))}
      </div>
    </>
  );
}
