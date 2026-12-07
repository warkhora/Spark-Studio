/* Keyframes for the camera and anything in the scene, and filming it. */

import { useState } from "react";
import type { Ease, Key, SceneDoc, Timeline, Track, V3 } from "@/sandbox3d/types";
import { recordScene, stopRecording, useSceneUi, type Recording } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { IconDownload, IconPause, IconPlay, IconPlus, IconRecord, IconStop, IconTrash } from "../icons";
import { Select } from "../pickers";
import { Button, cx, IconButton, Modal } from "../primitives";
import { editScene, tellFrame } from "./edit";
import { NumberBox } from "./SceneDock";

const near = (a: number, b: number) => Math.abs(a - b) < 0.04;
const round = (v: number[]) => v.map((x) => Math.round(x * 1000) / 1000);
const EASES: { value: Ease; label: string }[] = [
  { value: "linear", label: "Steady" },
  { value: "smooth", label: "Smooth" },
  { value: "in", label: "Speeds up" },
  { value: "out", label: "Slows down" },
  { value: "bounce", label: "Bounces" },
  { value: "step", label: "Jumps" },
];

function setKey(tl: Timeline, target: string, property: Track["property"], t: number, v: Key["v"]) {
  let track = tl.tracks.find((x) => x.target === target && x.property === property);
  if (!track) tl.tracks.push((track = { target, property, keys: [] }));
  track.keys = [...track.keys.filter((k) => !near(k.t, t)), { t: Math.round(t * 100) / 100, v, ease: "smooth" as const }].sort((a, b) => a.t - b.t);
}

export function TimelineDock({ sid, scene }: { sid: string; scene: SceneDoc }) {
  const { status, recordings } = useSceneUi(sid);
  const [picked, setPicked] = useState<{ track: number; t: number } | null>(null);
  const [watch, setWatch] = useState<Recording | null>(null);
  const tl = scene.timeline;
  const tracks = (Array.isArray(tl?.tracks) ? tl.tracks : []).filter((t) => Array.isArray(t?.keys));
  const duration = tl?.duration ?? 5;
  const time = Math.min(status?.timeline.time ?? 0, duration);
  const playing = !!status?.timeline.playing;
  const selected = status?.selected ?? null;

  const change = (fn: (t: Timeline) => void) =>
    editScene((s) => {
      s.timeline = { duration: s.timeline?.duration ?? 5, ...(s.timeline?.loop ? { loop: true } : {}), tracks: (Array.isArray(s.timeline?.tracks) ? s.timeline.tracks : []).filter((t) => Array.isArray(t?.keys)) };
      fn(s.timeline);
    });
  const addKey = async () => {
    if (selected) {
      const x = (await tellFrame(sid, "transform", { id: selected })) as { position: V3; rotation: V3; scale: V3 } | undefined;
      if (!x) return;
      change((t) => {
        setKey(t, selected, "position", time, round(x.position));
        setKey(t, selected, "rotation", time, round(x.rotation));
        setKey(t, selected, "scale", time, round(x.scale));
      });
    } else {
      const c = (await tellFrame(sid, "camera")) as { position: V3; target: V3 } | undefined;
      if (!c) return;
      change((t) => {
        setKey(t, "camera", "position", time, c.position);
        setKey(t, "camera", "target", time, c.target);
      });
    }
  };
  const removeKey = () => {
    if (!picked) return;
    change((t) => {
      const tr = t.tracks[picked.track];
      if (!tr) return;
      tr.keys = tr.keys.filter((k) => !near(k.t, picked.t));
      if (!tr.keys.length) t.tracks.splice(picked.track, 1);
    });
    setPicked(null);
  };
  const film = async () => {
    try {
      if (status?.recording) await stopRecording(sid);
      else await recordScene(sid, { name: scene.title ?? "scene", timeline: tracks.length > 0 && !status?.playing });
    } catch (e) {
      useStore.getState().toast((e as Error).message, "error");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 flex-none items-center gap-1.5 overflow-x-auto border-b border-line px-2">
        <IconButton onClick={() => void tellFrame(sid, "timeline", { playing: !playing })} disabled={!tracks.length} aria-label={playing ? "Pause the timeline" : "Play the timeline"} title={playing ? "Pause the timeline" : "Play the timeline"}>
          {playing ? <IconPause size={14} /> : <IconPlay size={14} />}
        </IconButton>
        <span className="w-[86px] flex-none text-[12px] tabular-nums text-muted">
          {time.toFixed(1)} of {duration} s
        </span>
        <Button size="sm" onClick={() => void addKey()} title={selected ? `Remember where ${selected} is at this moment` : "Remember where the camera is at this moment"} className="max-w-[190px] flex-none">
          <IconPlus size={13} className="flex-none" /> <span className="truncate">Key for {selected ?? "the camera"}</span>
        </Button>
        {picked && tracks[picked.track] && (
          <>
            <div className="w-[130px] flex-none">
              <Select<Ease>
                size="sm"
                ariaLabel="How it gets there"
                className="h-7"
                value={tracks[picked.track].keys.find((k) => near(k.t, picked.t))?.ease ?? "linear"}
                onChange={(ease) =>
                  change((t) => {
                    const k = t.tracks[picked.track]?.keys.find((x) => near(x.t, picked.t));
                    if (k) k.ease = ease;
                  })
                }
                options={EASES}
              />
            </div>
            <IconButton onClick={removeKey} aria-label="Remove this key" title="Remove this key">
              <IconTrash size={14} />
            </IconButton>
          </>
        )}
        <div className="min-w-2 flex-1" />
        <label className="flex flex-none items-center gap-1.5 text-[12px] text-faint">
          Length
          <span className="w-14">
            <NumberBox
              label="Length in seconds"
              step={0.5}
              min={0.5}
              value={duration}
              onChange={(d) =>
                change((t) => {
                  t.duration = d;
                })
              }
            />
          </span>
        </label>
        <Button size="sm" variant={status?.recording ? "danger" : "outline"} onClick={() => void film()} className="flex-none">
          {status?.recording ? <IconStop size={12} /> : <IconRecord size={13} className="text-bad" />} {status?.recording ? "Stop" : "Record"}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid grid-cols-[150px_1fr] items-center pr-4">
          <span />
          <input type="range" aria-label="Time" className="spark-range my-2 w-full" min={0} max={duration} step={0.01} value={time} onChange={(e) => void tellFrame(sid, "seek", { time: Number(e.target.value) })} />
          {tracks.map((tr, i) => (
            <div key={`${tr.target}.${tr.property}`} className="contents">
              <span className="truncate border-t border-line px-3 text-[12px] leading-[26px] text-muted">
                {tr.target} <span className="text-dim">{tr.property}</span>
              </span>
              <div className="relative h-[27px] border-t border-line">
                <span className="absolute inset-y-0 w-px bg-spark/70" style={{ left: `${(time / duration) * 100}%` }} />
                {tr.keys.map((k) => (
                  <button
                    key={k.t}
                    aria-label={`${tr.target} ${tr.property} at ${k.t} seconds`}
                    onClick={() => {
                      setPicked({ track: i, t: k.t });
                      void tellFrame(sid, "seek", { time: k.t });
                    }}
                    className={cx("absolute top-1/2 size-[9px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border", picked?.track === i && near(picked.t, k.t) ? "border-fg bg-fg" : "border-muted bg-surface hover:bg-muted")}
                    style={{ left: `${(k.t / duration) * 100}%` }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        {!tracks.length && <p className="px-4 pb-2 text-[12.5px] leading-relaxed text-faint">Put the camera or an object where it should be, drag the time, and add a key. Everything in between is animated. Record films whatever is on screen.</p>}
        {recordings.length > 0 && (
          <ul className="border-t border-line py-1">
            {recordings.map((r) => (
              <li key={r.id} className="flex h-9 items-center gap-2 px-3 text-[12.5px]">
                <button onClick={() => setWatch(r)} className="flex min-w-0 items-center gap-2 text-muted hover:text-fg">
                  <IconPlay size={12} className="flex-none" /> <span className="truncate">{r.name}</span>
                </button>
                <span className="ml-auto flex-none text-[12px] tabular-nums text-dim">
                  {r.seconds} s, {(r.bytes / 1e6).toFixed(1)} MB
                </span>
                <a href={r.url} download={r.name} className="grid size-7 flex-none place-items-center rounded-md text-muted hover:bg-hover hover:text-fg" aria-label={`Save ${r.name}`} title="Save">
                  <IconDownload size={14} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Modal open={!!watch} onClose={() => setWatch(null)} title={watch?.name ?? "Video"}>
        {watch && <video src={watch.url} controls autoPlay loop className="block w-full bg-black" />}
      </Modal>
    </div>
  );
}
