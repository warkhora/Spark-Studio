/* Detailed assets, made from parts. Each recipe takes a few options and returns an ordinary asset
   the agent (or you) can keep changing. Units are metres; assets stand on y = 0 and face +z,
   except vehicles, which drive towards -z. */

import type { AssetAnimation, AssetSpec, MaterialSpec, PartSpec, V2, V3 } from "./types";

export interface RecipeOptions {
  /** main color */
  color?: string;
  /** second color */
  accent?: string;
  /** the same number always gives the same result */
  seed?: number;
  /** which kind: depends on the recipe */
  style?: string;
}

const rng = (seed = 1) => {
  let s = (Math.floor(seed) || 1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const r2 = (x: number) => Math.round(x * 1000) / 1000;

/* ---------------- chess ---------------- */

export type PieceName = "pawn" | "knight" | "bishop" | "rook" | "queen" | "king";
const BASE: V2[] = [[0, 0], [0.34, 0], [0.36, 0.03], [0.36, 0.08], [0.33, 0.11], [0.29, 0.13], [0.31, 0.16], [0.3, 0.19], [0.24, 0.23]];
const PIECE: MaterialSpec = { color: "#efe3cb", roughness: 0.28, clearcoat: 0.7 };

export function chessPiece(name: PieceName): AssetSpec {
  const parts: PartSpec[] = [];
  const turned = (id: string, profile: V2[]) => parts.push({ id, shape: { kind: "lathe", profile, segments: 40 }, material: "body" });
  const collar = (id: string, y: number, r: number) => parts.push({ id, shape: { kind: "torus", radius: r, tube: 0.026, segments: 40 }, material: "body", position: [0, y, 0], rotation: [90, 0, 0] });
  parts.push({ id: "felt", shape: { kind: "cylinder", radius: 0.335, height: 0.012 }, material: "felt", position: [0, 0.004, 0] });
  switch (name) {
    case "pawn":
      turned("stem", [...BASE, [0.16, 0.32], [0.115, 0.46], [0.105, 0.56], [0.19, 0.6], [0.2, 0.625], [0.1, 0.65], [0, 0.66]]);
      collar("collar", 0.21, 0.255);
      parts.push({ id: "head", shape: { kind: "sphere", radius: 0.165, segments: 48 }, material: "body", position: [0, 0.77, 0] });
      break;
    case "rook":
      turned("stem", [...BASE, [0.21, 0.32], [0.18, 0.5], [0.175, 0.66], [0.25, 0.72], [0.265, 0.75], [0.265, 0.8], [0.2, 0.805], [0, 0.805]]);
      collar("collar", 0.21, 0.265);
      parts.push({ id: "battlements", shape: { kind: "box", size: [0.07, 0.12, 0.13], radius: 0.012 }, material: "body", position: [0, 0.85, 0], modifiers: [{ kind: "radial", count: 8, radius: 0.225 }] });
      parts.push({ id: "rim", shape: { kind: "cylinder", radius: 0.262, height: 0.05, open: true }, material: "body", position: [0, 0.815, 0] });
      break;
    case "bishop":
      turned("stem", [...BASE, [0.16, 0.34], [0.11, 0.52], [0.1, 0.72], [0.2, 0.77], [0.2, 0.795], [0.1, 0.82], [0, 0.83]]);
      collar("collar", 0.21, 0.255);
      collar("neck", 0.74, 0.13);
      parts.push({ id: "mitre", shape: { kind: "lathe", profile: [[0, 0.8], [0.11, 0.82], [0.168, 0.9], [0.165, 0.98], [0.11, 1.09], [0.04, 1.16], [0, 1.17]] }, material: "body" });
      parts.push({ id: "cut", shape: { kind: "cylinder", radius: 0.13, height: 0.02 }, material: "slot", position: [0, 1, 0.02], rotation: [-38, 0, 0] });
      parts.push({ id: "tip", shape: { kind: "sphere", radius: 0.048 }, material: "body", position: [0, 1.2, 0] });
      break;
    case "queen":
      turned("stem", [...BASE, [0.18, 0.36], [0.125, 0.58], [0.115, 0.88], [0.215, 0.94], [0.215, 0.965], [0.13, 0.99], [0.15, 1.05], [0.225, 1.2], [0.2, 1.21], [0.12, 1.16], [0, 1.16]]);
      collar("collar", 0.21, 0.265);
      collar("neck", 0.91, 0.145);
      parts.push({ id: "crown", shape: { kind: "sphere", radius: 0.038 }, material: "body", position: [0, 1.215, 0], modifiers: [{ kind: "radial", count: 9, radius: 0.2 }] });
      parts.push({ id: "dome", shape: { kind: "sphere", radius: 0.125, cut: 0.5 }, material: "body", position: [0, 1.16, 0] });
      parts.push({ id: "pearl", shape: { kind: "sphere", radius: 0.055 }, material: "body", position: [0, 1.32, 0] });
      break;
    case "king":
      turned("stem", [...BASE, [0.19, 0.36], [0.135, 0.6], [0.125, 0.96], [0.225, 1.02], [0.225, 1.045], [0.14, 1.07], [0.16, 1.12], [0.22, 1.28], [0.18, 1.31], [0.09, 1.34], [0, 1.36]]);
      collar("collar", 0.21, 0.275);
      collar("neck", 0.99, 0.155);
      parts.push({ id: "cross-up", shape: { kind: "extrude", outline: [[-0.05, 0], [0.05, 0], [0.028, 0.1], [0.045, 0.24], [-0.045, 0.24], [-0.028, 0.1]], depth: 0.05, bevel: 0.012 }, material: "body", position: [0, 1.36, 0] });
      parts.push({ id: "cross-bar", shape: { kind: "box", size: [0.22, 0.062, 0.062], radius: 0.015 }, material: "body", position: [0, 1.49, 0] });
      break;
    case "knight":
      turned("base", [...BASE, [0.22, 0.27], [0.2, 0.3], [0, 0.3]]);
      collar("collar", 0.21, 0.27);
      // the neck and head: soft volumes melted into one horse
      parts.push({
        id: "horse",
        material: "body",
        shape: {
          kind: "blob",
          blend: 0.1,
          resolution: 72,
          balls: [
            { at: [0, 0.3, -0.02], r: 0.19, to: [0, 0.52, -0.1], r2: 0.17 },
            { at: [0, 0.52, -0.1], r: 0.165, to: [0, 0.78, -0.06], r2: 0.135 },
            { at: [0, 0.78, -0.06], r: 0.135, to: [0, 0.93, 0.02], r2: 0.11 },
            { at: [0, 0.91, 0.04], r: 0.115, to: [0, 0.77, 0.24], r2: 0.075 },
            { at: [0, 0.76, 0.25], r: 0.078, to: [0, 0.71, 0.29], r2: 0.062 },
            { at: [0, 0.8, 0.06], r: 0.1 },
            { at: [0.045, 0.99, -0.03], r: 0.034, to: [0.06, 1.09, -0.02], r2: 0.012 },
            { at: [-0.045, 0.99, -0.03], r: 0.034, to: [-0.06, 1.09, -0.02], r2: 0.012 },
            { at: [0.07, 0.9, 0.08], r: 0.03 },
            { at: [-0.07, 0.9, 0.08], r: 0.03 },
            { at: [0, 0.4, 0.06], r: 0.12 },
          ],
        },
      });
      parts.push({ id: "mane", shape: { kind: "box", size: [0.05, 0.085, 0.1], radius: 0.02 }, material: "body", position: [0, 0.46, -0.265], rotation: [8, 0, 0], modifiers: [{ kind: "array", count: 5, offset: [0, 0.1, 0.014] }] });
      parts.push({ id: "forelock", shape: { kind: "capsule", radius: 0.028, height: 0.09 }, material: "body", position: [0, 0.985, 0.05], rotation: [60, 0, 0] });
      parts.push({ id: "eyes", shape: { kind: "blob", blend: 0.005, resolution: 60, balls: [{ at: [0.094, 0.905, 0.1], r: 0.017 }, { at: [-0.094, 0.905, 0.1], r: 0.017 }] }, material: "slot" });
      parts.push({ id: "nostrils", shape: { kind: "blob", blend: 0.005, resolution: 60, balls: [{ at: [0.045, 0.735, 0.335], r: 0.014 }, { at: [-0.045, 0.735, 0.335], r: 0.014 }] }, material: "slot" });
      break;
  }
  return { name: `chess-${name}`, description: `A chess ${name}`, materials: { body: PIECE, felt: { color: "#1f4d35", roughness: 1 }, slot: { color: "#1a1411", roughness: 0.6 } }, parts };
}

export function chessBoard(o: RecipeOptions = {}): AssetSpec {
  const parts: PartSpec[] = [];
  const square = (dark: boolean) => {
    const p: V3[] = [];
    for (let x = 0; x < 8; x++) for (let z = 0; z < 8; z++) if ((x + z) % 2 === (dark ? 1 : 0)) p.push([x - 3.5, -0.02, z - 3.5]);
    return p;
  };
  for (const [name, dark] of [["light", false], ["dark", true]] as const) square(dark).forEach((p, i) => parts.push({ id: `${name}-${i}`, shape: { kind: "box", size: [0.998, 0.04, 0.998], radius: 0.006, segments: 1 }, material: name, position: p }));
  parts.push({ id: "frame", shape: { kind: "box", size: [9.1, 0.24, 9.1], radius: 0.08 }, material: "frame", position: [0, -0.165, 0] });
  for (const [id, pos, size] of [["n", [0, 0, -4.27], [9, 0.09, 0.5]], ["s", [0, 0, 4.27], [9, 0.09, 0.5]], ["w", [-4.27, 0, 0], [0.5, 0.09, 8.06]], ["e", [4.27, 0, 0], [0.5, 0.09, 8.06]]] as [string, V3, V3][])
    parts.push({ id: `edge-${id}`, shape: { kind: "box", size, radius: 0.03 }, material: "frame", position: [pos[0], -0.02, pos[2]] });
  parts.push({ id: "inlay", shape: { kind: "box", size: [8.12, 0.05, 8.12] }, material: "brass", position: [0, -0.04, 0] });
  return {
    name: "chess-board",
    description: "A chessboard, one metre per square, its surface at y = 0",
    materials: {
      light: { color: o.color ?? "#d8b98a", texture: "wood", color2: "#b08a55", roughness: 0.32, clearcoat: 0.5, bump: 0.02 },
      dark: { color: o.accent ?? "#5b3620", texture: "wood", color2: "#2c170c", roughness: 0.32, clearcoat: 0.5, bump: 0.02 },
      frame: { color: "#4a2a18", texture: "wood", color2: "#1f0f07", roughness: 0.35, clearcoat: 0.6, repeat: [3, 1], bump: 0.03 },
      brass: { color: "#c9a24a", metalness: 1, roughness: 0.28 },
    },
    parts,
  };
}

/* ---------------- people and creatures ---------------- */

const swing = (target: string, a: number, b: number, d: number, axis = 0): AssetAnimation["tracks"][number] => {
  const v = (x: number): number[] => [0, 0, 0].map((_, i) => (i === axis ? x : 0));
  return { target, property: "rotation", keys: [{ t: 0, v: v(a) }, { t: d / 2, v: v(b) }, { t: d, v: v(a) }] };
};
const bob = (target: string, h: number, d: number): AssetAnimation["tracks"][number] => ({
  target,
  property: "position",
  keys: [{ t: 0, v: [0, 0, 0] }, { t: d / 4, v: [0, h, 0] }, { t: d / 2, v: [0, 0, 0] }, { t: (d * 3) / 4, v: [0, h, 0] }, { t: d, v: [0, 0, 0] }],
});
function gait(name: string, d: number, leg: number, knee: number, arm: number, h: number, lean = 0): AssetAnimation {
  return {
    name,
    duration: d,
    loop: true,
    tracks: [
      swing("hip-l", -leg, leg, d),
      swing("hip-r", leg, -leg, d),
      { target: "knee-l", property: "rotation", keys: [{ t: 0, v: [4, 0, 0] }, { t: d * 0.25, v: [4, 0, 0] }, { t: d * 0.72, v: [knee, 0, 0] }, { t: d, v: [4, 0, 0] }] },
      { target: "knee-r", property: "rotation", keys: [{ t: 0, v: [knee * 0.6, 0, 0] }, { t: d * 0.22, v: [knee, 0, 0] }, { t: d * 0.5, v: [4, 0, 0] }, { t: d * 0.75, v: [4, 0, 0] }, { t: d, v: [knee * 0.6, 0, 0] }] },
      swing("shoulder-l", arm, -arm, d),
      swing("shoulder-r", -arm, arm, d),
      { target: "elbow-l", property: "rotation", keys: [{ t: 0, v: [-arm * 0.5, 0, 0] }] },
      { target: "elbow-r", property: "rotation", keys: [{ t: 0, v: [-arm * 0.5, 0, 0] }] },
      { target: "spine", property: "rotation", keys: [{ t: 0, v: [lean, -5, 0] }, { t: d / 2, v: [lean, 5, 0] }, { t: d, v: [lean, -5, 0] }] },
      bob("root", h, d),
    ],
  };
}
const MOVES: AssetAnimation[] = [
  { name: "idle", duration: 3, loop: true, tracks: [{ target: "spine", property: "rotation", keys: [{ t: 0, v: [0, 0, 0] }, { t: 1.5, v: [1.5, 1, 0] }, { t: 3, v: [0, 0, 0] }] }, { target: "neck", property: "rotation", keys: [{ t: 0, v: [0, -4, 0] }, { t: 1.5, v: [2, 5, 0] }, { t: 3, v: [0, -4, 0] }] }, swing("shoulder-l", 2, -2, 3), swing("shoulder-r", -2, 2, 3)] },
  gait("walk", 1, 26, 42, 24, 0.025),
  gait("run", 0.62, 44, 84, 46, 0.06, 10),
  { name: "jump", duration: 0.6, loop: false, tracks: [{ target: "hip-l", property: "rotation", keys: [{ t: 0, v: [-20, 0, 0] }, { t: 0.3, v: [-48, 0, 0] }] }, { target: "hip-r", property: "rotation", keys: [{ t: 0, v: [10, 0, 0] }] }, { target: "knee-l", property: "rotation", keys: [{ t: 0, v: [60, 0, 0] }] }, { target: "knee-r", property: "rotation", keys: [{ t: 0, v: [34, 0, 0] }] }, { target: "shoulder-l", property: "rotation", keys: [{ t: 0, v: [0, 0, 0] }, { t: 0.2, v: [-60, 0, 40] }] }, { target: "shoulder-r", property: "rotation", keys: [{ t: 0, v: [0, 0, 0] }, { t: 0.2, v: [-60, 0, -40] }] }] },
  { name: "wave", duration: 1.2, loop: true, tracks: [{ target: "shoulder-r", property: "rotation", keys: [{ t: 0, v: [0, 0, -150] }] }, { target: "elbow-r", property: "rotation", keys: [{ t: 0, v: [0, 0, -20] }, { t: 0.6, v: [0, 0, 30] }, { t: 1.2, v: [0, 0, -20] }] }, { target: "neck", property: "rotation", keys: [{ t: 0, v: [0, 0, 5] }] }] },
];

function character(o: RecipeOptions): AssetSpec {
  const r = rng(o.seed ?? 1);
  const skin = ["#f1c7a5", "#d9a27c", "#a86f4b", "#6d4530"][Math.floor(r() * 4)];
  const hair = ["#2a1b12", "#5a3820", "#8c5a2b", "#111111", "#7a2e1d"][Math.floor(r() * 5)];
  const long = o.style ? /long/.test(o.style) : r() > 0.5;
  const parts: PartSpec[] = [
    { id: "root", position: [0, 0.9, 0] },
    { id: "pelvis", parent: "root", shape: { kind: "loft", sections: [{ at: [0, -0.1, 0], size: [0.22, 0.16], power: 2.4 }, { at: [0, -0.02, 0], size: [0.33, 0.22], power: 2.6 }, { at: [0, 0.09, 0], size: [0.3, 0.2], power: 2.5 }] }, material: "trousers" },
    { id: "belt", parent: "root", shape: { kind: "loft", sections: [{ at: [0, 0.06, 0], size: [0.315, 0.215], power: 2.5 }, { at: [0, 0.1, 0], size: [0.31, 0.21], power: 2.5 }], steps: 2 }, material: "leather" },
    { id: "buckle", parent: "root", shape: { kind: "box", size: [0.06, 0.045, 0.02], radius: 0.008 }, material: "metal", position: [0, 0.08, 0.105] },
    { id: "spine", parent: "root", position: [0, 0.08, 0] },
    { id: "torso", parent: "spine", shape: { kind: "loft", sections: [{ at: [0, 0, 0], size: [0.3, 0.2], power: 2.5 }, { at: [0, 0.14, 0.005], size: [0.29, 0.195], power: 2.5 }, { at: [0, 0.32, 0.012], size: [0.38, 0.235], power: 2.6 }, { at: [0, 0.43, 0], size: [0.38, 0.2], power: 2.6 }, { at: [0, 0.49, -0.005], size: [0.2, 0.14], power: 2.2 }, { at: [0, 0.515, 0], size: [0.13, 0.125] }] }, material: "shirt" },
    { id: "placket", parent: "spine", shape: { kind: "tube", path: [[0, 0.02, 0.102], [0, 0.16, 0.104], [0, 0.32, 0.131], [0, 0.44, 0.1]], radius: 0.006 }, material: "accent" },
    { id: "neck", parent: "spine", position: [0, 0.5, 0] },
    { id: "throat", parent: "neck", shape: { kind: "cylinder", radiusTop: 0.052, radiusBottom: 0.062, height: 0.12 }, material: "skin", position: [0, 0.03, 0] },
    {
      id: "head",
      parent: "neck",
      position: [0, 0.2, 0.008],
      material: "skin",
      shape: {
        kind: "blob",
        blend: 0.05,
        resolution: 60,
        balls: [
          { at: [0, 0.035, -0.012], r: 0.118 },
          { at: [0, -0.05, 0.03], r: 0.072, to: [0, -0.085, 0.045], r2: 0.05 },
          { at: [0, -0.012, 0.118], r: 0.014, to: [0, -0.03, 0.134], r2: 0.018 },
          { at: [0.118, 0, 0], r: 0.018, to: [0.12, 0.035, -0.008], r2: 0.02 },
          { at: [-0.118, 0, 0], r: 0.018, to: [-0.12, 0.035, -0.008], r2: 0.02 },
          { at: [0.05, -0.02, 0.08], r: 0.034 },
          { at: [-0.05, -0.02, 0.08], r: 0.034 },
        ],
      },
    },
    { id: "eyes", parent: "head", shape: { kind: "blob", blend: 0.002, resolution: 64, balls: [{ at: [0.043, 0.022, 0.098], r: 0.021 }, { at: [-0.043, 0.022, 0.098], r: 0.021 }] }, material: "white" },
    { id: "irises", parent: "head", shape: { kind: "blob", blend: 0.002, resolution: 64, balls: [{ at: [0.043, 0.022, 0.109], r: 0.0125 }, { at: [-0.043, 0.022, 0.109], r: 0.0125 }] }, material: "iris" },
    { id: "brows", parent: "head", shape: { kind: "tube", path: [[0.02, 0.053, 0.112], [0.045, 0.06, 0.106], [0.07, 0.052, 0.09]], radius: 0.007, radiusEnd: 0.004 }, material: "hair", modifiers: [{ kind: "mirror" }] },
    { id: "mouth", parent: "head", shape: { kind: "tube", path: [[-0.03, -0.068, 0.094], [0, -0.075, 0.101], [0.03, -0.068, 0.094]], radius: 0.006 }, material: "lips" },
    {
      id: "hair",
      parent: "head",
      material: "hair",
      shape: {
        kind: "blob",
        blend: 0.05,
        resolution: 52,
        balls: [
          { at: [0, 0.07, -0.03], r: 0.118 },
          { at: [0.06, 0.1, 0.04], r: 0.052 },
          { at: [-0.05, 0.11, 0.045], r: 0.056 },
          { at: [0.1, 0.04, -0.04], r: 0.042 },
          { at: [-0.1, 0.04, -0.04], r: 0.042 },
          { at: [0, 0, -0.1], r: 0.07 },
          ...(long ? [{ at: [0, -0.03, -0.1] as V3, r: 0.08, to: [0, -0.2, -0.1] as V3, r2: 0.06 }, { at: [0.09, 0, -0.06] as V3, r: 0.045, to: [0.09, -0.16, -0.06] as V3, r2: 0.03 }, { at: [-0.09, 0, -0.06] as V3, r: 0.045, to: [-0.09, -0.16, -0.06] as V3, r2: 0.03 }] : []),
        ],
      },
    },
  ];
  for (const [s, k] of [["l", 1], ["r", -1]] as const) {
    parts.push(
      { id: `shoulder-${s}`, parent: "spine", position: [0.2 * k, 0.42, 0], rotation: [0, 0, 7 * k] },
      { id: `sleeve-${s}`, parent: `shoulder-${s}`, shape: { kind: "loft", sections: [{ at: [-0.02 * k, 0.05, 0], size: [0.1, 0.12] }, { at: [0.008 * k, 0, 0], size: [0.135, 0.135] }, { at: [0.01 * k, -0.13, 0], size: [0.108, 0.112] }, { at: [0.01 * k, -0.21, 0], size: [0.112, 0.115] }] }, material: "shirt" },
      { id: `upper-arm-${s}`, parent: `shoulder-${s}`, shape: { kind: "loft", sections: [{ at: [0.01 * k, -0.15, 0], size: [0.082, 0.084] }, { at: [0.01 * k, -0.28, 0], size: [0.07, 0.074] }] }, material: "skin" },
      { id: `elbow-${s}`, parent: `shoulder-${s}`, position: [0.01 * k, -0.27, 0] },
      { id: `forearm-${s}`, parent: `elbow-${s}`, shape: { kind: "loft", sections: [{ at: [0, 0.03, 0], size: [0.068, 0.072] }, { at: [0, -0.07, 0], size: [0.076, 0.072] }, { at: [0, -0.23, 0], size: [0.05, 0.046] }] }, material: "skin" },
      { id: `hand-${s}`, parent: `elbow-${s}`, position: [0, -0.28, 0.008], shape: { kind: "blob", blend: 0.018, resolution: 46, balls: [{ at: [0, 0.03, 0], r: 0.026, to: [0, -0.03, 0.004], r2: 0.033 }, ...[-0.028, -0.009, 0.01, 0.028].map((z) => ({ at: [0, -0.045, z] as V3, r: 0.0125, to: [-0.008 * k, -0.105 + Math.abs(z) * 0.5, z * 1.1] as V3, r2: 0.009 })), { at: [0, -0.01, 0.03] as V3, r: 0.014, to: [-0.01 * k, -0.06, 0.052] as V3, r2: 0.01 }] }, material: "skin" },
      { id: `hip-${s}`, parent: "root", position: [0.09 * k, -0.04, 0] },
      { id: `thigh-${s}`, parent: `hip-${s}`, shape: { kind: "loft", sections: [{ at: [0, 0.06, 0], size: [0.15, 0.17] }, { at: [0.005 * k, -0.1, 0], size: [0.165, 0.175] }, { at: [0, -0.28, 0.004], size: [0.13, 0.14] }, { at: [0, -0.42, 0], size: [0.112, 0.122] }] }, material: "trousers" },
      { id: `knee-${s}`, parent: `hip-${s}`, position: [0, -0.41, 0] },
      { id: `shin-${s}`, parent: `knee-${s}`, shape: { kind: "loft", sections: [{ at: [0, 0.03, 0], size: [0.112, 0.12] }, { at: [0, -0.12, -0.012], size: [0.12, 0.128] }, { at: [0, -0.36, 0], size: [0.105, 0.115] }] }, material: "trousers" },
      { id: `shoe-${s}`, parent: `knee-${s}`, position: [0, -0.39, 0], shape: { kind: "loft", axis: "z", sections: [{ at: [0, -0.005, -0.085], size: [0.06, 0.07], power: 2.6 }, { at: [0, 0, -0.05], size: [0.092, 0.11], power: 2.6 }, { at: [0, -0.004, 0.02], size: [0.098, 0.1], power: 2.6 }, { at: [0, -0.02, 0.1], size: [0.1, 0.066], power: 2.6 }, { at: [0, -0.03, 0.155], size: [0.05, 0.036], power: 2.4 }] }, material: "shoes" },
      { id: `sole-${s}`, parent: `knee-${s}`, position: [0, -0.447, 0.033], shape: { kind: "box", size: [0.1, 0.022, 0.25], radius: 0.01 }, material: "sole" }
    );
  }
  return {
    name: "character",
    description: "A person with joints: idle, walk, run, jump, wave",
    materials: {
      skin: { color: skin, roughness: 0.6 },
      hair: { color: hair, roughness: 0.7, texture: "brushed", color2: "#000000", repeat: [3, 1], bump: 0.3 },
      shirt: { color: o.color ?? "#2f6f8f", texture: "fabric", roughness: 0.9, repeat: 2, bump: 0.15 },
      accent: { color: "#f4efe6", roughness: 0.6 },
      trousers: { color: o.accent ?? "#2c3240", texture: "fabric", roughness: 0.95, repeat: 2, bump: 0.2 },
      leather: { color: "#5a3a22", texture: "leather", roughness: 0.6 },
      metal: { color: "#d4b46a", metalness: 1, roughness: 0.3 },
      shoes: { color: "#3a2a20", texture: "leather", roughness: 0.5, clearcoat: 0.3 },
      sole: { color: "#d9d4c8", roughness: 0.9 },
      white: { color: "#ffffff", roughness: 0.25 },
      iris: { color: "#2b1d14", roughness: 0.12, clearcoat: 1 },
      lips: { color: "#a5574a", roughness: 0.5 },
    },
    parts,
    animations: MOVES,
  };
}

function robot(o: RecipeOptions): AssetSpec {
  const parts: PartSpec[] = [
    { id: "root", position: [0, 0.95, 0] },
    { id: "pelvis", parent: "root", shape: { kind: "box", size: [0.34, 0.16, 0.24], radius: 0.05 }, material: "dark" },
    { id: "spine", parent: "root", position: [0, 0.1, 0] },
    { id: "waist", parent: "spine", shape: { kind: "cylinder", radius: 0.09, height: 0.03 }, material: "dark", modifiers: [{ kind: "array", count: 4, offset: [0, 0.034, 0] }] },
    { id: "chest", parent: "spine", shape: { kind: "loft", sections: [{ at: [0, 0.12, 0], size: [0.3, 0.24], power: 5 }, { at: [0, 0.26, 0.01], size: [0.46, 0.32], power: 5 }, { at: [0, 0.44, 0], size: [0.5, 0.3], power: 5 }, { at: [0, 0.54, 0], size: [0.26, 0.2], power: 4 }] }, material: "shell" },
    { id: "core", parent: "spine", shape: { kind: "cylinder", radius: 0.07, height: 0.03 }, material: "glow", position: [0, 0.34, 0.165], rotation: [90, 0, 0] },
    { id: "core-ring", parent: "spine", shape: { kind: "torus", radius: 0.085, tube: 0.014 }, material: "metal", position: [0, 0.34, 0.17] },
    { id: "vents", parent: "spine", shape: { kind: "box", size: [0.1, 0.012, 0.02], radius: 0.004 }, material: "dark", position: [0.15, 0.4, 0.148], modifiers: [{ kind: "array", count: 4, offset: [0, -0.03, 0] }, { kind: "array", count: 2, offset: [-0.3, 0, 0] }] },
    { id: "pack", parent: "spine", shape: { kind: "box", size: [0.3, 0.3, 0.12], radius: 0.04 }, material: "accent", position: [0, 0.34, -0.19] },
    { id: "neck", parent: "spine", position: [0, 0.55, 0] },
    { id: "neck-joint", parent: "neck", shape: { kind: "cylinder", radius: 0.055, height: 0.1 }, material: "dark", position: [0, 0.03, 0] },
    { id: "head", parent: "neck", position: [0, 0.2, 0.01], shape: { kind: "box", size: [0.3, 0.25, 0.27], radius: 0.08, segments: 6 }, material: "shell" },
    { id: "visor", parent: "head", position: [0, 0.015, 0.09], shape: { kind: "box", size: [0.24, 0.11, 0.1], radius: 0.045, segments: 6 }, material: "glass" },
    { id: "eyes", parent: "head", shape: { kind: "capsule", radius: 0.017, height: 0.03 }, material: "glow", position: [-0.05, 0.015, 0.138], modifiers: [{ kind: "array", count: 2, offset: [0.1, 0, 0] }] },
    { id: "ears", parent: "head", shape: { kind: "cylinder", radius: 0.055, height: 0.36 }, material: "accent", rotation: [0, 0, 90] },
    { id: "antenna", parent: "head", shape: { kind: "tube", path: [[0.1, 0.1, 0], [0.115, 0.2, -0.01], [0.12, 0.27, -0.03]], radius: 0.008, radiusEnd: 0.005 }, material: "metal" },
    { id: "antenna-tip", parent: "head", shape: { kind: "sphere", radius: 0.018 }, material: "glow", position: [0.12, 0.28, -0.032] },
  ];
  for (const [s, k] of [["l", 1], ["r", -1]] as const)
    parts.push(
      { id: `shoulder-${s}`, parent: "spine", position: [0.31 * k, 0.43, 0] },
      { id: `pauldron-${s}`, parent: `shoulder-${s}`, shape: { kind: "sphere", radius: 0.105, cut: 0.6 }, material: "accent", position: [0.01 * k, 0.005, 0] },
      { id: `upper-arm-${s}`, parent: `shoulder-${s}`, shape: { kind: "capsule", radius: 0.052, height: 0.17 }, material: "dark", position: [0, -0.14, 0] },
      { id: `elbow-${s}`, parent: `shoulder-${s}`, position: [0, -0.28, 0] },
      { id: `elbow-joint-${s}`, parent: `elbow-${s}`, shape: { kind: "cylinder", radius: 0.06, height: 0.12 }, material: "metal", rotation: [0, 0, 90] },
      { id: `forearm-${s}`, parent: `elbow-${s}`, shape: { kind: "loft", sections: [{ at: [0, -0.04, 0], size: [0.1, 0.1], power: 4 }, { at: [0, -0.14, 0], size: [0.15, 0.15], power: 4 }, { at: [0, -0.28, 0], size: [0.11, 0.11], power: 4 }] }, material: "shell" },
      { id: `hand-${s}`, parent: `elbow-${s}`, shape: { kind: "box", size: [0.07, 0.06, 0.09], radius: 0.02 }, material: "dark", position: [0, -0.31, 0] },
      { id: `fingers-${s}`, parent: `elbow-${s}`, shape: { kind: "capsule", radius: 0.014, height: 0.055 }, material: "metal", position: [0, -0.375, -0.032], modifiers: [{ kind: "array", count: 3, offset: [0, 0, 0.032] }] },
      { id: `hip-${s}`, parent: "root", position: [0.11 * k, -0.06, 0] },
      { id: `hip-joint-${s}`, parent: `hip-${s}`, shape: { kind: "sphere", radius: 0.085 }, material: "metal" },
      { id: `thigh-${s}`, parent: `hip-${s}`, shape: { kind: "loft", sections: [{ at: [0, -0.04, 0], size: [0.12, 0.14], power: 4 }, { at: [0, -0.2, 0.005], size: [0.15, 0.17], power: 4 }, { at: [0, -0.36, 0], size: [0.11, 0.12], power: 4 }] }, material: "shell" },
      { id: `knee-${s}`, parent: `hip-${s}`, position: [0, -0.4, 0] },
      { id: `knee-joint-${s}`, parent: `knee-${s}`, shape: { kind: "cylinder", radius: 0.07, height: 0.14 }, material: "metal", rotation: [0, 0, 90] },
      { id: `shin-${s}`, parent: `knee-${s}`, shape: { kind: "loft", sections: [{ at: [0, -0.04, 0], size: [0.12, 0.13], power: 4 }, { at: [0, -0.2, 0.01], size: [0.17, 0.18], power: 4 }, { at: [0, -0.38, 0], size: [0.13, 0.14], power: 4 }] }, material: "accent" },
      { id: `foot-${s}`, parent: `knee-${s}`, shape: { kind: "loft", axis: "z", sections: [{ at: [0, 0, -0.1], size: [0.13, 0.09], power: 5 }, { at: [0, 0, 0.05], size: [0.16, 0.1], power: 5 }, { at: [0, -0.02, 0.17], size: [0.13, 0.05], power: 5 }] }, material: "dark", position: [0, -0.44, 0.02] }
    );
  return {
    name: "robot",
    description: "A friendly robot with joints: idle, walk, run, jump, wave",
    materials: {
      shell: { color: o.color ?? "#eef0f2", roughness: 0.3, metalness: 0.1, clearcoat: 0.8 },
      accent: { color: o.accent ?? "#f2a41f", roughness: 0.35, clearcoat: 0.7 },
      dark: { color: "#24272d", roughness: 0.55, metalness: 0.4 },
      metal: { color: "#a9b0b8", metalness: 1, roughness: 0.3 },
      glass: { color: "#0b1016", roughness: 0.06, clearcoat: 1 },
      glow: { color: "#000000", emissive: "#4fe3ff", emissiveIntensity: 3.5 },
    },
    parts,
    animations: MOVES,
  };
}

function dog(o: RecipeOptions): AssetSpec {
  const legs: PartSpec[] = [["hip-l", 0.09, 0.25], ["hip-r", -0.09, 0.25], ["shoulder-l", 0.09, -0.25], ["shoulder-r", -0.09, -0.25]].flatMap(([id, x, z]) => {
    // the front legs swing with the opposite back legs
    const back = (z as number) < 0;
    const knee = String(id).replace(back ? "shoulder" : "hip", back ? "elbow" : "knee");
    return [
      { id: id as string, parent: "root", position: [x as number, 0.02, z as number] as V3 },
      { id: `${id}-leg`, parent: id as string, material: "fur", shape: { kind: "blob" as const, blend: 0.05, resolution: 40, balls: [{ at: [0, 0, 0] as V3, r: back ? 0.095 : 0.075, to: [0, -0.22, back ? -0.03 : 0.01] as V3, r2: 0.045 }] } },
      { id: knee, parent: id as string, position: [0, -0.22, back ? -0.03 : 0.01] as V3 },
      { id: `${id}-paw`, parent: knee, material: "fur", shape: { kind: "blob" as const, blend: 0.03, resolution: 40, balls: [{ at: [0, 0, 0] as V3, r: 0.044, to: [0, -0.2, 0.015] as V3, r2: 0.038 }, { at: [0, -0.215, 0.05] as V3, r: 0.043 }] } },
    ];
  });
  return {
    name: "dog",
    description: "A dog: idle, walk, run",
    materials: { fur: { color: o.color ?? "#b9854f", roughness: 0.95, texture: "noise", color2: "#7c5228", repeat: 3, bump: 0.6 }, light: { color: o.accent ?? "#efe0c6", roughness: 0.95 }, dark: { color: "#17120f", roughness: 0.25, clearcoat: 0.8 }, collar: { color: "#c23a2e", texture: "leather", roughness: 0.6 }, tag: { color: "#e0bd55", metalness: 1, roughness: 0.25 } },
    parts: [
      { id: "root", position: [0, 0.5, 0] },
      { id: "spine", parent: "root" },
      { id: "body", parent: "spine", material: "fur", shape: { kind: "blob", blend: 0.14, resolution: 64, balls: [{ at: [0, 0.03, 0.26], r: 0.165, to: [0, 0.05, -0.05], r2: 0.13 }, { at: [0, 0.05, -0.05], r: 0.13, to: [0, 0.04, -0.28], r2: 0.135 }, { at: [0, -0.02, 0.22], r: 0.14 }, { at: [0, 0.1, 0.3], r: 0.1, to: [0, 0.24, 0.4], r2: 0.085 }] } },
      { id: "neck", parent: "spine", position: [0, 0.28, 0.42] },
      { id: "head", parent: "neck", material: "fur", shape: { kind: "blob", blend: 0.06, resolution: 60, balls: [{ at: [0, 0.03, 0.02], r: 0.112 }, { at: [0, -0.015, 0.1], r: 0.065, to: [0, -0.03, 0.21], r2: 0.048 }, { at: [0.05, 0.02, 0.05], r: 0.07 }, { at: [-0.05, 0.02, 0.05], r: 0.07 }] } },
      { id: "muzzle", parent: "neck", material: "light", shape: { kind: "blob", blend: 0.03, resolution: 44, balls: [{ at: [0.022, -0.045, 0.19], r: 0.037 }, { at: [-0.022, -0.045, 0.19], r: 0.037 }, { at: [0, -0.07, 0.15], r: 0.036 }] } },
      { id: "nose", parent: "neck", material: "dark", shape: { kind: "blob", blend: 0.02, resolution: 36, balls: [{ at: [0.012, -0.008, 0.25], r: 0.02 }, { at: [-0.012, -0.008, 0.25], r: 0.02 }] } },
      { id: "eyes", parent: "neck", material: "dark", shape: { kind: "blob", blend: 0.002, resolution: 64, balls: [{ at: [0.055, 0.055, 0.108], r: 0.019 }, { at: [-0.055, 0.055, 0.108], r: 0.019 }] } },
      { id: "ears", parent: "neck", material: "fur", shape: { kind: "blob", blend: 0.03, resolution: 40, balls: [{ at: [0.085, 0.1, 0], r: 0.035, to: [0.13, -0.03, 0.02], r2: 0.045 }] }, modifiers: [{ kind: "mirror" }] },
      { id: "collar", parent: "spine", material: "collar", shape: { kind: "torus", radius: 0.108, tube: 0.017 }, position: [0, 0.2, 0.365], rotation: [-55, 0, 0] },
      { id: "tag", parent: "spine", material: "tag", shape: { kind: "cylinder", radius: 0.024, height: 0.006 }, position: [0, 0.095, 0.435], rotation: [80, 0, 0] },
      { id: "tail", parent: "spine", position: [0, 0.1, -0.38] },
      { id: "tail-fur", parent: "tail", material: "fur", shape: { kind: "tube", path: [[0, 0, 0], [0, 0.08, -0.12], [0, 0.22, -0.17], [0, 0.3, -0.13]], radius: 0.04, radiusEnd: 0.018 } },
      ...legs,
    ],
    animations: [
      { name: "idle", duration: 0.8, loop: true, tracks: [swing("tail", -24, 24, 0.8, 1), { target: "neck", property: "rotation", keys: [{ t: 0, v: [0, 0, 0] }, { t: 0.4, v: [2, 0, 0] }, { t: 0.8, v: [0, 0, 0] }] }] },
      { name: "walk", duration: 0.8, loop: true, tracks: [swing("hip-l", -24, 24, 0.8), swing("hip-r", 24, -24, 0.8), swing("shoulder-l", 24, -24, 0.8), swing("shoulder-r", -24, 24, 0.8), swing("tail", -15, 15, 0.8, 1), bob("root", 0.015, 0.8)] },
      { name: "run", duration: 0.42, loop: true, tracks: [swing("hip-l", -48, 40, 0.42), swing("hip-r", -40, 48, 0.42), swing("shoulder-l", 44, -40, 0.42), swing("shoulder-r", 40, -44, 0.42), bob("root", 0.06, 0.42)] },
    ],
  };
}

/* ---------------- vehicles ---------------- */

function wheel(id: string, p: V3, r: number, w: number): PartSpec[] {
  return [
    { id, position: p },
    { id: `${id}-tyre`, parent: id, shape: { kind: "lathe", smooth: false, profile: [[r * 0.64, -w * 0.5], [r * 0.9, -w * 0.5], [r * 0.985, -w * 0.4], [r, -w * 0.25], [r, w * 0.25], [r * 0.985, w * 0.4], [r * 0.9, w * 0.5], [r * 0.64, w * 0.5]], segments: 48 }, material: "tyre", rotation: [0, 0, 90] },
    { id: `${id}-tread`, parent: id, shape: { kind: "box", size: [w * 0.82, 0.012, 0.02] }, material: "tyre", modifiers: [{ kind: "radial", count: 40, axis: "x", radius: r }] },
    { id: `${id}-rim`, parent: id, shape: { kind: "lathe", smooth: false, profile: [[r * 0.58, -w * 0.46], [r * 0.66, -w * 0.48], [r * 0.6, -w * 0.3], [r * 0.6, w * 0.3], [r * 0.66, w * 0.48], [r * 0.58, w * 0.46]], segments: 48 }, material: "chrome", rotation: [0, 0, 90] },
    { id: `${id}-spokes`, parent: id, shape: { kind: "box", size: [w * 0.5, r * 0.52, r * 0.11], radius: 0.01 }, material: "chrome", modifiers: [{ kind: "radial", count: 10, axis: "x", radius: r * 0.34 }] },
    { id: `${id}-hub`, parent: id, shape: { kind: "cylinder", radius: r * 0.17, height: w * 0.9 }, material: "dark", rotation: [0, 0, 90] },
    { id: `${id}-disc`, parent: id, shape: { kind: "cylinder", radius: r * 0.5, height: 0.02 }, material: "metal", rotation: [0, 0, 90] },
  ];
}
const spin = (ids: string[], d = 1): AssetAnimation => ({ name: "drive", duration: d, loop: true, tracks: ids.map((target) => ({ target, property: "rotation", keys: [{ t: 0, v: [0, 0, 0], ease: "linear" }, { t: d, v: [-360, 0, 0], ease: "linear" }] })) });
const VEHICLE = (o: RecipeOptions, color: string): Record<string, MaterialSpec> => ({
  paint: { color: o.color ?? color, roughness: 0.28, metalness: 0.35, clearcoat: 1 },
  accent: { color: o.accent ?? "#15171b", roughness: 0.35, clearcoat: 0.8 },
  glass: { color: "#10161c", roughness: 0.04, metalness: 0.2, clearcoat: 1 },
  chrome: { color: "#cfd4da", metalness: 1, roughness: 0.16 },
  metal: { color: "#7d838b", metalness: 1, roughness: 0.42 },
  dark: { color: "#16181c", roughness: 0.7 },
  tyre: { color: "#151515", roughness: 0.95, texture: "noise", color2: "#050505", bump: 0.15 },
  lamp: { color: "#ffffff", roughness: 0.05, emissive: "#fff2d6", emissiveIntensity: 1.6 },
  tail: { color: "#5a0707", roughness: 0.15, emissive: "#ff1d12", emissiveIntensity: 1.2 },
  signal: { color: "#ff9a1f", roughness: 0.2, emissive: "#ff8a00", emissiveIntensity: 0.4 },
  leather: { color: "#3a2a22", texture: "leather", roughness: 0.6 },
  plate: { color: "#f2f2ee", roughness: 0.5 },
});

function car(o: RecipeOptions): AssetSpec {
  const w = [["wheel-fl", -0.8, -1.32], ["wheel-fr", 0.8, -1.32], ["wheel-rl", -0.8, 1.32], ["wheel-rr", 0.8, 1.32]] as const;
  const sport = /sport|race/.test(o.style ?? "");
  const roof = sport ? 1.16 : 1.32;
  const parts: PartSpec[] = [
    { id: "body", shape: { kind: "loft", axis: "z", segments: 48, steps: 7, sections: [
      { at: [0, 0.53, -2.18], size: [1.3, 0.3], power: 4 },
      { at: [0, 0.55, -2.02], size: [1.62, 0.46], power: 5 },
      { at: [0, 0.58, -1.4], size: [1.78, 0.56], power: 5 },
      { at: [0, 0.62, -0.6], size: [1.82, 0.62], power: 5 },
      { at: [0, 0.64, 0.4], size: [1.84, 0.66], power: 5 },
      { at: [0, 0.66, 1.4], size: [1.8, 0.66], power: 5 },
      { at: [0, 0.67, 2.0], size: [1.64, 0.56], power: 5 },
      { at: [0, 0.66, 2.16], size: [1.34, 0.4], power: 4 },
    ] }, material: "paint" },
    { id: "cabin", shape: { kind: "loft", segments: 40, steps: 8, sections: [
      { at: [0, 0.86, 0.36], size: [1.62, 2.5], power: 4 },
      { at: [0, 1.06, 0.38], size: [1.46, 2.1], power: 4 },
      { at: [0, roof - 0.06, 0.42], size: [1.26, 1.5], power: 4 },
      { at: [0, roof, 0.44], size: [1.08, 1.2], power: 4 },
    ] }, material: "glass" },
    { id: "roof", shape: { kind: "loft", segments: 40, sections: [{ at: [0, roof - 0.075, 0.42], size: [1.3, 1.56], power: 4 }, { at: [0, roof - 0.01, 0.44], size: [1.16, 1.3], power: 4 }, { at: [0, roof + 0.015, 0.44], size: [0.8, 0.9], power: 4 }] }, material: "paint" },
    { id: "pillars", shape: { kind: "tube", path: [[0.72, 0.9, 0.42], [0.67, 1.06, 0.42], [0.56, roof - 0.04, 0.44]], radius: 0.034 }, material: "paint", modifiers: [{ kind: "mirror" }] },
    { id: "pillars-front", shape: { kind: "tube", path: [[0.68, 0.88, -0.76], [0.62, 1.04, -0.5], [0.5, roof - 0.05, -0.2]], radius: 0.03 }, material: "paint", modifiers: [{ kind: "mirror" }] },
    { id: "pillars-rear", shape: { kind: "tube", path: [[0.68, 0.88, 1.5], [0.62, 1.05, 1.26], [0.5, roof - 0.05, 1.02]], radius: 0.04 }, material: "paint", modifiers: [{ kind: "mirror" }] },
    { id: "sill", shape: { kind: "box", size: [0.1, 0.1, 2.0], radius: 0.04 }, material: "accent", position: [0.88, 0.34, 0] },
    { id: "sill-2", shape: { kind: "box", size: [0.1, 0.1, 2.0], radius: 0.04 }, material: "accent", position: [-0.88, 0.34, 0] },
    { id: "bumper-front", shape: { kind: "box", size: [1.6, 0.16, 0.22], radius: 0.07 }, material: "accent", position: [0, 0.36, -2.08] },
    { id: "bumper-rear", shape: { kind: "box", size: [1.6, 0.18, 0.22], radius: 0.07 }, material: "accent", position: [0, 0.4, 2.08] },
    { id: "grille", shape: { kind: "box", size: [0.9, 0.018, 0.04], radius: 0.006 }, material: "chrome", position: [0, 0.47, -2.19], modifiers: [{ kind: "array", count: 5, offset: [0, 0.036, 0] }] },
    { id: "grille-back", shape: { kind: "box", size: [0.96, 0.22, 0.04], radius: 0.03 }, material: "dark", position: [0, 0.545, -2.175] },
    { id: "headlights", shape: { kind: "loft", axis: "x", sections: [{ at: [0.5, 0.64, -2.1], size: [0.1, 0.13], power: 3 }, { at: [0.64, 0.65, -2.04], size: [0.14, 0.14], power: 3 }, { at: [0.79, 0.66, -1.9], size: [0.12, 0.12], power: 3 }] }, material: "lamp", modifiers: [{ kind: "mirror" }] },
    { id: "taillights", shape: { kind: "loft", axis: "x", sections: [{ at: [0.4, 0.74, 2.13], size: [0.09, 0.08], power: 3 }, { at: [0.62, 0.74, 2.08], size: [0.1, 0.1], power: 3 }, { at: [0.78, 0.74, 1.94], size: [0.09, 0.08], power: 3 }] }, material: "tail", modifiers: [{ kind: "mirror" }] },
    { id: "indicators", shape: { kind: "box", size: [0.02, 0.05, 0.14], radius: 0.01 }, material: "signal", position: [0.9, 0.62, -1.72] },
    { id: "indicators-2", shape: { kind: "box", size: [0.02, 0.05, 0.14], radius: 0.01 }, material: "signal", position: [-0.9, 0.62, -1.72] },
    { id: "mirrors", shape: { kind: "blob", blend: 0.06, resolution: 40, balls: [{ at: [0.88, 0.95, -0.5], r: 0.03, to: [0.98, 0.98, -0.5], r2: 0.03 }, { at: [1.0, 1.0, -0.5], r: 0.065, to: [1.1, 1.0, -0.5], r2: 0.055 }] }, material: "paint", modifiers: [{ kind: "mirror" }] },
    { id: "handles", shape: { kind: "capsule", radius: 0.016, height: 0.14 }, material: "chrome", position: [0.925, 0.8, 0.55], rotation: [90, 0, 0] },
    { id: "handles-2", shape: { kind: "capsule", radius: 0.016, height: 0.14 }, material: "chrome", position: [-0.925, 0.8, 0.55], rotation: [90, 0, 0] },
    { id: "plate", shape: { kind: "box", size: [0.46, 0.11, 0.015], radius: 0.006 }, material: "plate", position: [0, 0.56, 2.19] },
    { id: "exhausts", shape: { kind: "cylinder", radius: 0.045, height: 0.16, open: true }, material: "chrome", position: [-0.55, 0.3, 2.14], rotation: [90, 0, 0], modifiers: [{ kind: "array", count: 2, offset: [1.1, 0, 0] }] },
    { id: "underbody", shape: { kind: "box", size: [1.5, 0.12, 3.9], radius: 0.04 }, material: "dark", position: [0, 0.31, 0] },
    ...w.map(([id, x, z]): PartSpec => ({ id: `${id}-arch`, shape: { kind: "cylinder", radius: 0.425, height: 0.32 }, material: "dark", position: [x * 0.985, 0.36, z], rotation: [0, 0, 90] })),
    ...w.map(([id, x, z]): PartSpec => ({ id: `${id}-lip`, shape: { kind: "torus", radius: 0.43, tube: 0.03, arc: 180 }, material: "paint", position: [x * 1.13, 0.36, z], rotation: [0, 90, 0] })),
    ...w.flatMap(([id, x, z]) => wheel(id, [x * 1.04, 0.36, z], 0.36, 0.24)),
  ];
  if (sport)
    parts.push(
      { id: "wing", shape: { kind: "extrude", outline: [[-0.18, 0], [0.16, 0.03], [0.18, 0.045], [-0.1, 0.05], [-0.19, 0.02]], depth: 1.6, bevel: 0.01, smooth: true }, material: "accent", position: [0, 1.15, 2.0], rotation: [0, -90, 0] },
      { id: "wing-posts", shape: { kind: "box", size: [0.03, 0.24, 0.12], radius: 0.01 }, material: "accent", position: [-0.5, 1.04, 1.98], modifiers: [{ kind: "array", count: 2, offset: [1, 0, 0] }] },
      { id: "stripe", shape: { kind: "loft", axis: "z", steps: 7, segments: 24, sections: [{ at: [0, 0.6, -2.0], size: [0.34, 0.375], power: 6 }, { at: [0, 0.64, -1.4], size: [0.34, 0.45], power: 6 }, { at: [0, 0.7, -0.7], size: [0.34, 0.47], power: 6 }] }, material: "plate" }
    );
  return { name: "car", description: "A car. Drives towards -z; “drive” turns the wheels", materials: VEHICLE(o, "#b3261e"), parts, animations: [spin(w.map((x) => x[0]))] };
}

function truck(o: RecipeOptions): AssetSpec {
  const w = [["wheel-fl", -1, -2.2], ["wheel-fr", 1, -2.2], ["wheel-ml", -1, 1.3], ["wheel-mr", 1, 1.3], ["wheel-rl", -1, 2.4], ["wheel-rr", 1, 2.4]] as const;
  return {
    name: "truck",
    description: "A lorry. Drives towards -z; “drive” turns the wheels",
    materials: { ...VEHICLE(o, "#1f5fa8"), box: { color: o.accent ?? "#e9ebee", roughness: 0.5, texture: "stripes", color2: "#dfe2e6", repeat: [2, 6] }, window: { color: "#15202a", roughness: 0.05, clearcoat: 1 } },
    parts: [
      { id: "chassis", shape: { kind: "box", size: [1.1, 0.24, 6.4], radius: 0.05 }, material: "dark", position: [0, 0.72, 0.3] },
      { id: "cab", shape: { kind: "loft", segments: 40, sections: [{ at: [0, 0.72, -2.35], size: [2.2, 1.7], power: 7 }, { at: [0, 1.4, -2.35], size: [2.24, 1.74], power: 7 }, { at: [0, 2.1, -2.27], size: [2.16, 1.56], power: 7 }, { at: [0, 2.6, -2.15], size: [2.05, 1.26], power: 6 }, { at: [0, 2.66, -2.12], size: [1.8, 1.0], power: 5 }] }, material: "paint" },
      { id: "windscreen", shape: { kind: "box", size: [1.86, 0.72, 0.06], radius: 0.03 }, material: "window", position: [0, 2.02, -3.08], rotation: [-8, 0, 0] },
      { id: "side-window", shape: { kind: "box", size: [2.22, 0.56, 0.74], radius: 0.05 }, material: "window", position: [0, 2.0, -2.45] },
      { id: "visor", shape: { kind: "box", size: [2.0, 0.07, 0.3], radius: 0.03 }, material: "accent", position: [0, 2.5, -2.95], rotation: [14, 0, 0] },
      { id: "grille", shape: { kind: "box", size: [1.4, 0.045, 0.06], radius: 0.01 }, material: "chrome", position: [0, 1.0, -3.22], modifiers: [{ kind: "array", count: 6, offset: [0, 0.09, 0] }] },
      { id: "bumper", shape: { kind: "box", size: [2.2, 0.32, 0.26], radius: 0.07 }, material: "accent", position: [0, 0.66, -3.18] },
      { id: "lamps", shape: { kind: "box", size: [0.36, 0.17, 0.06], radius: 0.03 }, material: "lamp", position: [-0.86, 0.7, -3.31], modifiers: [{ kind: "array", count: 2, offset: [1.72, 0, 0] }] },
      { id: "top-lamps", shape: { kind: "capsule", radius: 0.035, height: 0.08 }, material: "signal", position: [-0.6, 2.69, -2.5], rotation: [0, 0, 90], modifiers: [{ kind: "array", count: 5, offset: [0, -0.3, 0] }] },
      { id: "mirror-arms", shape: { kind: "tube", path: [[1.08, 2.3, -2.95], [1.36, 2.25, -3.05], [1.36, 1.7, -3.05], [1.1, 1.6, -2.95]], radius: 0.022 }, material: "dark", modifiers: [{ kind: "mirror" }] },
      { id: "mirrors", shape: { kind: "box", size: [0.05, 0.42, 0.2], radius: 0.02 }, material: "dark", position: [1.38, 1.98, -3.05] },
      { id: "mirrors-2", shape: { kind: "box", size: [0.05, 0.42, 0.2], radius: 0.02 }, material: "dark", position: [-1.38, 1.98, -3.05] },
      { id: "cargo", shape: { kind: "box", size: [2.4, 2.3, 4.8], radius: 0.05 }, material: "box", position: [0, 2.05, 1.15] },
      { id: "cargo-frame", shape: { kind: "box", size: [2.44, 0.1, 4.84], radius: 0.03 }, material: "metal", position: [0, 0.93, 1.15], modifiers: [{ kind: "array", count: 2, offset: [0, 2.26, 0] }] },
      { id: "doors", shape: { kind: "cylinder", radius: 0.025, height: 2.1 }, material: "chrome", position: [-0.35, 2.05, 3.59], modifiers: [{ kind: "array", count: 2, offset: [0.7, 0, 0] }] },
      { id: "tail", shape: { kind: "box", size: [0.3, 0.12, 0.05], radius: 0.02 }, material: "tail", position: [-0.95, 0.75, 3.55], modifiers: [{ kind: "array", count: 2, offset: [1.9, 0, 0] }] },
      { id: "tank", shape: { kind: "capsule", radius: 0.28, height: 0.9 }, material: "chrome", position: [1.0, 0.62, -0.5], rotation: [90, 0, 0] },
      { id: "stack", shape: { kind: "cylinder", radius: 0.08, height: 1.9 }, material: "chrome", position: [-0.95, 2.1, -1.4] },
      { id: "steps", shape: { kind: "box", size: [0.25, 0.05, 0.5], radius: 0.02 }, material: "metal", position: [1.05, 0.5, -1.5], modifiers: [{ kind: "array", count: 2, offset: [0, 0.3, 0] }] },
      ...w.flatMap(([id, x, z]) => wheel(id, [x, 0.5, z], 0.5, 0.34)),
    ],
    animations: [spin(w.map((x) => x[0]))],
  };
}

function spaceship(o: RecipeOptions): AssetSpec {
  return {
    name: "spaceship",
    description: "A space fighter. Flies towards -z",
    materials: {
      hull: { color: o.color ?? "#d7dce2", roughness: 0.38, metalness: 0.5, texture: "tiles", color2: "#8d96a1", repeat: [6, 3], bump: 0.25 },
      accent: { color: o.accent ?? "#c8371f", roughness: 0.35, clearcoat: 0.8 },
      dark: { color: "#22262c", roughness: 0.5, metalness: 0.6 },
      glass: { color: "#0d1f2e", roughness: 0.03, clearcoat: 1, metalness: 0.3 },
      metal: { color: "#8e959e", metalness: 1, roughness: 0.32 },
      engine: { color: "#000000", emissive: "#59c8ff", emissiveIntensity: 7 },
    },
    parts: [
      { id: "fuselage", shape: { kind: "loft", axis: "z", segments: 48, steps: 8, sections: [{ at: [0, 0.9, -3.4], size: [0.08, 0.06] }, { at: [0, 0.92, -2.4], size: [0.6, 0.34], power: 2.6 }, { at: [0, 0.98, -1], size: [1.05, 0.66], power: 2.8 }, { at: [0, 1, 0.6], size: [1.35, 0.86], power: 3 }, { at: [0, 1, 2], size: [1.15, 0.8], power: 3 }, { at: [0, 1, 2.5], size: [0.9, 0.62], power: 3 }] }, material: "hull" },
      { id: "canopy", shape: { kind: "loft", axis: "z", segments: 32, steps: 8, sections: [{ at: [0, 1.2, -1.5], size: [0.2, 0.06] }, { at: [0, 1.3, -0.9], size: [0.54, 0.4] }, { at: [0, 1.4, -0.2], size: [0.6, 0.5] }, { at: [0, 1.38, 0.5], size: [0.4, 0.3] }] }, material: "glass" },
      { id: "canopy-frame", shape: { kind: "torus", radius: 0.31, tube: 0.02, arc: 180 }, material: "dark", position: [0, 1.36, -0.45] },
      { id: "spine", shape: { kind: "loft", axis: "z", sections: [{ at: [0, 1.42, 0.3], size: [0.3, 0.2], power: 4 }, { at: [0, 1.46, 1.4], size: [0.26, 0.24], power: 4 }, { at: [0, 1.36, 2.4], size: [0.2, 0.16], power: 4 }] }, material: "accent" },
      { id: "wings", shape: { kind: "extrude", outline: [[0.4, -0.6], [2.9, 1.5], [2.95, 2.1], [2.4, 2.1], [0.4, 1.9]], depth: 0.1, bevel: 0.03 }, material: "hull", position: [0, 0.95, 0], rotation: [90, 0, 0], modifiers: [{ kind: "mirror" }] },
      { id: "wing-stripes", shape: { kind: "extrude", outline: [[1.6, 0.6], [2.0, 0.93], [2.0, 2.05], [1.6, 1.98]], depth: 0.13, bevel: 0.03 }, material: "accent", position: [0, 0.95, 0], rotation: [90, 0, 0], modifiers: [{ kind: "mirror" }] },
      { id: "winglets", shape: { kind: "extrude", outline: [[1.4, -0.4], [2.1, -0.6], [2.2, 0.5], [1.6, 0.4]], depth: 0.07, bevel: 0.02 }, material: "accent", position: [2.92, 0.95, 0], rotation: [0, -90, 14] },
      { id: "winglets-2", shape: { kind: "extrude", outline: [[1.4, -0.4], [2.1, -0.6], [2.2, 0.5], [1.6, 0.4]], depth: 0.07, bevel: 0.02 }, material: "accent", position: [-2.92, 0.95, 0], rotation: [0, -90, -14] },
      { id: "fins", shape: { kind: "extrude", outline: [[1.2, 0], [2.4, 0.9], [2.75, 0.9], [2.5, 0]], depth: 0.07, bevel: 0.02 }, material: "hull", position: [0.45, 1.25, 0], rotation: [0, -90, -16] },
      { id: "fins-2", shape: { kind: "extrude", outline: [[1.2, 0], [2.4, 0.9], [2.75, 0.9], [2.5, 0]], depth: 0.07, bevel: 0.02 }, material: "hull", position: [-0.45, 1.25, 0], rotation: [0, -90, 16] },
      ...[0.95, -0.95].flatMap((x, i): PartSpec[] => [
        { id: `nacelle-${i}`, shape: { kind: "lathe", profile: [[0.16, -1.2], [0.3, -0.9], [0.34, 0], [0.31, 0.9], [0.24, 1.25]] }, material: "hull", position: [x, 0.95, 1.5], rotation: [90, 0, 0] },
        { id: `intake-${i}`, shape: { kind: "torus", radius: 0.2, tube: 0.05 }, material: "dark", position: [x, 0.95, 0.32] },
        { id: `nozzle-${i}`, shape: { kind: "lathe", smooth: false, profile: [[0.2, 0], [0.26, 0.16], [0.29, 0.36], [0.26, 0.36], [0.2, 0.1]] }, material: "metal", position: [x, 0.95, 2.6], rotation: [90, 0, 0] },
        { id: `flame-${i}`, shape: { kind: "cylinder", radius: 0.2, height: 0.04 }, material: "engine", position: [x, 0.95, 2.78], rotation: [90, 0, 0] },
      ]),
      { id: "guns", shape: { kind: "cylinder", radius: 0.045, height: 1.5 }, material: "dark", position: [2.2, 0.9, 0.5], rotation: [90, 0, 0] },
      { id: "guns-2", shape: { kind: "cylinder", radius: 0.045, height: 1.5 }, material: "dark", position: [-2.2, 0.9, 0.5], rotation: [90, 0, 0] },
      { id: "gear", shape: { kind: "cylinder", radius: 0.05, height: 0.62 }, material: "metal", position: [0, 0.32, -1.5] },
      { id: "gear-2", shape: { kind: "cylinder", radius: 0.05, height: 0.62 }, material: "metal", position: [-0.8, 0.32, 1.4], modifiers: [{ kind: "array", count: 2, offset: [1.6, 0, 0] }] },
      { id: "pads", shape: { kind: "cylinder", radius: 0.16, height: 0.05 }, material: "dark", position: [0, 0.025, -1.5] },
      { id: "pads-2", shape: { kind: "cylinder", radius: 0.16, height: 0.05 }, material: "dark", position: [-0.8, 0.025, 1.4], modifiers: [{ kind: "array", count: 2, offset: [1.6, 0, 0] }] },
    ],
  };
}

/* ---------------- buildings and nature ---------------- */

function house(o: RecipeOptions): AssetSpec {
  const modern = /modern/.test(o.style ?? "");
  const win = (id: string, p: V3, rot = 0, w = 0.9, h = 1.1): PartSpec[] => [
    { id, position: p, rotation: [0, rot, 0] },
    { id: `${id}-glass`, parent: id, shape: { kind: "box", size: [w, h, 0.04] }, material: "glass", position: [0, 0, 0.01] },
    { id: `${id}-frame`, parent: id, shape: { kind: "extrude", outline: [[-w / 2 - 0.08, -h / 2 - 0.08], [w / 2 + 0.08, -h / 2 - 0.08], [w / 2 + 0.08, h / 2 + 0.08], [-w / 2 - 0.08, h / 2 + 0.08]], holes: [[[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]], depth: 0.1, bevel: 0.01 }, material: "trim", position: [0, 0, 0.02] },
    { id: `${id}-bars`, parent: id, shape: { kind: "box", size: [0.04, h, 0.05] }, material: "trim", position: [0, 0, 0.03] },
    { id: `${id}-bar`, parent: id, shape: { kind: "box", size: [w, 0.04, 0.05] }, material: "trim", position: [0, 0, 0.03] },
    { id: `${id}-sill`, parent: id, shape: { kind: "box", size: [w + 0.3, 0.06, 0.2], radius: 0.015 }, material: "trim", position: [0, -h / 2 - 0.1, 0.08] },
  ];
  const parts: PartSpec[] = [
    { id: "foundation", shape: { kind: "box", size: [6.3, 0.3, 5.3] }, material: "stone", position: [0, 0.15, 0] },
    { id: "walls", shape: { kind: "box", size: [6, 2.9, 5] }, material: "wall", position: [0, 1.75, 0] },
    { id: "door", shape: { kind: "box", size: [0.95, 2.05, 0.08], radius: 0.02 }, material: "door", position: [0, 1.32, 2.52] },
    { id: "door-panels", shape: { kind: "box", size: [0.3, 0.7, 0.04], radius: 0.02 }, material: "door", position: [-0.2, 0.9, 2.56], modifiers: [{ kind: "array", count: 2, offset: [0.4, 0, 0] }, { kind: "array", count: 2, offset: [0, 0.85, 0] }] },
    { id: "door-frame", shape: { kind: "extrude", outline: [[-0.6, 0], [0.6, 0], [0.6, 2.25], [-0.6, 2.25]], holes: [[[-0.48, 0.01], [0.48, 0.01], [0.48, 2.13], [-0.48, 2.13]]], depth: 0.14, bevel: 0.01 }, material: "trim", position: [0, 0.3, 2.54] },
    { id: "knob", shape: { kind: "sphere", radius: 0.045 }, material: "brass", position: [0.36, 1.3, 2.6] },
    { id: "step", shape: { kind: "box", size: [1.7, 0.16, 0.5], radius: 0.02 }, material: "stone", position: [0, 0.08, 2.95] },
    { id: "lamp", shape: { kind: "sphere", radius: 0.09 }, material: "light", position: [0.85, 2.1, 2.62] },
    { id: "corners", shape: { kind: "box", size: [0.2, 2.9, 0.2] }, material: "trim", position: [-2.95, 1.75, -2.45], modifiers: [{ kind: "array", count: 2, offset: [5.9, 0, 0] }, { kind: "array", count: 2, offset: [0, 0, 4.9] }] },
    ...win("w1", [-1.9, 1.85, 2.5]),
    ...win("w2", [1.9, 1.85, 2.5]),
    ...win("w3", [3, 1.85, 1], 90),
    ...win("w4", [3, 1.85, -1.1], 90),
    ...win("w5", [-3, 1.85, 1], -90),
    ...win("w6", [-3, 1.85, -1.1], -90),
    ...win("w7", [0, 1.85, -2.5], 180, 1.6),
  ];
  if (modern)
    parts.push(
      { id: "roof", shape: { kind: "box", size: [6.8, 0.28, 5.8], radius: 0.04 }, material: "dark", position: [0, 3.34, 0] },
      { id: "upper", shape: { kind: "box", size: [3.4, 2.3, 4.2] }, material: "dark", position: [-1, 4.6, -0.2] },
      { id: "upper-roof", shape: { kind: "box", size: [3.9, 0.2, 4.7], radius: 0.04 }, material: "dark", position: [-1, 5.85, -0.2] },
      ...win("w8", [-1, 4.6, 1.9], 0, 2.4, 1.4)
    );
  else
    parts.push(
      { id: "roof", shape: { kind: "extrude", outline: [[-2.95, 0], [2.95, 0], [0, 2.1]], depth: 6.7, bevel: 0.02 }, material: "roof-side", position: [0, 3.18, 0], rotation: [0, 90, 0] },
      ...([1, -1] as const).map((k): PartSpec => ({ id: `roof-${k > 0 ? "front" : "back"}`, shape: { kind: "box", size: [6.9, 0.12, 3.72] }, material: "roof", position: [0, 4.28, 1.5 * k], rotation: [35.4 * k, 0, 0] })),
      { id: "ridge", shape: { kind: "cylinder", radius: 0.1, height: 6.95 }, material: "ridge", position: [0, 5.36, 0], rotation: [0, 0, 90] },
      { id: "chimney", shape: { kind: "box", size: [0.7, 1.9, 0.7] }, material: "brick", position: [1.9, 5, -0.7] },
      { id: "chimney-cap", shape: { kind: "box", size: [0.86, 0.12, 0.86], radius: 0.02 }, material: "stone", position: [1.9, 5.97, -0.7] },
      { id: "chimney-pot", shape: { kind: "cylinder", radiusTop: 0.12, radiusBottom: 0.16, height: 0.4 }, material: "ridge", position: [1.9, 6.2, -0.7] },
      { id: "gutters", shape: { kind: "cylinder", radius: 0.06, height: 6.8 }, material: "trim", position: [0, 3.17, 3.05], rotation: [0, 0, 90] },
      { id: "porch", shape: { kind: "box", size: [2.1, 0.1, 1.1] }, material: "roof", position: [0, 2.88, 2.98], rotation: [16, 0, 0] },
      { id: "posts", shape: { kind: "cylinder", radius: 0.055, height: 2.55 }, material: "trim", position: [-0.9, 1.42, 3.35], modifiers: [{ kind: "array", count: 2, offset: [1.8, 0, 0] }] }
    );
  return {
    name: "house",
    description: "A house, 6 by 5 metres, its door facing +z",
    materials: {
      wall: modern ? { color: o.color ?? "#eceae5", texture: "concrete", color2: "#cfccc4", roughness: 0.9, repeat: 2 } : { color: o.color ?? "#e8ddc7", texture: "planks", color2: "#b5a98f", roughness: 0.85, repeat: [2, 2], bump: 0.3 },
      "roof-side": { color: o.color ?? "#e8ddc7", texture: "planks", color2: "#b5a98f", roughness: 0.9 },
      roof: { color: o.accent ?? "#9c4632", texture: "roof", roughness: 0.85, repeat: [5, 3] },
      ridge: { color: o.accent ?? "#8a3d2b", roughness: 0.85 },
      brick: { color: "#9b5540", texture: "brick", roughness: 0.9, repeat: [1, 2] },
      stone: { color: "#9a978f", texture: "stone", roughness: 0.95, repeat: [4, 1] },
      trim: { color: "#fbfaf6", roughness: 0.6 },
      door: { color: modern ? "#26282c" : "#2d5a4a", roughness: 0.4, clearcoat: 0.5 },
      dark: { color: "#34373c", roughness: 0.7, texture: "concrete", color2: "#202327", repeat: 2 },
      glass: { color: "#1c2b38", roughness: 0.05, metalness: 0.3, clearcoat: 1 },
      brass: { color: "#d2ab4e", metalness: 1, roughness: 0.25 },
      light: { color: "#fff3d0", emissive: "#ffd98a", emissiveIntensity: 3 },
    },
    parts,
  };
}

function tower(o: RecipeOptions): AssetSpec {
  return {
    name: "tower",
    description: "A castle tower, 8 metres tall",
    materials: { stone: { color: o.color ?? "#a09a8c", texture: "brick", color2: "#6d675b", roughness: 0.95, repeat: [4, 5], bump: 0.9 }, dark: { color: "#1c1a18", roughness: 1 }, wood: { color: "#5b3d24", texture: "planks", roughness: 0.85 }, iron: { color: "#34363a", metalness: 0.9, roughness: 0.5 }, roof: { color: o.accent ?? "#3f5878", texture: "roof", roughness: 0.8, repeat: [6, 3] }, flag: { color: "#c23227", roughness: 0.9, texture: "fabric", repeat: 2 } },
    parts: [
      { id: "wall", shape: { kind: "lathe", smooth: false, segments: 40, profile: [[2.15, 0], [2.1, 0.4], [1.8, 0.9], [1.7, 3], [1.62, 5.6], [1.9, 6], [1.95, 6.1], [1.95, 6.5], [0, 6.5]] }, material: "stone" },
      { id: "battlements", shape: { kind: "box", size: [0.3, 0.6, 0.62], radius: 0.02 }, material: "stone", position: [0, 6.78, 0], modifiers: [{ kind: "radial", count: 12, radius: 1.8 }] },
      { id: "brackets", shape: { kind: "box", size: [0.34, 0.34, 0.2], radius: 0.03 }, material: "stone", position: [0, 5.75, 0], modifiers: [{ kind: "radial", count: 16, radius: 1.68 }] },
      { id: "keep", shape: { kind: "cylinder", radius: 1.15, height: 1 }, material: "stone", position: [0, 6.9, 0] },
      { id: "roof", shape: { kind: "lathe", smooth: true, profile: [[1.5, 7.3], [1.1, 7.8], [0.62, 8.7], [0.2, 9.7], [0, 10.1]] }, material: "roof" },
      { id: "door", shape: { kind: "extrude", outline: [[-0.55, 0], [0.55, 0], [0.55, 1.3], [0.42, 1.68], [0, 1.95], [-0.42, 1.68], [-0.55, 1.3]], depth: 0.3, bevel: 0.02 }, material: "wood", position: [0, 0, 1.92], rotation: [-4, 0, 0] },
      { id: "door-bands", shape: { kind: "box", size: [1.12, 0.09, 0.36], radius: 0.01 }, material: "iron", position: [0, 0.4, 1.93], modifiers: [{ kind: "array", count: 2, offset: [0, 0.8, -0.04] }] },
      { id: "arch", shape: { kind: "torus", radius: 0.62, tube: 0.13, arc: 180 }, material: "stone", position: [0, 1.35, 1.9] },
      { id: "slits", shape: { kind: "box", size: [0.4, 0.95, 0.16], radius: 0.02 }, material: "dark", position: [0, 3.2, 0], modifiers: [{ kind: "radial", count: 6, radius: 1.58 }] },
      { id: "slits-2", shape: { kind: "box", size: [0.4, 0.8, 0.16], radius: 0.02 }, material: "dark", position: [0, 4.8, 0], rotation: [0, 30, 0], modifiers: [{ kind: "radial", count: 6, radius: 1.5 }] },
      { id: "pole", shape: { kind: "cylinder", radius: 0.03, height: 1.2 }, material: "iron", position: [0, 10.5, 0] },
      { id: "flag-pivot", position: [0, 10.85, 0] },
      { id: "flag", parent: "flag-pivot", shape: { kind: "extrude", outline: [[0, -0.25], [0.95, -0.25], [0.7, 0], [0.95, 0.25], [0, 0.25]], depth: 0.015 }, material: "flag" },
    ],
    animations: [{ name: "wind", duration: 2.4, loop: true, tracks: [swing("flag-pivot", -20, 22, 2.4, 1)] }],
  };
}

function tree(o: RecipeOptions): AssetSpec {
  const r = rng(o.seed ?? 3);
  const pine = /pine|fir|christmas/.test(o.style ?? "");
  const parts: PartSpec[] = [];
  const leaf: MaterialSpec = { color: o.color ?? (pine ? "#2c5a38" : "#5c8f3a"), roughness: 0.95, texture: "grass", color2: pine ? "#163521" : "#2f5a20", repeat: 2, bump: 0.8 };
  if (pine) {
    parts.push({ id: "trunk", shape: { kind: "cylinder", radiusTop: 0.05, radiusBottom: 0.2, height: 4.6, segments: 14 }, material: "bark", position: [0, 2.3, 0] });
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const rad = 1.5 * (1 - t) + 0.2;
      parts.push({ id: `tier-${i}`, shape: { kind: "lathe", segments: 22, profile: [[rad, 0], [rad * 0.82, 0.14], [rad * 0.42, 0.55], [0.05, 0.95]] }, material: "leaf", position: [0, 0.8 + t * 3.5, 0], rotation: [(r() - 0.5) * 6, r() * 360, (r() - 0.5) * 6], modifiers: [{ kind: "noise", amount: 0.2, scale: 5, seed: i + 1 }] });
    }
  } else {
    parts.push({ id: "trunk", shape: { kind: "tube", path: [[0, -0.1, 0], [r2((r() - 0.5) * 0.2), 0.8, 0], [r2((r() - 0.5) * 0.4), 1.7, r2((r() - 0.5) * 0.3)], [r2((r() - 0.5) * 0.5), 2.6, r2((r() - 0.5) * 0.4)]], radius: 0.24, radiusEnd: 0.1 }, material: "bark", modifiers: [{ kind: "noise", amount: 0.05, scale: 4 }] });
    parts.push({ id: "roots", shape: { kind: "tube", path: [[0.1, 0.35, 0], [0.3, 0.1, 0], [0.62, -0.05, 0]], radius: 0.1, radiusEnd: 0.03 }, material: "bark", modifiers: [{ kind: "radial", count: 5 }] });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + r() * 0.8, y = 1.5 + r() * 0.9, l = 0.8 + r() * 0.5;
      const end: V3 = [r2(Math.cos(a) * l), r2(y + 0.7 + r() * 0.4), r2(Math.sin(a) * l)];
      parts.push({ id: `branch-${i}`, shape: { kind: "tube", path: [[0, y, 0], [r2(end[0] * 0.45), r2(y + 0.3), r2(end[2] * 0.45)], end], radius: 0.075, radiusEnd: 0.03 }, material: "bark" });
      parts.push({ id: `leaves-${i}`, shape: { kind: "sphere", radius: r2(0.62 + r() * 0.3), segments: 48 }, material: "leaf", position: end, modifiers: [{ kind: "noise", amount: 0.32, scale: 3.4, seed: i + 2 }] });
    }
    parts.push({ id: "crown", shape: { kind: "sphere", radius: 1.05, segments: 64 }, material: "leaf", position: [0, 3.1, 0], modifiers: [{ kind: "noise", amount: 0.3, scale: 3.6, seed: 9 }] });
  }
  return { name: pine ? "pine" : "tree", description: pine ? "A fir tree" : "A leafy tree", materials: { bark: { color: "#6a4a30", texture: "bark", roughness: 0.95, repeat: [1, 2] }, leaf }, parts };
}

function rock(o: RecipeOptions): AssetSpec {
  const r = rng(o.seed ?? 1);
  return {
    name: "rock",
    description: "A cluster of rocks",
    materials: { rock: { color: o.color ?? "#8a8780", texture: "concrete", color2: "#57544d", roughness: 0.95, repeat: 2, bump: 0.8 }, moss: { color: o.accent ?? "#5d7a3a", texture: "grass", roughness: 1, repeat: 2 } },
    parts: Array.from({ length: 4 }, (_, i): PartSpec => {
      const s = i ? 0.25 + r() * 0.35 : 0.8;
      const a = r() * Math.PI * 2;
      return { id: `rock-${i}`, shape: { kind: "rock", radius: s, detail: 5 }, material: "rock", position: i ? [r2(Math.cos(a) * 0.9), r2(s * 0.5), r2(Math.sin(a) * 0.9)] : [0, 0.5, 0], rotation: [r2(r() * 360), r2(r() * 360), 0], scale: [1, r2(0.7 + r() * 0.3), r2(0.8 + r() * 0.4)], modifiers: [{ kind: "noise", amount: 0.22, scale: 2.2, seed: Math.floor(r() * 90) + 1 }] };
    }).concat([{ id: "moss", shape: { kind: "blob", blend: 0.15, resolution: 44, balls: [{ at: [0, 0.98, 0], r: 0.22 }, { at: [0.25, 0.93, 0.1], r: 0.15 }, { at: [-0.2, 0.95, -0.1], r: 0.16 }] }, material: "moss", scale: [1.2, 0.45, 1.2], position: [0, 0.48, 0] }]),
  };
}

/* ---------------- things ---------------- */

function chair(o: RecipeOptions): AssetSpec {
  return {
    name: "chair",
    description: "A wooden chair with a cushion",
    materials: { wood: { color: o.color ?? "#9a6a3c", texture: "wood", roughness: 0.45, clearcoat: 0.3, repeat: [1, 2] }, cushion: { color: o.accent ?? "#b7473a", texture: "fabric", roughness: 0.95, repeat: 2 } },
    parts: [
      { id: "seat", shape: { kind: "box", size: [0.46, 0.04, 0.46], radius: 0.015 }, material: "wood", position: [0, 0.45, 0] },
      { id: "cushion", shape: { kind: "loft", sections: [{ at: [0, 0.465, 0.01], size: [0.4, 0.4], power: 5 }, { at: [0, 0.49, 0.01], size: [0.43, 0.43], power: 5 }, { at: [0, 0.52, 0.01], size: [0.36, 0.36], power: 4 }] }, material: "cushion" },
      { id: "front-legs", shape: { kind: "lathe", profile: [[0.014, 0], [0.018, 0.06], [0.024, 0.2], [0.019, 0.26], [0.026, 0.36], [0.026, 0.44]] }, material: "wood", position: [-0.19, 0, 0.19], modifiers: [{ kind: "array", count: 2, offset: [0.38, 0, 0] }] },
      { id: "back-legs", shape: { kind: "tube", path: [[0.19, 0.01, -0.22], [0.19, 0.45, -0.19], [0.19, 0.75, -0.22], [0.18, 1.0, -0.28]], radius: 0.021 }, material: "wood", modifiers: [{ kind: "mirror" }] },
      { id: "rails", shape: { kind: "cylinder", radius: 0.011, height: 0.38 }, material: "wood", position: [0, 0.2, 0.19], rotation: [0, 0, 90] },
      { id: "side-rails", shape: { kind: "cylinder", radius: 0.011, height: 0.4 }, material: "wood", position: [0.19, 0.16, -0.01], rotation: [90, 0, 0] },
      { id: "side-rails-2", shape: { kind: "cylinder", radius: 0.011, height: 0.4 }, material: "wood", position: [-0.19, 0.16, -0.01], rotation: [90, 0, 0] },
      { id: "top", shape: { kind: "tube", path: [[-0.2, 0.97, -0.275], [0, 1.01, -0.305], [0.2, 0.97, -0.275]], radius: 0.034 }, material: "wood" },
      { id: "spindles", shape: { kind: "tube", path: [[-0.12, 0.47, -0.19], [-0.12, 0.72, -0.235], [-0.12, 0.98, -0.295]], radius: 0.0105 }, material: "wood", modifiers: [{ kind: "array", count: 5, offset: [0.06, 0, 0] }] },
    ],
  };
}

function table(o: RecipeOptions): AssetSpec {
  return {
    name: "table",
    description: "A dining table, 1.8 by 0.95 metres",
    materials: { wood: { color: o.color ?? "#8a5a34", texture: "wood", roughness: 0.4, clearcoat: 0.4, repeat: [2, 1] }, legs: { color: o.accent ?? "#6f4526", texture: "wood", roughness: 0.45, repeat: [1, 2] } },
    parts: [
      { id: "top", shape: { kind: "box", size: [1.8, 0.045, 0.95], radius: 0.02 }, material: "wood", position: [0, 0.74, 0] },
      { id: "apron", shape: { kind: "box", size: [1.58, 0.09, 0.025] }, material: "legs", position: [0, 0.675, -0.375], modifiers: [{ kind: "array", count: 2, offset: [0, 0, 0.75] }] },
      { id: "apron-2", shape: { kind: "box", size: [0.025, 0.09, 0.75] }, material: "legs", position: [-0.79, 0.675, 0], modifiers: [{ kind: "array", count: 2, offset: [1.58, 0, 0] }] },
      { id: "legs", shape: { kind: "lathe", profile: [[0.028, 0], [0.032, 0.03], [0.024, 0.07], [0.036, 0.16], [0.045, 0.34], [0.03, 0.46], [0.044, 0.5], [0.03, 0.53], [0.046, 0.58], [0.046, 0.72]] }, material: "legs", position: [-0.78, 0, -0.375], modifiers: [{ kind: "array", count: 2, offset: [1.56, 0, 0] }, { kind: "array", count: 2, offset: [0, 0, 0.75] }] },
    ],
  };
}

function lamp(o: RecipeOptions): AssetSpec {
  return {
    name: "lamp",
    description: "An old street lamp, 3.4 metres tall, its bulb glowing",
    materials: { iron: { color: o.color ?? "#20262a", roughness: 0.45, metalness: 0.75 }, glass: { color: "#fff6e0", transmission: 0.9, roughness: 0.15, ior: 1.3 }, bulb: { color: "#000000", emissive: o.accent ?? "#ffcf87", emissiveIntensity: 14 } },
    parts: [
      { id: "post", shape: { kind: "lathe", profile: [[0.24, 0], [0.24, 0.08], [0.17, 0.12], [0.15, 0.4], [0.18, 0.46], [0.09, 0.56], [0.07, 0.9], [0.1, 0.96], [0.06, 1.02], [0.045, 2.5], [0.075, 2.56], [0.05, 2.62], [0.11, 2.76], [0.13, 2.8], [0, 2.81]] }, material: "iron" },
      { id: "flutes", shape: { kind: "cylinder", radius: 0.014, height: 1.4 }, material: "iron", position: [0, 1.75, 0], modifiers: [{ kind: "radial", count: 10, radius: 0.052 }] },
      { id: "arm", shape: { kind: "tube", path: [[-0.3, 2.42, 0], [-0.15, 2.48, 0], [0.15, 2.48, 0], [0.3, 2.42, 0]], radius: 0.016 }, material: "iron" },
      { id: "lantern", shape: { kind: "cylinder", radiusTop: 0.2, radiusBottom: 0.12, height: 0.42, segments: 6, open: true }, material: "glass", position: [0, 3.03, 0] },
      { id: "ribs", shape: { kind: "tube", path: [[0.125, 2.82, 0], [0.205, 3.25, 0]], radius: 0.013 }, material: "iron", modifiers: [{ kind: "radial", count: 6 }], rotation: [0, 30, 0] },
      { id: "cap", shape: { kind: "lathe", smooth: false, segments: 6, profile: [[0.25, 3.24], [0.22, 3.28], [0.09, 3.44], [0.04, 3.47], [0.04, 3.53], [0, 3.56]] }, material: "iron" },
      { id: "finial", shape: { kind: "sphere", radius: 0.035 }, material: "iron", position: [0, 3.58, 0] },
      { id: "bulb", shape: { kind: "sphere", radius: 0.07 }, material: "bulb", position: [0, 3, 0] },
    ],
  };
}

function barrel(o: RecipeOptions): AssetSpec {
  return {
    name: "barrel",
    description: "A wooden barrel",
    materials: { wood: { color: o.color ?? "#8a5c34", texture: "planks", roughness: 0.75, repeat: [2, 1] }, iron: { color: o.accent ?? "#4a4d52", metalness: 0.9, roughness: 0.5, texture: "rust", color2: "#6b3a1e" } },
    parts: [
      { id: "staves", shape: { kind: "lathe", profile: [[0.3, 0], [0.35, 0.16], [0.385, 0.45], [0.35, 0.74], [0.3, 0.9]] }, material: "wood" },
      { id: "lid", shape: { kind: "cylinder", radius: 0.3, height: 0.03 }, material: "wood", position: [0, 0.865, 0] },
      { id: "bottom", shape: { kind: "cylinder", radius: 0.3, height: 0.03 }, material: "wood", position: [0, 0.03, 0] },
      ...[[0.06, 0.325], [0.24, 0.372], [0.66, 0.372], [0.84, 0.325]].map(([y, r], i): PartSpec => ({ id: `hoop-${i}`, shape: { kind: "lathe", smooth: false, profile: [[r - 0.012, -0.03], [r + 0.004, -0.03], [r + 0.004, 0.03], [r - 0.012, 0.03]] }, material: "iron", position: [0, y, 0] })),
      { id: "bung", shape: { kind: "cylinder", radius: 0.035, height: 0.04 }, material: "wood", position: [0, 0.45, 0.39], rotation: [90, 0, 0] },
    ],
  };
}

function crate(o: RecipeOptions): AssetSpec {
  const bars: PartSpec[] = [];
  for (const [i, s] of [[0, 1], [1, -1]] as const)
    bars.push(
      { id: `z-${i}`, shape: { kind: "extrude", outline: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], holes: [[[-0.38, -0.38], [0.38, -0.38], [0.38, 0.38], [-0.38, 0.38]]], depth: 0.04, bevel: 0.008 }, material: "frame", position: [0, 0.5, 0.49 * s] },
      { id: `x-${i}`, shape: { kind: "extrude", outline: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], holes: [[[-0.38, -0.38], [0.38, -0.38], [0.38, 0.38], [-0.38, 0.38]]], depth: 0.04, bevel: 0.008 }, material: "frame", position: [0.49 * s, 0.5, 0], rotation: [0, 90, 0] },
      { id: `d-${i}`, shape: { kind: "box", size: [0.1, 1.12, 0.03], radius: 0.008 }, material: "frame", position: [0, 0.5, 0.485 * s], rotation: [0, 0, 45 * s] },
      { id: `e-${i}`, shape: { kind: "box", size: [0.03, 1.12, 0.1], radius: 0.008 }, material: "frame", position: [0.485 * s, 0.5, 0], rotation: [45 * s, 0, 0] }
    );
  return {
    name: "crate",
    description: "A wooden crate, one metre wide",
    materials: { planks: { color: o.color ?? "#b98a52", texture: "planks", color2: "#6e4a25", roughness: 0.85 }, frame: { color: o.accent ?? "#8f6234", texture: "wood", roughness: 0.8 }, nail: { color: "#4b4d50", metalness: 1, roughness: 0.4 } },
    parts: [
      { id: "box", shape: { kind: "box", size: [0.96, 0.96, 0.96] }, material: "planks", position: [0, 0.5, 0] },
      ...bars,
      { id: "nails", shape: { kind: "sphere", radius: 0.014, segments: 10 }, material: "nail", position: [-0.44, 0.06, 0.515], modifiers: [{ kind: "array", count: 2, offset: [0.88, 0, 0] }, { kind: "array", count: 2, offset: [0, 0.88, 0] }, { kind: "array", count: 2, offset: [0, 0, -1.03] }] },
    ],
  };
}

function sword(o: RecipeOptions): AssetSpec {
  return {
    name: "sword",
    description: "A knight's sword, point up",
    materials: { steel: { color: "#d5dade", metalness: 1, roughness: 0.18 }, gold: { color: o.accent ?? "#d8ae4a", metalness: 1, roughness: 0.25 }, grip: { color: o.color ?? "#4a2418", texture: "leather", roughness: 0.65, repeat: [2, 4] }, gem: { color: "#b0122b", roughness: 0.02, transmission: 0.6, ior: 2.2, emissive: "#5a0010", emissiveIntensity: 0.6 } },
    parts: [
      { id: "blade", shape: { kind: "loft", segments: 8, steps: 3, sections: [{ at: [0, 0.2, 0], size: [0.062, 0.014], power: 1.15 }, { at: [0, 0.7, 0], size: [0.054, 0.013], power: 1.15 }, { at: [0, 1.02, 0], size: [0.044, 0.011], power: 1.15 }, { at: [0, 1.15, 0], size: [0.002, 0.002], power: 1.15 }] }, material: "steel" },
      { id: "fuller", shape: { kind: "box", size: [0.012, 0.62, 0.0155], radius: 0.004 }, material: "steel", position: [0, 0.52, 0] },
      { id: "guard", shape: { kind: "tube", path: [[-0.13, 0.215, 0], [-0.07, 0.185, 0], [0, 0.18, 0], [0.07, 0.185, 0], [0.13, 0.215, 0]], radius: 0.016 }, material: "gold" },
      { id: "guard-tips", shape: { kind: "sphere", radius: 0.023 }, material: "gold", position: [-0.135, 0.217, 0], modifiers: [{ kind: "array", count: 2, offset: [0.27, 0, 0] }] },
      { id: "grip", shape: { kind: "lathe", profile: [[0.015, 0.045], [0.019, 0.09], [0.0165, 0.15], [0.015, 0.175]] }, material: "grip" },
      { id: "wire", shape: { kind: "torus", radius: 0.0175, tube: 0.0022 }, material: "gold", position: [0, 0.06, 0], rotation: [84, 0, 0], modifiers: [{ kind: "array", count: 8, offset: [0, 0, -0.014] }] },
      { id: "pommel", shape: { kind: "sphere", radius: 0.032 }, material: "gold", position: [0, 0.03, 0] },
      { id: "gem", shape: { kind: "sphere", radius: 0.016 }, material: "gem", position: [0, 0.03, 0.024] },
      { id: "gem-guard", shape: { kind: "sphere", radius: 0.014 }, material: "gem", position: [0, 0.183, 0.014] },
    ],
  };
}

/* ---------------- the list ---------------- */

export interface Recipe {
  id: string;
  name: string;
  styles?: string[];
  make: (o: RecipeOptions) => AssetSpec;
}
const piece = (p: PieceName): Recipe => ({ id: `chess-${p}`, name: `Chess ${p}`, make: (o) => ({ ...chessPiece(p), materials: { ...chessPiece(p).materials, body: { ...PIECE, ...(o.color ? { color: o.color } : {}) } } }) });

export const RECIPES: Recipe[] = [
  { id: "character", name: "Character", styles: ["short hair", "long hair"], make: character },
  { id: "robot", name: "Robot", make: robot },
  { id: "dog", name: "Dog", make: dog },
  { id: "car", name: "Car", styles: ["family", "sport"], make: car },
  { id: "truck", name: "Truck", make: truck },
  { id: "spaceship", name: "Spaceship", make: spaceship },
  { id: "house", name: "House", styles: ["cottage", "modern"], make: house },
  { id: "tower", name: "Castle tower", make: tower },
  { id: "tree", name: "Tree", styles: ["leafy", "pine"], make: tree },
  { id: "rock", name: "Rocks", make: rock },
  { id: "chair", name: "Chair", make: chair },
  { id: "table", name: "Table", make: table },
  { id: "lamp", name: "Street lamp", make: lamp },
  { id: "barrel", name: "Barrel", make: barrel },
  { id: "crate", name: "Crate", make: crate },
  { id: "sword", name: "Sword", make: sword },
  piece("king"),
  piece("queen"),
  piece("rook"),
  piece("bishop"),
  piece("knight"),
  piece("pawn"),
  { id: "chess-board", name: "Chessboard", make: chessBoard },
];
export const recipe = (id: string) => RECIPES.find((r) => r.id === id) ?? null;
