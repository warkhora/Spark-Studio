/* Assets → objects, keyframes → poses, presets → surroundings. */

import * as THREE from "three";
import type { AssetAnimation, AssetSpec, AssetStats, Ease, Key, MaterialSpec, Track, V3, WorldSpec } from "../types";
import { buildMaterial, type SparkMaterial } from "./materials";
import { buildShape, modify, noise3, v3 } from "./shapes";

const RAD = Math.PI / 180;

export function place(o: THREE.Object3D, s: { position?: V3; rotation?: V3; scale?: number | V3 }) {
  o.position.set(...v3(s.position, [0, 0, 0]));
  const r = v3(s.rotation, [0, 0, 0]);
  o.rotation.set(r[0] * RAD, r[1] * RAD, r[2] * RAD);
  const k = s.scale;
  if (typeof k === "number" && k) o.scale.setScalar(k);
  else o.scale.set(...v3(k, [1, 1, 1]));
}

const shapes = new Map<string, THREE.BufferGeometry>();
/** the same shape is only ever built once */
export function geometryFor(shape: Parameters<typeof buildShape>[0], mods: Parameters<typeof modify>[1]): THREE.BufferGeometry {
  const key = JSON.stringify([shape, mods ?? 0]);
  let g = shapes.get(key);
  if (!g) {
    g = modify(buildShape(shape), mods);
    if (shapes.size > 600) shapes.clear();
    shapes.set(key, g);
  }
  return g;
}

export interface BuiltAsset {
  group: THREE.Group;
  parts: Map<string, THREE.Object3D>;
  animations: AssetAnimation[];
}

export function buildAsset(spec: AssetSpec, recolor?: Record<string, MaterialSpec>): BuiltAsset {
  const group = new THREE.Group();
  const parts = new Map<string, THREE.Object3D>();
  const list = Array.isArray(spec?.parts) ? spec.parts.slice(0, 400) : [];
  for (const p of list) {
    if (!p || typeof p.id !== "string") continue;
    const named = typeof p.material === "string" ? p.material : null;
    const base = named ? spec.materials?.[named] : (p.material as MaterialSpec | undefined);
    const material = named && recolor?.[named] ? { ...base, ...recolor[named] } : base;
    let o: THREE.Object3D;
    if (p.shape) {
      const mesh = new THREE.Mesh(geometryFor(p.shape, p.modifiers), buildMaterial(material));
      mesh.castShadow = !(material?.transmission && material.transmission > 0.3);
      mesh.receiveShadow = true;
      mesh.userData.material = named ?? "(own)";
      mesh.userData.kind = p.shape.kind;
      o = mesh;
    } else o = new THREE.Group();
    o.name = p.id;
    place(o, p);
    o.userData.rest = { position: o.position.clone(), rotation: o.rotation.clone(), scale: o.scale.clone() };
    parts.set(p.id, o);
  }
  for (const p of list) {
    const o = parts.get(p?.id);
    if (!o) continue;
    const up = p.parent && p.parent !== p.id ? parts.get(p.parent) : undefined;
    // a loop would hang the renderer
    let safe = !!up;
    for (let x: THREE.Object3D | null | undefined = up; x; x = x.parent) if (x === o) safe = false;
    (safe ? up! : group).add(o);
  }
  return { group, parts, animations: Array.isArray(spec?.animations) ? spec.animations.filter((a) => a?.name && Array.isArray(a.tracks)) : [] };
}

export function statsOf(built: BuiltAsset): AssetStats {
  const box = new THREE.Box3().setFromObject(built.group);
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  let vertices = 0, triangles = 0;
  const parts: AssetStats["parts"] = [];
  const used = new Map<string, SparkMaterial>();
  built.parts.forEach((o, id) => {
    const mesh = o instanceof THREE.Mesh ? o : null;
    const v = mesh?.geometry.attributes.position.count ?? 0;
    const t = mesh ? (mesh.geometry.index?.count ?? v) / 3 : 0;
    vertices += v;
    triangles += t;
    parts.push({ id, parent: o.parent && o.parent !== built.group ? o.parent.name : null, kind: mesh ? mesh.userData.kind : "joint", vertices: v, triangles: t, material: mesh?.userData.material ?? "", uv: !!mesh?.geometry.attributes.uv });
    if (mesh) used.set(mesh.userData.material === "(own)" ? `${id} (own)` : mesh.userData.material, mesh.material as SparkMaterial);
  });
  return {
    vertices,
    triangles,
    size: size.toArray().map((x) => Math.round(x * 1000) / 1000) as V3,
    parts,
    materials: [...used].map(([name, m]) => ({
      name,
      color: m.userData.spec.color ?? `#${m.color.getHexString()}`,
      metalness: m.metalness,
      roughness: m.roughness,
      texture: m.userData.spec.texture ?? null,
      thumb: m.userData.painted ? thumb(m.userData.painted.map.image as HTMLCanvasElement) : null,
    })),
    animations: built.animations.map((a) => ({ name: a.name, duration: a.duration, tracks: a.tracks.length })),
  };
}

function thumb(c: HTMLCanvasElement): string {
  const t = document.createElement("canvas");
  t.width = t.height = 64;
  t.getContext("2d")!.drawImage(c, 0, 0, 64, 64);
  return t.toDataURL("image/jpeg", 0.8);
}

/* ---------------- keyframes ---------------- */

const EASE: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  smooth: (t) => t * t * (3 - 2 * t),
  in: (t) => t * t,
  out: (t) => 1 - (1 - t) * (1 - t),
  step: () => 0,
  bounce: (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

export function sampleKeys(keys: Key[], t: number): Key["v"] | null {
  const k = keys.filter((x) => x && Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
  if (!k.length) return null;
  if (t <= k[0].t) return k[0].v;
  const last = k[k.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (k[i + 1].t < t) i++;
  const a = k[i], b = k[i + 1];
  const f = (EASE[b.ease ?? "smooth"] ?? EASE.smooth)((t - a.t) / Math.max(1e-6, b.t - a.t));
  if (typeof a.v === "number" && typeof b.v === "number") return a.v + (b.v - a.v) * f;
  if (Array.isArray(a.v) && Array.isArray(b.v)) {
    const to = b.v;
    return a.v.map((x, j) => x + ((to[j] ?? x) - x) * f);
  }
  if (typeof a.v === "string" && typeof b.v === "string" && a.v.startsWith("#")) return `#${new THREE.Color(a.v).lerp(new THREE.Color(b.v), f).getHexString()}`;
  return f < 1 ? a.v : b.v;
}

/** put one keyframed value on an object */
export function applyValue(o: THREE.Object3D, property: Track["property"], v: Key["v"]) {
  const a = Array.isArray(v) ? v : null;
  switch (property) {
    case "position":
      if (a) o.position.set(a[0], a[1], a[2]);
      break;
    case "rotation":
      if (a) o.rotation.set(a[0] * RAD, a[1] * RAD, a[2] * RAD);
      break;
    case "scale":
      if (a) o.scale.set(a[0], a[1], a[2]);
      else if (typeof v === "number") o.scale.setScalar(v || 1e-4);
      break;
    case "visible":
      o.visible = typeof v === "number" ? v > 0.5 : v !== "false";
      break;
    case "intensity":
      o.traverse((x) => {
        if (x instanceof THREE.Light && typeof v === "number") x.intensity = v;
      });
      break;
    case "color":
    case "opacity":
    case "emissiveIntensity":
      o.traverse((x) => {
        if (!(x instanceof THREE.Mesh)) return;
        // its own copy, so others with the same material keep theirs
        if (!x.userData.ownMaterial) {
          x.material = (x.material as THREE.Material).clone();
          x.userData.ownMaterial = true;
        }
        const m = x.material as THREE.MeshPhysicalMaterial;
        if (property === "color" && typeof v === "string") m.color.set(v);
        else if (property === "opacity" && typeof v === "number") {
          m.opacity = v;
          m.transparent = v < 1;
        } else if (property === "emissiveIntensity" && typeof v === "number") m.emissiveIntensity = v;
      });
      break;
  }
}

/** an asset's own animation at time t */
export function pose(parts: Map<string, THREE.Object3D>, anim: AssetAnimation, t: number) {
  const d = Math.max(0.05, anim.duration || 1);
  const at = anim.loop === false ? Math.min(t, d) : t % d;
  for (const tr of anim.tracks) {
    const o = parts.get(tr?.target);
    const v = o && Array.isArray(tr.keys) ? sampleKeys(tr.keys, at) : null;
    if (!o || v == null) continue;
    // positions are offsets from where the part sits, so an animation fits resized assets too
    if (tr.property === "position" && Array.isArray(v)) {
      const r = o.userData.rest.position as THREE.Vector3;
      o.position.set(r.x + v[0], r.y + v[1], r.z + v[2]);
    } else if (tr.property === "rotation" && Array.isArray(v)) {
      const r = o.userData.rest.rotation as THREE.Euler;
      o.rotation.set(r.x + v[0] * RAD, r.y + v[1] * RAD, r.z + v[2] * RAD);
    } else applyValue(o, tr.property, v);
  }
}

export function rest(parts: Map<string, THREE.Object3D>) {
  parts.forEach((o) => {
    const r = o.userData.rest;
    if (!r) return;
    o.position.copy(r.position);
    o.rotation.copy(r.rotation);
    o.scale.copy(r.scale);
  });
}

/** for .glb export */
export function toClip(parts: Map<string, THREE.Object3D>, anim: AssetAnimation): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const n = Math.max(2, Math.round(anim.duration * 24) + 1);
  const times = Array.from({ length: n }, (_, i) => (i / (n - 1)) * anim.duration);
  for (const id of new Set(anim.tracks.map((t) => t.target))) {
    const o = parts.get(id);
    if (!o) continue;
    const p: number[] = [], q: number[] = [], s: number[] = [];
    for (const t of times) {
      pose(parts, { ...anim, loop: false }, t);
      p.push(...o.position.toArray());
      q.push(...o.quaternion.toArray());
      s.push(...o.scale.toArray());
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${id}.position`, times, p), new THREE.QuaternionKeyframeTrack(`${id}.quaternion`, times, q), new THREE.VectorKeyframeTrack(`${id}.scale`, times, s));
  }
  rest(parts);
  return new THREE.AnimationClip(anim.name, anim.duration, tracks);
}

/* ---------------- surroundings ---------------- */

type Sky = { sun: { direction: V3; color: string; intensity: number }; ambient: number; exposure: number; ground: string; at: (d: THREE.Vector3) => [number, number, number] };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ss = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** zenith, horizon and ground, blended by height */
const dome =
  (top: V3, horizon: V3, bottom: V3, curve = 0.5): Sky["at"] =>
  (d) => {
    const t = Math.abs(d.y) ** curve;
    const far = d.y >= 0 ? top : bottom;
    const edge = d.y >= 0 ? horizon : ([horizon[0] * 0.55, horizon[1] * 0.55, horizon[2] * 0.55] as V3);
    return [mix(edge[0], far[0], t), mix(edge[1], far[1], t), mix(edge[2], far[2], t)];
  };
const clouds = (base: Sky["at"], tone: V3, amount: number): Sky["at"] => (d) => {
  const c = base(d);
  if (d.y < 0.02) return c;
  const k = 1 / (d.y + 0.25);
  const n = noise3(d.x * k * 1.6, 3, d.z * k * 1.6, 5) + 0.5 * noise3(d.x * k * 3.6, 7, d.z * k * 3.6, 6) + 0.25 * noise3(d.x * k * 8, 1, d.z * k * 8, 7);
  const a = ss(0.15, 0.9, n) * amount * ss(0.02, 0.22, d.y);
  return [mix(c[0], tone[0], a), mix(c[1], tone[1], a), mix(c[2], tone[2], a)];
};
const stars = (base: Sky["at"], density: number): Sky["at"] => (d) => {
  const c = base(d);
  const n = noise3(d.x * 90, d.y * 90, d.z * 90, 3);
  const s = n > density ? ((n - density) / (1 - density)) * 2.4 : 0;
  return [c[0] + s, c[1] + s, c[2] + s * 1.1];
};

export const SKIES: Record<NonNullable<WorldSpec["environment"]>, Sky> = {
  sky: { sun: { direction: [0.55, 0.75, 0.4], color: "#fff3df", intensity: 3.2 }, ambient: 0.85, exposure: 0.9, ground: "#8d9a72", at: clouds(dome([0.1, 0.27, 0.72], [0.62, 0.78, 0.95], [0.2, 0.2, 0.17], 0.45), [1, 1, 1.02], 0.75) },
  sunset: { sun: { direction: [0.75, 0.3, 0.5], color: "#ffb680", intensity: 4.8 }, ambient: 1.2, exposure: 1.08, ground: "#80705a", at: clouds(dome([0.12, 0.15, 0.4], [1.05, 0.5, 0.25], [0.12, 0.09, 0.08], 0.5), [1.2, 0.52, 0.36], 0.8) },
  night: { sun: { direction: [-0.4, 0.7, 0.35], color: "#9db8ff", intensity: 0.55 }, ambient: 1, exposure: 1.15, ground: "#3f4650", at: stars(dome([0.006, 0.01, 0.03], [0.04, 0.055, 0.1], [0.01, 0.012, 0.016], 0.5), 0.82) },
  overcast: { sun: { direction: [0.3, 0.9, 0.2], color: "#ffffff", intensity: 0.9 }, ambient: 1.15, exposure: 0.95, ground: "#7f8578", at: clouds(dome([0.62, 0.68, 0.76], [0.86, 0.88, 0.92], [0.22, 0.22, 0.22], 0.7), [0.5, 0.54, 0.6], 0.6) },
  space: { sun: { direction: [0.8, 0.35, 0.45], color: "#ffffff", intensity: 4 }, ambient: 0.5, exposure: 1, ground: "#777777", at: stars((d) => {
    const n = Math.max(0, noise3(d.x * 2, d.y * 2, d.z * 2, 8) + 0.5 * noise3(d.x * 5, d.y * 5, d.z * 5, 9));
    return [0.004 + n * 0.05, 0.004 + n * 0.018, 0.01 + n * 0.075];
  }, 0.8) },
  studio: { sun: { direction: [0.5, 0.8, 0.55], color: "#ffffff", intensity: 1.6 }, ambient: 0.9, exposure: 0.95, ground: "#c9c9cb", at: (d) => {
    const c = mix(0.3, 0.62, ss(-0.6, 0.8, d.y));
    // two soft boxes and a strip of light overhead
    const box = (x: number, y: number, z: number, w: number) => ss(w, w + 0.12, d.x * x + d.y * y + d.z * z);
    const l = box(0.64, 0.55, 0.53, 0.86) * 5 + box(-0.75, 0.35, 0.56, 0.9) * 2.6 + box(0, 1, 0, 0.86) * 2 + box(0.1, 0.25, -0.96, 0.92) * 2.2;
    return [c + l, c + l, c * 1.01 + l];
  } },
};

const W = 512, H = 256;
const skies = new Map<string, THREE.DataTexture>();
export function skyTexture(name: NonNullable<WorldSpec["environment"]>): THREE.DataTexture {
  const had = skies.get(name);
  if (had) return had;
  const data = new Float32Array(W * H * 4);
  const d = new THREE.Vector3();
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const phi = ((x + 0.5) / W - 0.5) * Math.PI * 2, th = ((y + 0.5) / H - 0.5) * Math.PI;
      d.set(Math.cos(phi) * Math.cos(th), Math.sin(th), Math.sin(phi) * Math.cos(th));
      data.set([...SKIES[name].at(d), 1], (y * W + x) * 4);
    }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.wrapS = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  skies.set(name, t);
  return t;
}
