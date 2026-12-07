/* The Asset Studio: make a detailed asset from a recipe (or ask for one), take it apart, put it in the scene. */

import { useState, type ReactNode } from "react";
import { RECIPES } from "@/sandbox3d/recipes";
import { assetFile, assetSlug, type AssetSpec, type StudioView } from "@/sandbox3d/types";
import { sceneFrame, sceneText, useSandbox, useSceneUi } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { askSpark } from "../builder/ask";
import { IconCube, IconDownload, IconPause, IconPlay } from "../icons";
import { Select } from "../pickers";
import { Button, cx, inputCls, Segmented } from "../primitives";
import { tellFrame } from "./edit";
import { placeAsset } from "./SceneDock";

const n = (x: number) => Math.round(x).toLocaleString("en-US");
const ALL = "*all";

export function StudioDock({ sid, assets }: { sid: string; assets: Record<string, AssetSpec> }) {
  const { asset, stats } = useSceneUi(sid);
  const patch = useSandbox((s) => s.patch);
  const busy = useStore((s) => !!s.running);
  const [text, setText] = useState("");
  const [view, setView] = useState<StudioView>("solid");
  const [part, setPart] = useState<string | null>(null);
  const [anim, setAnim] = useState<string | null>(null);
  const names = Object.keys(assets).sort();
  const open = asset && assets[asset] ? asset : null;

  const show = (name: string | null) => {
    patch(sid, { asset: name, stats: null });
    setView("solid");
    setPart(null);
    setAnim(null);
  };
  const make = (id: string) => {
    const made = names.filter((x) => x === id || x.startsWith(`${id}-`)).length;
    let name = id;
    for (let k = 2; names.includes(name); k++) name = `${id}-${k}`;
    useStore.getState().setFileContent(assetFile(name), sceneText({ ...RECIPES.find((r) => r.id === id)!.make({ seed: made + 1 }), name }));
    show(name);
  };
  const ask = () => {
    if (!text.trim() || busy) return;
    askSpark(open ? `In the Asset Studio, change the 3D asset “${open}” (${assetFile(open)}): ${text.trim()}` : `Make this 3D asset in the Asset Studio, with as much detail as you can: ${text.trim()}`);
    setText("");
  };
  const exportGlb = async () => {
    try {
      const r = await sceneFrame(sid).call<{ data: ArrayBuffer }>("glb", { spec: assets[open!] });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([r.data], { type: "model/gltf-binary" }));
      a.download = `${assetSlug(open!)}.glb`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      useStore.getState().toast((e as Error).message, "error");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form
        className="flex-none border-b border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <input className={cx(inputCls, "h-8 text-[12.5px]")} value={text} onChange={(e) => setText(e.target.value)} placeholder={open ? "Ask Spark to change it" : "Describe an asset to make"} aria-label="Ask Spark" />
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!open ? (
          <>
            {names.length > 0 && (
              <Section title="In this project">
                {names.map((x) => (
                  <Row key={x} onClick={() => show(x)} label={x} hint={`${assets[x].parts?.length ?? 0} parts`} />
                ))}
              </Section>
            )}
            <Section title="Ready to make">
              {RECIPES.map((r) => (
                <Row key={r.id} onClick={() => make(r.id)} label={r.name} />
              ))}
            </Section>
          </>
        ) : (
          <>
            <div className="grid gap-2.5 border-b border-line p-3">
              <Select size="sm" ariaLabel="Asset" value={open} onChange={(v) => show(v === ALL ? null : v)} options={[{ value: ALL, label: "All assets" }, ...names.map((x) => ({ value: x, label: x }))]} />
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  className="flex-1"
                  onClick={() => {
                    patch(sid, { tab: "scene" });
                    void placeAsset(sid, open);
                  }}
                >
                  Place in scene
                </Button>
                <Button size="sm" onClick={() => void exportGlb()} title="Save as a .glb file, for Blender and game engines">
                  <IconDownload size={13} /> GLB
                </Button>
              </div>
              <Segmented<StudioView>
                size="sm"
                value={view}
                onChange={(v) => {
                  setView(v);
                  void tellFrame(sid, "look", { view: v, part });
                }}
                options={[
                  { value: "solid", label: "Solid" },
                  { value: "wire", label: "Mesh" },
                  { value: "uv", label: "UV" },
                  { value: "normals", label: "Normals" },
                ]}
              />
              {stats && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-[12px] leading-[1.7] text-faint [&>dd]:text-right [&>dd]:tabular-nums [&>dd]:text-fg">
                  <dt>Vertices</dt>
                  <dd>{n(stats.vertices)}</dd>
                  <dt>Triangles</dt>
                  <dd>{n(stats.triangles)}</dd>
                  <dt>Size</dt>
                  <dd>{stats.size.map((x) => Math.round(x * 100) / 100).join(" × ")} m</dd>
                </dl>
              )}
            </div>
            {!!stats?.animations.length && (
              <Section title="Animations">
                {stats.animations.map((a) => (
                  <button
                    key={a.name}
                    onClick={() => {
                      const next = anim === a.name ? null : a.name;
                      setAnim(next);
                      void tellFrame(sid, "studioAnimate", { name: next });
                    }}
                    aria-pressed={anim === a.name}
                    className={cx("flex h-7 w-full items-center gap-2 px-3 text-left text-[12.5px] hover:bg-hover/60", anim === a.name ? "text-fg" : "text-muted")}
                  >
                    {anim === a.name ? <IconPause size={12} /> : <IconPlay size={12} />}
                    {a.name}
                    <span className="ml-auto text-[11.5px] tabular-nums text-dim">{a.duration} s</span>
                  </button>
                ))}
              </Section>
            )}
            {stats && (
              <Section title="Materials">
                {stats.materials.map((m) => (
                  <div key={m.name} className="flex h-8 items-center gap-2 px-3 text-[12.5px] text-muted">
                    <span className="size-5 flex-none rounded-[5px] border border-line-strong bg-cover" style={m.thumb ? { backgroundImage: `url(${m.thumb})` } : { background: m.color }} />
                    <span className="truncate">{m.name}</span>
                    <span className="ml-auto flex-none text-[11.5px] text-dim">{m.texture ?? (m.metalness > 0.5 ? "metal" : "")}</span>
                  </div>
                ))}
              </Section>
            )}
            {stats && (
              <Section title={`Parts (${stats.parts.length})`}>
                {stats.parts.map((p) => (
                  <Row
                    key={p.id}
                    on={part === p.id}
                    label={p.id}
                    indent={!!p.parent}
                    hint={p.kind === "joint" ? "joint" : n(p.vertices)}
                    onClick={() => {
                      const next = part === p.id ? null : p.id;
                      setPart(next);
                      void tellFrame(sid, "look", { view, part: next });
                    }}
                  />
                ))}
              </Section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line py-2 last:border-0">
      <h4 className="px-3 pb-1 text-[12px] font-medium text-faint">{title}</h4>
      {children}
    </section>
  );
}

function Row({ label, hint, on, indent, onClick }: { label: string; hint?: string; on?: boolean; indent?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={on} className={cx("flex h-7 w-full items-center gap-2 pr-3 text-left text-[12.5px]", on ? "bg-hover text-fg" : "text-muted hover:bg-hover/50 hover:text-fg")} style={{ paddingLeft: indent ? 26 : 12 }}>
      <IconCube size={13} className="flex-none text-dim" />
      <span className="truncate">{label}</span>
      {hint && <span className="ml-auto flex-none text-[11.5px] tabular-nums text-dim">{hint}</span>}
    </button>
  );
}
