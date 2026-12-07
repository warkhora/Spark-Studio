/* The 3D sandbox: the app's own engine, in a frame on the page. It loads when someone starts it. */

import { useCallback, useEffect, useRef, useState } from "react";
import { IconPlay, IconRefresh } from "@/ui/icons";
import { cx, Segmented } from "@/ui/primitives";
import type { LoadArgs } from "@/sandbox3d/types";

type SceneId = "track" | "playground" | "gallery";
type Light = "realtime" | "path";

const SCENES: Record<SceneId, { name: string; poster: string; how: string; touch: string }> = {
  track: { name: "Drive", poster: "/world/track.webp", how: "W or the up arrow to accelerate, A and D to steer, Space to brake.", touch: "Drag to look around. Driving needs a keyboard." },
  playground: { name: "Knock things over", poster: "/world/playground.webp", how: "W, A, S and D to walk, Space to jump, K to kick.", touch: "Drag to look around. Walking needs a keyboard." },
  gallery: { name: "Trace the light", poster: "/world/gallery.webp", how: "Drag to turn the camera. Path tracing follows every ray of light, and gets clearer the longer you wait.", touch: "Drag to turn the camera. Path tracing gets clearer the longer you wait." },
};

async function sceneOf(id: SceneId): Promise<LoadArgs> {
  const [{ starter }, { assetName, SCENE_FILE, SCRIPT_FILE }] = await Promise.all([import("@/sandbox3d/scenes"), import("@/sandbox3d/types")]);
  const files = starter(id)!.files();
  const assets: LoadArgs["assets"] = {};
  for (const [path, text] of Object.entries(files)) {
    const name = assetName(path);
    if (name) assets[name] = JSON.parse(text) as LoadArgs["assets"][string];
  }
  return { scene: JSON.parse(files[SCENE_FILE]) as LoadArgs["scene"], assets, script: files[SCRIPT_FILE] ?? "" };
}

const FACTS: [string, string][] = [
  ["Ask for it", "“Make a night market with lanterns I can walk through.” Spark writes the scene as ordinary files, with real gravity and collisions."],
  ["Model it", "Shape a part, pick a material and animate it in the Asset Studio, or have an agent do it. Export a model as GLB, or the whole thing as a video."],
  ["Let agents play", "Put agents in as players. They look, move and talk to each other: two at a chessboard, or two testers hunting for bugs."],
];

export function World() {
  const [scene, setScene] = useState<SceneId>("track");
  const [light, setLight] = useState<Light>("realtime");
  const [state, setState] = useState<"idle" | "loading" | "on" | "failed">("idle");
  const [why, setWhy] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const now = useRef({ scene, light });
  now.current = { scene, light };
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

  const send = useCallback((cmd: string, args: unknown = {}) => frame.current?.contentWindow?.postMessage({ __spark3d: 1, id: 0, cmd, args }, "*"), []);
  const show = useCallback(async () => {
    const { scene: id, light: l } = now.current;
    const args = await sceneOf(id);
    if (now.current.scene !== id) return;
    send("load", args);
    send("quality", l === "path" ? { mode: "path", samples: 300, bounces: 6 } : { mode: "realtime", samples: 1, bounces: 1 });
    send("home");
    send("play");
    if (id !== "gallery") frame.current?.focus();
  }, [send]);

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (!frame.current?.contentWindow || e.source !== frame.current.contentWindow || e.data?.__spark3d !== 1) return;
      if (e.data.event === "ready") {
        setState("on");
        void show();
      } else if (e.data.event === "fatal") {
        setWhy(String(e.data.data));
        setState("failed");
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [show]);

  useEffect(() => {
    if (state !== "loading") return;
    const t = window.setTimeout(() => {
      setWhy("It didn't load. Check your internet connection and try again.");
      setState("failed");
    }, 30_000);
    return () => window.clearTimeout(t);
  }, [state]);

  // it costs a graphics card: stop it when it's scrolled away
  useEffect(() => {
    if (state !== "on" || !box.current) return;
    const io = new IntersectionObserver(([e]) => !e.isIntersecting && setState("idle"));
    io.observe(box.current);
    return () => io.disconnect();
  }, [state]);

  const pick = (id: SceneId) => {
    const l: Light = id === "gallery" ? "path" : "realtime";
    setScene(id);
    setLight(l);
    now.current = { scene: id, light: l };
    if (state === "on") void show();
  };
  const s = SCENES[scene];
  const running = state === "loading" || state === "on";

  return (
    <section id="sandbox" className="site-section">
      <h2 className="site-h2">Make a world and walk into it</h2>
      <p className="mt-6 max-w-[56ch] text-[18px] leading-relaxed text-muted">The 3D sandbox builds games and scenes from what you describe. This is its engine, running on this page.</p>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-3">
        <Segmented<SceneId> value={scene} onChange={pick} options={(Object.keys(SCENES) as SceneId[]).map((k) => ({ value: k, label: SCENES[k].name }))} />
        {state === "on" && (
          <div className="flex items-center gap-2">
            <Segmented<Light>
              value={light}
              onChange={(l) => {
                setLight(l);
                send("quality", l === "path" ? { mode: "path", samples: 300, bounces: 6 } : { mode: "realtime", samples: 1, bounces: 1 });
              }}
              options={[
                { value: "realtime", label: "Real time" },
                { value: "path", label: "Path traced" },
              ]}
            />
            <button onClick={() => void show()} aria-label="Start this scene over" title="Start over" className="grid size-9 place-items-center rounded-xl border border-line-strong text-muted hover:text-fg">
              <IconRefresh size={15} />
            </button>
          </div>
        )}
      </div>

      <div ref={box} className="world mt-4">
        <img src={s.poster} alt="" width={1280} height={720} loading="lazy" className={cx("world-poster", state === "on" && "opacity-0")} />
        {running && <iframe ref={frame} src="/sandbox3d.html" title={`3D demo: ${s.name}`} sandbox="allow-scripts allow-pointer-lock" className={cx("absolute inset-0 size-full border-0 transition-opacity duration-500", state === "on" ? "opacity-100" : "opacity-0")} />}
        {state !== "on" && (
          <div className="absolute inset-0 grid place-items-center">
            {state === "loading" ? (
              <span className="world-start" role="status">
                Loading
              </span>
            ) : (
              <button onClick={() => setState("loading")} className="world-start">
                <IconPlay size={14} /> {state === "failed" ? "Try again" : "Start"}
              </button>
            )}
          </div>
        )}
      </div>
      <p className="mt-3 min-h-[1.5em] text-[14.5px] text-muted" role={state === "failed" ? "alert" : undefined}>
        {state === "failed" ? why : touch ? s.touch : s.how}
      </p>

      <dl className="mt-14 grid gap-x-12 gap-y-9 sm:grid-cols-3">
        {FACTS.map(([t, d]) => (
          <div key={t}>
            <dt className="text-[17px] font-semibold">{t}</dt>
            <dd className="mt-1.5 text-[15px] leading-relaxed text-muted">{d}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
