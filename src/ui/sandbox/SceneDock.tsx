/* What's in the scene, and the one you picked. */

import { useEffect, useState } from "react";
import { RECIPES } from "@/sandbox3d/recipes";
import { assetFile, type AssetSpec, type SceneDoc, type SceneObject, type V3, type WorldSpec } from "@/sandbox3d/types";
import { freeId, readScene, sceneText, useSceneUi } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { IconCopy, IconCube, IconTrash } from "../icons";
import { Select } from "../pickers";
import { cx, IconButton } from "../primitives";
import { editScene, tellFrame } from "./edit";

const num = "h-7 w-full min-w-0 rounded-md border border-line bg-bg px-1.5 text-[12px] tabular-nums text-fg outline-none focus:border-tint/30";

/** a place in front of the camera */
async function spotAhead(sid: string): Promise<V3> {
  const c = (await tellFrame(sid, "camera")) as { target?: V3 } | undefined;
  const t = c?.target ?? [0, 0, 0];
  return [Math.round(t[0] * 10) / 10, 0, Math.round(t[2] * 10) / 10];
}
const selectSoon = (sid: string, id: string) => window.setTimeout(() => void tellFrame(sid, "select", { id }), 400);

export async function placeAsset(sid: string, name: string) {
  const at = await spotAhead(sid);
  let id = name;
  editScene((s) => {
    id = freeId(s.objects, name);
    // next to the last one, not inside it
    while (s.objects.some((o) => o.position && Math.hypot(o.position[0] - at[0], o.position[2] - at[2]) < 0.6)) at[0] += 1.5;
    s.objects.push({ id, asset: name, position: at });
  });
  selectSoon(sid, id);
}

const ADD: { value: string; label: string }[] = [
  ...RECIPES.filter((r) => !r.id.startsWith("chess")).map((r) => ({ value: `recipe:${r.id}`, label: r.name })),
  { value: "shape:box", label: "Box" },
  { value: "shape:sphere", label: "Ball" },
  { value: "shape:cylinder", label: "Cylinder" },
  { value: "light:point", label: "Light" },
];

export function SceneDock({ sid, scene, assets }: { sid: string; scene: SceneDoc; assets: Record<string, AssetSpec> }) {
  const selected = useSceneUi(sid).status?.selected ?? null;
  const object = scene.objects.find((o) => o.id === selected) ?? null;

  const add = async (what: string) => {
    const [kind, id] = what.split(":");
    if (kind === "recipe" || kind === "asset") {
      if (kind === "recipe" && !assets[id]) useStore.getState().setFileContent(assetFile(id), sceneText(RECIPES.find((r) => r.id === id)!.make({})));
      return placeAsset(sid, id);
    }
    const at = await spotAhead(sid);
    let made = "";
    editScene((s) => {
      made = freeId(s.objects, kind === "light" ? "light" : id);
      s.objects.push(
        kind === "light"
          ? { id: made, light: { kind: "point", color: "#ffe2b0", intensity: 30 }, position: [at[0], 2.5, at[2]] }
          : {
              id: made,
              shape: id === "sphere" ? { kind: "sphere", radius: 0.5 } : id === "cylinder" ? { kind: "cylinder", radius: 0.5, height: 1 } : { kind: "box", size: [1, 1, 1], radius: 0.04 },
              material: { color: "#c4572f", roughness: 0.6 },
              position: [at[0], 0.5, at[2]],
            }
      );
    });
    selectSoon(sid, made);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-none border-b border-line p-2">
        <Select
          size="sm"
          ariaLabel="Add something"
          placeholder="Add to the scene"
          searchable
          value=""
          width={240}
          onChange={(v) => void add(v)}
          options={[...Object.keys(assets).filter((n) => !RECIPES.some((r) => r.id === n)).map((n) => ({ value: `asset:${n}`, label: n, hint: "yours" })), ...ADD]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ul className="py-1">
          {scene.objects.map((o) => (
            <li key={o.id}>
              <button
                onClick={() => void tellFrame(sid, "select", { id: o.id === selected ? null : o.id })}
                aria-pressed={o.id === selected}
                className={cx("flex h-7 w-full items-center gap-2 pr-3 text-left text-[12.5px]", o.id === selected ? "bg-hover text-fg" : "text-muted hover:bg-hover/50 hover:text-fg")}
                style={{ paddingLeft: o.parent ? 26 : 12 }}
              >
                <IconCube size={13} className="flex-none text-dim" />
                <span className="truncate">{o.name ?? o.id}</span>
                {o.control && <span className="ml-auto flex-none text-[11.5px] text-dim">{CONTROL.find((c) => c.value === o.control)?.label}</span>}
              </button>
            </li>
          ))}
        </ul>
        {!scene.objects.length && <p className="px-3 py-3 text-[12.5px] leading-relaxed text-faint">Nothing here yet. Add something above, or ask Spark.</p>}
        {scene.game === "chess" && <p className="px-3 py-3 text-[12.5px] leading-relaxed text-faint">Click a piece, then a square. White begins. Open Players to play against an agent.</p>}
      </div>
      <div className="max-h-[62%] flex-none overflow-y-auto border-t border-line">{object ? <Inspector key={object.id} sid={sid} o={object} /> : <World w={scene.world ?? {}} />}</div>
    </div>
  );
}

function Triple({ label, value, step, onChange }: { label: string; value: V3; step: number; onChange: (v: V3) => void }) {
  return (
    <div className="grid grid-cols-[58px_1fr_1fr_1fr] items-center gap-1">
      <span className="text-[12px] text-faint">{label}</span>
      {([0, 1, 2] as const).map((i) => (
        <NumberBox key={i} label={`${label} ${"xyz"[i]}`} value={value[i]} step={step} onChange={(n) => onChange(value.map((x, j) => (j === i ? n : x)) as V3)} />
      ))}
    </div>
  );
}

const tidy = (n: number) => String(Math.round(n * 1000) / 1000);

export function NumberBox({ label, value, step, min, onChange }: { label: string; value: number; step: number; min?: number; onChange: (n: number) => void }) {
  const [draft, setDraft] = useState(tidy(value));
  useEffect(() => setDraft(tidy(value)), [value]);
  const commit = () => {
    const n = Number(draft.replace(",", "."));
    if (draft.trim() && Number.isFinite(n) && n !== value && (min === undefined || n >= min)) onChange(n);
    else setDraft(tidy(value));
  };
  return <input aria-label={label} type="number" step={step} min={min} className={num} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}

const PHYSICS = [
  { value: "none", label: "No physics" },
  { value: "dynamic", label: "Falls and moves" },
  { value: "static", label: "Solid, stays put" },
  { value: "kinematic", label: "Solid, moved by rules" },
] as const;
const CONTROL = [
  { value: "none", label: "Not steered" },
  { value: "walk", label: "Walks" },
  { value: "drive", label: "Drives" },
  { value: "fly", label: "Flies" },
] as const;

function Inspector({ sid, o }: { sid: string; o: SceneObject }) {
  const change = (p: Partial<SceneObject>) =>
    editScene((s) => {
      const at = s.objects.findIndex((x) => x.id === o.id);
      if (at >= 0) s.objects[at] = Object.fromEntries(Object.entries({ ...s.objects[at], ...p }).filter(([, v]) => v !== undefined)) as unknown as SceneObject;
    });
  const scale: V3 = typeof o.scale === "number" ? [o.scale, o.scale, o.scale] : (o.scale ?? [1, 1, 1]);
  const physics = o.physics ? (typeof o.physics === "string" ? o.physics : (o.physics.type ?? "dynamic")) : "none";
  const copy = () => {
    const id = freeId(readScene(useStore.getState().files).scene.objects, o.id.replace(/-\d+$/, ""));
    editScene((s) => {
      s.objects.push({ ...structuredClone(o), id, position: [(o.position?.[0] ?? 0) + 1.2, o.position?.[1] ?? 0, o.position?.[2] ?? 0] });
    });
    selectSoon(sid, id);
  };
  const remove = () =>
    editScene((s) => {
      s.objects = s.objects.filter((x) => x.id !== o.id && x.parent !== o.id);
    });
  return (
    <div className="grid gap-2 p-3">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{o.name ?? o.id}</span>
        <IconButton className="size-7" onClick={copy} aria-label="Duplicate" title="Duplicate">
          <IconCopy size={14} />
        </IconButton>
        <IconButton className="size-7 hover:text-bad" onClick={remove} aria-label="Remove" title="Remove">
          <IconTrash size={14} />
        </IconButton>
      </div>
      <Triple label="Position" step={0.1} value={o.position ?? [0, 0, 0]} onChange={(position) => change({ position })} />
      <Triple label="Rotation" step={5} value={o.rotation ?? [0, 0, 0]} onChange={(rotation) => change({ rotation })} />
      <Triple label="Scale" step={0.1} value={scale} onChange={(v) => change({ scale: v[0] === v[1] && v[1] === v[2] ? v[0] : v })} />
      {(o.shape || o.light) && (
        <label className="grid grid-cols-[58px_1fr] items-center gap-1 text-[12px] text-faint">
          Color
          <input
            type="color"
            className="h-7 w-full cursor-pointer rounded-md border border-line bg-bg"
            value={o.light?.color ?? o.material?.color ?? "#cccccc"}
            onChange={(e) => change(o.light ? { light: { ...o.light, color: e.target.value } } : { material: { ...o.material, color: e.target.value } })}
          />
        </label>
      )}
      {!o.light && !o.parent && (
        <>
          <Select size="sm" ariaLabel="Physics" value={physics} options={[...PHYSICS]} onChange={(v) => change({ physics: v === "none" ? undefined : v })} />
          <Select size="sm" ariaLabel="Steering" value={o.control ?? "none"} options={[...CONTROL]} onChange={(v) => change({ control: v === "none" ? undefined : v })} />
        </>
      )}
    </div>
  );
}

const SKIES: { value: NonNullable<WorldSpec["environment"]>; label: string }[] = [
  { value: "sky", label: "Blue sky" },
  { value: "sunset", label: "Sunset" },
  { value: "overcast", label: "Overcast" },
  { value: "night", label: "Night" },
  { value: "studio", label: "Photo studio" },
  { value: "space", label: "Space" },
];

function World({ w }: { w: WorldSpec }) {
  const change = (p: Partial<WorldSpec>) =>
    editScene((s) => {
      s.world = { ...s.world, ...p };
    });
  return (
    <div className="grid gap-2 p-3">
      <span className="text-[13px] font-medium">World</span>
      <Select size="sm" ariaLabel="Surroundings" value={w.environment ?? "sky"} options={SKIES} onChange={(environment) => change({ environment })} />
      <div className="grid grid-cols-[1fr_90px] items-center gap-1 text-[12px] text-faint">
        Gravity (m/s²)
        <NumberBox label="Gravity" step={0.5} value={-(w.gravity?.[1] ?? -9.81)} onChange={(n) => change({ gravity: [0, -n, 0] })} />
        Brightness
        <NumberBox label="Brightness" step={0.1} min={0.05} value={w.exposure ?? 0.9} onChange={(exposure) => change({ exposure })} />
      </div>
    </div>
  );
}
