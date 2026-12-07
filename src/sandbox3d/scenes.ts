/* Scenes to start from. Each one is a set of ordinary workspace files. */

import { recipe } from "./recipes";
import { assetFile, SCENE_FILE, SCRIPT_FILE, type AssetSpec, type SceneDoc, type SceneObject, type V3 } from "./types";

export interface Starter {
  id: string;
  name: string;
  description: string;
  files: () => Record<string, string>;
}

/** long number lists on one line: a scene file should be readable */
export const sceneText = (v: unknown) => `${JSON.stringify(v, null, 2).replace(/\[\s+(-?[\d.e-]+(?:,\s+-?[\d.e-]+)*)\s+\]/g, (_, n: string) => `[${n.replace(/\s+/g, " ")}]`)}\n`;

const files = (scene: SceneDoc, assets: Record<string, AssetSpec> = {}, script = ""): Record<string, string> => ({
  [SCENE_FILE]: sceneText(scene),
  ...(script ? { [SCRIPT_FILE]: script } : {}),
  ...Object.fromEntries(Object.entries(assets).map(([n, a]) => [assetFile(n), sceneText(a)])),
});
const make = (id: string, o = {}) => recipe(id)!.make(o);

const stage = () => files({ title: "New scene", world: { environment: "sky" }, camera: { position: [7, 4.5, 9], target: [0, 0.8, 0] }, objects: [] });

const playground = () => {
  const objects: SceneObject[] = [
    { id: "hero", asset: "hero", position: [0, 0, 6], rotation: [0, 180, 0], control: "walk", speed: 4.5 },
    { id: "ramp", shape: { kind: "box", size: [3, 0.2, 5], radius: 0.04 }, material: { color: "#c9a26b", texture: "planks" }, position: [-6, 0.9, 0], rotation: [20, 0, 0], physics: { type: "static", friction: 0.6 } },
    { id: "wall", shape: { kind: "box", size: [8, 1, 0.4] }, material: { color: "#a4553f", texture: "brick", repeat: [4, 0.5] }, position: [0, 0.5, -9], physics: "static" },
  ];
  for (let row = 0; row < 4; row++)
    for (let i = 0; i < 4 - row; i++) objects.push({ id: `crate-${row + 1}-${i + 1}`, asset: "crate", position: [(i - (3 - row) / 2) * 1.04, row * 1.005, -4], physics: { type: "dynamic", mass: 6, friction: 0.6, restitution: 0.05 } });
  (["#e4572e", "#2e86ab", "#f3a712", "#7fb069"] as const).forEach((color, i) =>
    objects.push({ id: `ball-${i + 1}`, shape: { kind: "sphere", radius: 0.35 + i * 0.06 }, material: { color, roughness: 0.35, clearcoat: 0.6 }, position: [4 + i * 1.1, 2 + i, -1 - i * 0.6], physics: { type: "dynamic", mass: 2, restitution: 0.75 } })
  );
  [-1, 1].forEach((s, i) => objects.push({ id: `tree-${i + 1}`, asset: "tree", position: [s * 9, 0, -6] as V3 }));
  return files(
    { title: "Physics playground", world: { environment: "sky", ground: { texture: "grass", color: "#7f9a56", color2: "#5d7a3c" } }, camera: { position: [0, 4.2, 12.5], target: [0, 1.2, 4], follow: "hero" }, objects },
    { hero: make("character"), crate: make("crate"), tree: make("tree") },
    `// Runs when you press Play. WASD or arrows to walk, Space to jump, K to kick what is in front of you.
let kicks = 0;

function kick() {
  const me = spark.get("hero");
  for (const id of spark.all()) {
    const o = spark.get(id);
    if (id === "hero" || !o.body || o.body.mass === 0 || me.distanceTo(o.position) > 1.8) continue;
    const away = o.position.sub(me.position).setY(0).normalize();
    o.push([away.x * 30, 18, away.z * 30]);
    kicks++;
  }
  spark.state = { kicks };
  return { kicks };
}

spark.on("key", (code) => code === "KeyK" && kick());
spark.action("kick", "Kick everything the hero can reach", kick);
spark.on("update", () => spark.hud(\`Walk into the crates, or press K to kick. Kicks: \${kicks}\`));
`
  );
};

const track = () => {
  const objects: SceneObject[] = [
    { id: "car", asset: "car", position: [0, 0.02, 14], control: "drive", speed: 18 },
    { id: "road", shape: { kind: "box", size: [8, 0.04, 70] }, material: { color: "#3c3f44", texture: "concrete", color2: "#34373b", repeat: [4, 34], roughness: 0.9 }, position: [0, 0, -12] },
    { id: "jump", shape: { kind: "box", size: [5, 0.2, 6], radius: 0.03 }, material: { color: "#d9a441", texture: "stripes", color2: "#2b2b2b" }, position: [0, 0.75, -8], rotation: [15, 0, 0], physics: { type: "static", friction: 0.1 } },
  ];
  for (let i = 0; i < 9; i++) objects.push({ id: `line-${i + 1}`, shape: { kind: "box", size: [0.18, 0.05, 2.6] }, material: { color: "#f2efe6" }, position: [0, 0.012, 18 - i * 7.4] });
  for (let i = 0; i < 8; i++) objects.push({ id: `barrel-${i + 1}`, asset: "barrel", position: [(i % 2 ? 1 : -1) * (1.1 + (i % 3) * 0.5), 0, 4 - i * 4.4], physics: { type: "dynamic", mass: 3, shape: "cylinder" } });
  for (let i = 0; i < 8; i++) objects.push({ id: `lamp-${i + 1}`, asset: "lamp", position: [i % 2 ? 4.8 : -4.8, 0, 14 - Math.floor(i / 2) * 14] }, { id: `tree-${i + 1}`, asset: "tree", position: [(i % 2 ? 1 : -1) * (8 + (i % 3) * 2), 0, 10 - Math.floor(i / 2) * 13], rotation: [0, i * 70, 0], scale: 0.8 + (i % 4) * 0.12 });
  return files(
    { title: "Test track", world: { environment: "sunset", ground: { texture: "grass", color: "#6d7c45", color2: "#4f5c31" } }, camera: { position: [0, 4.5, 24], target: [0, 1.2, 12], follow: "car" }, objects },
    { car: make("car", { style: "sport" }), barrel: make("barrel"), lamp: make("lamp"), tree: make("tree", { style: "pine" }) },
    `// W or Up to accelerate, A and D to steer, Space to brake.
let best = 0;
spark.on("update", () => {
  const speed = Math.round(spark.get("car").velocity.length() * 3.6);
  best = Math.max(best, speed);
  spark.state = { speed, best };
  spark.hud(\`\${speed} km/h   Best \${best} km/h\`);
});
`
  );
};

const chess = () =>
  files(
    {
      title: "3D chess",
      game: "chess",
      world: { environment: "studio", exposure: 0.62, background: "#2b2a2c", ground: false, sun: { intensity: 2.2 } },
      camera: { position: [0, 8.2, 10.2], target: [0, 0, 0.4], fov: 45 },
      objects: [{ id: "tabletop", shape: { kind: "cylinder", radius: 9, height: 0.6, segments: 96 }, material: { color: "#4a3122", texture: "wood", color2: "#33200f", roughness: 0.4, clearcoat: 0.3, repeat: 3 }, position: [0, -0.72, 0] }],
    },
    {}
  );

const gallery = () =>
  files(
    {
      title: "Light study",
      world: { environment: "night", ground: false, ambient: 0.15, background: "#0b0b0e", sun: { intensity: 0 } },
      camera: { position: [0, 2.6, 8.6], target: [0, 1.5, 0], fov: 42 },
      objects: [
        { id: "floor", shape: { kind: "box", size: [8, 0.2, 8] }, material: { color: "#b9b4aa", texture: "tiles", color2: "#8f8a80", roughness: 0.25, repeat: 4 }, position: [0, -0.1, 0] },
        { id: "back", shape: { kind: "box", size: [8, 5, 0.2] }, material: { color: "#e9e4da", roughness: 0.95 }, position: [0, 2.5, -4] },
        { id: "left", shape: { kind: "box", size: [0.2, 5, 8] }, material: { color: "#b5402f", roughness: 0.95 }, position: [-4, 2.5, 0] },
        { id: "right", shape: { kind: "box", size: [0.2, 5, 8] }, material: { color: "#2f6b4f", roughness: 0.95 }, position: [4, 2.5, 0] },
        { id: "ceiling", shape: { kind: "box", size: [8, 0.2, 8] }, material: { color: "#e9e4da", roughness: 0.95 }, position: [0, 5.1, 0] },
        { id: "panel", shape: { kind: "box", size: [2.6, 0.06, 2.6] }, material: { color: "#000000", emissive: "#fff1dc", emissiveIntensity: 9 }, position: [0, 4.95, 0] },
        { id: "fill", light: { kind: "point", color: "#fff1dc", intensity: 26 }, position: [0, 4.4, 0] },
        { id: "glass", shape: { kind: "sphere", radius: 0.8 }, material: { color: "#ffffff", transmission: 1, ior: 1.5, roughness: 0 }, position: [1.7, 0.8, 1.2] },
        { id: "mirror", shape: { kind: "sphere", radius: 1 }, material: { color: "#f4f4f4", metalness: 1, roughness: 0.02 }, position: [-1.6, 1, -1.2] },
        { id: "gold", shape: { kind: "torus", radius: 0.5, tube: 0.18 }, material: { color: "#e2b04a", metalness: 1, roughness: 0.22 }, position: [-0.2, 0.18, 1.9], rotation: [90, 0, 0] },
        { id: "knight", asset: "knight", position: [0.55, 0, -0.9], rotation: [0, 35, 0], scale: 1.9 },
      ],
    },
    { knight: make("chess-knight") }
  );

export const STARTERS: Starter[] = [
  { id: "stage", name: "Empty stage", description: "Ground, sky and light", files: stage },
  { id: "playground", name: "Physics playground", description: "Walk around and knock things over", files: playground },
  { id: "track", name: "Test track", description: "A car to drive", files: track },
  { id: "chess", name: "3D chess", description: "The full rules, for you and your agents", files: chess },
  { id: "gallery", name: "Light study", description: "Glass, metal and glow, made for ray tracing", files: gallery },
];
export const starter = (id: string) => STARTERS.find((s) => s.id === id) ?? null;
