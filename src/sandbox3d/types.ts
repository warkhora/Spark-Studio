/* The 3D sandbox's documents. A scene is a file in the workspace (scene.json, with an optional
   scene.js), and so is every asset (assets/<name>.asset.json): the agent, the user and the
   engine all read and write the same thing. */

export type V3 = [number, number, number];
export type V2 = [number, number];

export const TEXTURES = ["wood", "planks", "marble", "brick", "stone", "tiles", "checker", "stripes", "fabric", "leather", "grass", "sand", "rust", "brushed", "concrete", "roof", "scales", "dots", "camo", "windows", "noise", "bark", "water", "carbon"] as const;
export type TextureKind = (typeof TEXTURES)[number];

export interface MaterialSpec {
  color?: string;
  metalness?: number;
  roughness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** 0..1: glass */
  transmission?: number;
  ior?: number;
  opacity?: number;
  clearcoat?: number;
  /** faceted instead of smooth */
  flat?: boolean;
  texture?: TextureKind;
  /** the texture's second color */
  color2?: string;
  /** how often the texture repeats */
  repeat?: number | V2;
  /** how deep the texture's relief is, 0..1 */
  bump?: number;
}

export interface LoftSection {
  at: V3;
  /** width and depth of the cross-section */
  size: V2;
  /** 2 = ellipse, 4 and up = rounded rectangle */
  power?: number;
}
export interface BlobBall {
  at: V3;
  r: number;
  /** makes it a capsule from `at` to `to` */
  to?: V3;
  r2?: number;
}

export type ShapeSpec =
  | { kind: "box"; size?: V3; radius?: number; segments?: number }
  | { kind: "sphere"; radius?: number; segments?: number; cut?: number }
  | { kind: "cylinder"; radius?: number; radiusTop?: number; radiusBottom?: number; height?: number; segments?: number; open?: boolean }
  | { kind: "cone"; radius?: number; height?: number; segments?: number }
  | { kind: "capsule"; radius?: number; height?: number; segments?: number }
  | { kind: "torus"; radius?: number; tube?: number; arc?: number; segments?: number }
  | { kind: "plane"; size?: V2; segments?: number; hills?: number; seed?: number }
  | { kind: "rock"; radius?: number; detail?: number }
  /** a profile turned around the y axis: [radius, height] from bottom to top */
  | { kind: "lathe"; profile: V2[]; segments?: number; smooth?: boolean; arc?: number }
  /** an outline pushed out along z */
  | { kind: "extrude"; outline: V2[]; holes?: V2[][]; depth?: number; bevel?: number; smooth?: boolean }
  /** a pipe along a path */
  | { kind: "tube"; path: V3[]; radius?: number; radiusEnd?: number; segments?: number; closed?: boolean }
  /** a skin over cross-sections: limbs, hulls, car bodies */
  | { kind: "loft"; axis?: "x" | "y" | "z"; sections: LoftSection[]; segments?: number; steps?: number; caps?: boolean }
  /** balls and capsules melted together: heads, animals, anything soft */
  | { kind: "blob"; balls: BlobBall[]; blend?: number; resolution?: number };

export type Modifier =
  | { kind: "mirror"; axis?: "x" | "y" | "z" }
  | { kind: "array"; count: number; offset: V3 }
  | { kind: "radial"; count: number; axis?: "x" | "y" | "z"; radius?: number }
  | { kind: "twist"; angle: number }
  | { kind: "taper"; top: number }
  | { kind: "bend"; angle: number }
  | { kind: "noise"; amount: number; scale?: number; seed?: number };

export interface PartSpec {
  id: string;
  /** moves with this part */
  parent?: string;
  /** leave out for a joint: something for other parts to hang from */
  shape?: ShapeSpec;
  /** a name from `materials`, or the material itself */
  material?: string | MaterialSpec;
  position?: V3;
  /** degrees */
  rotation?: V3;
  scale?: number | V3;
  modifiers?: Modifier[];
}

export type Ease = "linear" | "smooth" | "in" | "out" | "bounce" | "step";
export interface Key {
  t: number;
  v: number | number[] | string;
  ease?: Ease;
}
export interface Track {
  /** a part (in an asset), an object, or "camera" */
  target: string;
  property: "position" | "rotation" | "scale" | "color" | "emissiveIntensity" | "opacity" | "visible" | "intensity" | "target" | "fov";
  keys: Key[];
}
export interface AssetAnimation {
  name: string;
  duration: number;
  loop?: boolean;
  tracks: Track[];
}

export interface AssetSpec {
  name: string;
  description?: string;
  materials?: Record<string, MaterialSpec>;
  parts: PartSpec[];
  animations?: AssetAnimation[];
}

export interface PhysicsSpec {
  type?: "dynamic" | "static" | "kinematic";
  mass?: number;
  friction?: number;
  restitution?: number;
  shape?: "auto" | "box" | "sphere" | "cylinder" | "parts";
  linearDamping?: number;
  angularDamping?: number;
  /** stays upright */
  fixedRotation?: boolean;
  velocity?: V3;
  angularVelocity?: V3;
}

export interface SceneObject {
  id: string;
  name?: string;
  parent?: string;
  /** a shape of its own … */
  shape?: ShapeSpec;
  material?: MaterialSpec;
  modifiers?: Modifier[];
  /** … or an asset: assets/<asset>.asset.json */
  asset?: string;
  /** recolor parts of the asset: its material name → changes */
  materials?: Record<string, MaterialSpec>;
  /** … or a light */
  light?: { kind: "point" | "spot"; color?: string; intensity?: number; distance?: number; angle?: number };
  position?: V3;
  rotation?: V3;
  scale?: number | V3;
  physics?: PhysicsSpec | "dynamic" | "static" | "kinematic";
  /** which of the asset's animations plays */
  animation?: string;
  /** driven with the keyboard (WASD or arrows, Space) */
  control?: "walk" | "drive" | "fly";
  speed?: number;
  visible?: boolean;
  shadow?: boolean;
}

export interface WorldSpec {
  environment?: "sky" | "sunset" | "night" | "studio" | "overcast" | "space";
  /** a plain color instead of the sky */
  background?: string;
  gravity?: V3;
  sun?: { intensity?: number; color?: string; direction?: V3 };
  /** how strongly the surroundings light the scene */
  ambient?: number;
  exposure?: number;
  fog?: { color?: string; near?: number; far?: number };
  ground?: { size?: number; color?: string; texture?: TextureKind; color2?: string; repeat?: number; roughness?: number } | false;
}

export interface Timeline {
  duration: number;
  loop?: boolean;
  tracks: Track[];
}

export interface SceneDoc {
  title?: string;
  world?: WorldSpec;
  camera?: { position?: V3; target?: V3; fov?: number; /** stays behind this object */ follow?: string };
  objects: SceneObject[];
  timeline?: Timeline;
  /** built-in rules */
  game?: "chess";
}

/* ---------------- how it's drawn ---------------- */

export type RenderMode = "realtime" | "ray" | "path";
export interface Quality {
  mode: RenderMode;
  /** rays per pixel in every frame */
  rays: number;
  /** rays per pixel after which a still picture is finished */
  samples: number;
  bounces: number;
}
export const QUALITY: Record<RenderMode, Quality> = {
  realtime: { mode: "realtime", rays: 1, samples: 1, bounces: 1 },
  ray: { mode: "ray", rays: 1, samples: 1000, bounces: 2 },
  path: { mode: "path", rays: 1, samples: 1500, bounces: 5 },
};

/* ---------------- app ↔ frame ---------------- */

export interface LoadArgs {
  scene: SceneDoc;
  assets: Record<string, AssetSpec>;
  script: string;
}

export interface FrameStatus {
  playing: boolean;
  time: number;
  fps: number;
  /** path tracing: rays per pixel so far, of how many */
  samples: number;
  target: number;
  tracing: boolean;
  /** v7.8: rays per pixel in each frame right now */
  spp?: number;
  /** v7.8: what draws the picture: "Direct3D 11", "Vulkan", "OpenGL", "Metal"…, and the graphics card */
  gfx?: { api: string; backend: string; gpu: string };
  timeline: { time: number; playing: boolean; duration: number };
  recording: boolean;
  triangles: number;
  objects: number;
  selected: string | null;
  /** what scene.js shows on screen */
  hud: string;
  turn: string | null;
  over: string | null;
}

export interface AssetStats {
  vertices: number;
  triangles: number;
  size: V3;
  parts: { id: string; parent: string | null; kind: string; vertices: number; triangles: number; material: string; uv: boolean }[];
  materials: { name: string; color: string; metalness: number; roughness: number; texture: string | null; thumb: string | null }[];
  animations: { name: string; duration: number; tracks: number }[];
}

export type StudioView = "solid" | "wire" | "uv" | "normals";

export type ControlOp =
  | { do: "play" | "pause" | "reset" }
  | { do: "step"; seconds: number }
  | { do: "keys"; keys: string[]; seconds?: number }
  | { do: "impulse" | "velocity"; id: string; vector: V3 }
  | { do: "move"; id: string; position?: V3; rotation?: V3 }
  | { do: "camera"; position?: V3; target?: V3; follow?: string | null }
  | { do: "click"; id?: string; x?: number; y?: number }
  | { do: "ray"; from: V3; direction: V3 }
  | { do: "animate"; id: string; animation: string }
  | { do: "action"; name: string; args?: unknown };

export const SCENE_FILE = "scene.json";
export const SCRIPT_FILE = "scene.js";
export const assetFile = (name: string) => `assets/${name}.asset.json`;
export const assetName = (path: string) => /^assets\/([\w-]+)\.asset\.json$/.exec(path)?.[1] ?? null;
export const assetSlug = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "asset";
