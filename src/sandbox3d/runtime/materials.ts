/* Materials, with textures drawn from scratch: every kind is a function from a point to
   "how much of the second color" and "how high", tileable, so there are no files to load. */

import * as THREE from "three";
import type { MaterialSpec, TextureKind } from "../types";

const SIZE = 384;

const rnd = (x: number, y: number, s: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const mod = (a: number, b: number) => ((a % b) + b) % b;
/** tileable noise: `p` cells across, 0..1 */
function tile(u: number, v: number, p: number, seed: number, q = p): number {
  const x = u * p, y = v * q;
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const a = fx * fx * (3 - 2 * fx), b = fy * fy * (3 - 2 * fy);
  const g = (i: number, j: number) => rnd(mod(xi + i, p), mod(yi + j, q), seed);
  return (g(0, 0) * (1 - a) + g(1, 0) * a) * (1 - b) + (g(0, 1) * (1 - a) + g(1, 1) * a) * b;
}
const fbm = (u: number, v: number, p: number, seed: number, oct = 5) => {
  let s = 0, a = 0.5, t = 0;
  for (let i = 0; i < oct; i++, a *= 0.5, p *= 2) {
    s += a * tile(u, v, p, seed + i);
    t += a;
  }
  return s / t;
};
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const frac = (x: number) => x - Math.floor(x);

/** nearest and second-nearest of scattered points (stones, scales) */
function cells(u: number, v: number, p: number, seed: number): [number, number, number] {
  const x = u * p, y = v * p;
  const xi = Math.floor(x), yi = Math.floor(y);
  let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const cx = mod(xi + i, p), cy = mod(yi + j, p);
      const dx = xi + i + rnd(cx, cy, seed) - x, dy = yi + j + rnd(cx, cy, seed + 1) - y;
      const d = Math.hypot(dx, dy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = rnd(cx, cy, seed + 2);
      } else if (d < d2) d2 = d;
    }
  return [d1, d2, id];
}

/** [share of the second color, height, light/dark] */
type Pixel = [number, number, number];

function bricks(u: number, v: number, across: number, rows: number, gap: number): { in: number; id: number; x: number; y: number } {
  const y = v * rows;
  const r = Math.floor(y);
  const x = u * across + (r % 2 ? 0.5 : 0);
  const fx = frac(x), fy = frac(y);
  const e = Math.min(Math.min(fx, 1 - fx) / across, Math.min(fy, 1 - fy) / rows);
  return { in: step(gap * 0.4, gap, e), id: rnd(mod(Math.floor(x), across), mod(r, rows), 5), x: fx, y: fy };
}

const KIND: Record<TextureKind, { second: string; bump: number; at: (u: number, v: number) => Pixel }> = {
  wood: {
    second: "#4a2b14",
    bump: 0.2,
    at: (u, v) => {
      const w = fbm(u, v, 3, 3) * 0.35;
      const ring = frac((u + w) * 7 + fbm(u, v * 0.5, 2, 9) * 2);
      const grain = tile(u, v, 90, 21, 6);
      return [step(0.2, 0.95, ring) * 0.75 + grain * 0.2, 1 - ring * 0.5 - grain * 0.3, 0.88 + grain * 0.2];
    },
  },
  planks: {
    second: "#3d2412",
    bump: 0.45,
    at: (u, v) => {
      const b = bricks(v, u, 2, 6, 0.006);
      const g = fbm(u + b.id, v, 24, 4, 3);
      const grain = tile(u + b.id * 0.37, v, 64, 31, 5);
      return [b.in < 0.5 ? 1 : 0.15 + g * 0.3 + grain * 0.3, b.in * (0.8 + grain * 0.2), 0.75 + b.id * 0.35];
    },
  },
  marble: {
    second: "#6b7280",
    bump: 0,
    at: (u, v) => {
      const n = fbm(u, v, 4, 11, 6);
      const vein = Math.abs(Math.sin((u + v + n * 1.6) * Math.PI * 4));
      return [(1 - step(0, 0.2, vein)) * 0.7 + (n - 0.5) * 0.25, 0.5, 0.96 + n * 0.06];
    },
  },
  brick: {
    second: "#b9b0a4",
    bump: 0.8,
    at: (u, v) => {
      const b = bricks(u, v, 4, 8, 0.011);
      const n = fbm(u, v, 24, 6);
      return [1 - b.in, b.in * (0.75 + n * 0.25), b.in > 0.5 ? 0.72 + b.id * 0.4 + n * 0.12 : 0.85 + n * 0.2];
    },
  },
  stone: {
    second: "#4b4b48",
    bump: 0.9,
    at: (u, v) => {
      const [a, b, id] = cells(u, v, 6, 3);
      const n = fbm(u, v, 16, 8);
      const edge = step(0.02, 0.16, b - a);
      return [1 - edge, edge * (0.7 + n * 0.3), 0.75 + id * 0.3 + n * 0.15];
    },
  },
  tiles: {
    second: "#8c8c8c",
    bump: 0.5,
    at: (u, v) => {
      const x = frac(u * 4), y = frac(v * 4);
      const e = step(0.012, 0.03, Math.min(x, 1 - x, y, 1 - y));
      return [1 - e, e, 0.95 + fbm(u, v, 8, 2) * 0.08];
    },
  },
  checker: { second: "#111111", bump: 0, at: (u, v) => [(Math.floor(u * 2) + Math.floor(v * 2)) % 2, 0.5, 1] },
  stripes: { second: "#ffffff", bump: 0, at: (_u, v) => [step(0.46, 0.5, Math.abs(frac(v * 6) - 0.5) * 2), 0.5, 1] },
  fabric: {
    second: "#000000",
    bump: 0.35,
    at: (u, v) => {
      const a = Math.sin(u * Math.PI * 96), b = Math.sin(v * Math.PI * 96);
      const over = (Math.floor(u * 96) + Math.floor(v * 96)) % 2 ? a * a : b * b;
      return [(1 - over) * 0.22, over, 0.92 + fbm(u, v, 10, 4) * 0.14];
    },
  },
  leather: {
    second: "#1a0f08",
    bump: 0.4,
    at: (u, v) => {
      const [a, b] = cells(u, v, 28, 9);
      const h = step(0, 0.22, b - a);
      return [(1 - h) * 0.45, h, 0.85 + fbm(u, v, 5, 4) * 0.25];
    },
  },
  grass: {
    second: "#2c4a1c",
    bump: 0.5,
    at: (u, v) => {
      const n = fbm(u, v, 6, 4), blade = tile(u, v, 130, 8, 64), fine = tile(u, v, 64, 12, 130);
      return [n * 0.6 + blade * 0.4, blade * 0.6 + fine * 0.4, 0.75 + blade * 0.35];
    },
  },
  sand: {
    second: "#a5824e",
    bump: 0.35,
    at: (u, v) => {
      const r = Math.sin((v * 14 + fbm(u, v, 4, 3) * 3) * Math.PI * 2) * 0.5 + 0.5;
      const g = rnd(Math.floor(u * SIZE), Math.floor(v * SIZE), 4);
      return [r * 0.25 + g * 0.25, r * 0.7 + g * 0.3, 0.95 + g * 0.1];
    },
  },
  rust: {
    second: "#7a3512",
    bump: 0.5,
    at: (u, v) => {
      const n = fbm(u, v, 5, 14, 6);
      const r = step(0.45, 0.6, n);
      return [r, r * (0.4 + n * 0.6), 0.8 + fbm(u, v, 30, 3, 3) * 0.35];
    },
  },
  brushed: { second: "#000000", bump: 0.1, at: (u, v) => [tile(u, v, 4, 3, 190) * 0.18, tile(u, v, 4, 3, 190), 1] },
  concrete: {
    second: "#5f5f5c",
    bump: 0.3,
    at: (u, v) => {
      const n = fbm(u, v, 5, 6, 6);
      const hole = step(0.8, 0.86, tile(u, v, 48, 17));
      return [n * 0.55 + hole * 0.4, 0.8 - hole * 0.8 + n * 0.2, 0.95];
    },
  },
  roof: {
    second: "#26120c",
    bump: 1,
    at: (u, v) => {
      const b = bricks(u, v, 8, 8, 0.002);
      const curve = 1 - Math.abs(b.x - 0.5) * 2;
      const lip = step(0, 0.22, b.y);
      return [(1 - lip) * 0.7 + (1 - step(0, 0.14, curve)) * 0.6, (1 - b.y) * 0.6 + curve * 0.4 * lip, 0.75 + b.id * 0.35];
    },
  },
  scales: {
    second: "#0b1f14",
    bump: 0.8,
    at: (u, v) => {
      const y = v * 12, r = Math.floor(y);
      const x = frac(u * 12 + (r % 2 ? 0.5 : 0)) - 0.5;
      const d = Math.hypot(x, frac(y));
      return [step(0.35, 0.62, d), 1 - d, 0.85 + rnd(Math.floor(u * 12), r, 3) * 0.2];
    },
  },
  dots: { second: "#ffffff", bump: 0, at: (u, v) => [1 - step(0.26, 0.29, Math.hypot(frac(u * 6) - 0.5, frac(v * 6) - 0.5)), 0.5, 1] },
  camo: { second: "#2f3a22", bump: 0, at: (u, v) => [Math.round(fbm(u, v, 4, 8, 3) * 3) / 2.2, 0.5, 0.8 + Math.round(fbm(u, v, 5, 19, 3) * 3) / 8] },
  windows: {
    second: "#16202c",
    bump: 0.5,
    at: (u, v) => {
      const x = frac(u * 4), y = frac(v * 6);
      const w = step(0.16, 0.18, Math.min(x, 1 - x)) * step(0.2, 0.22, Math.min(y, 1 - y));
      const lit = rnd(Math.floor(u * 4), Math.floor(v * 6), 7);
      return [w * (0.75 + lit * 0.25), 1 - w, w ? 0.8 + lit * 0.6 : 0.95 + fbm(u, v, 12, 3) * 0.1];
    },
  },
  noise: { second: "#000000", bump: 0.3, at: (u, v) => [fbm(u, v, 6, 3, 6) * 0.5, fbm(u, v, 6, 3, 6), 1] },
  bark: {
    second: "#1f130a",
    bump: 1,
    at: (u, v) => {
      const n = fbm(u, v, 3, 5);
      const r = Math.abs(Math.sin((u * 9 + n * 1.3 + tile(u, v, 6, 8, 16) * 0.5) * Math.PI));
      const c = fbm(u, v, 24, 9, 3);
      return [1 - step(0.05, 0.6, r), r * 0.8 + c * 0.2, 0.8 + c * 0.3];
    },
  },
  water: { second: "#0a3a52", bump: 0.6, at: (u, v) => [fbm(u, v, 6, 3), Math.abs(Math.sin(fbm(u, v, 5, 9) * Math.PI * 3)), 1] },
  carbon: {
    second: "#2a2a2e",
    bump: 0.3,
    at: (u, v) => {
      const x = Math.floor(u * 40), y = Math.floor(v * 40);
      const k = mod(x + y, 4) < 2;
      return [k ? 0.8 * frac(u * 40) : 0.8 * frac(v * 40), k ? 0.8 : 0.3, 1];
    },
  },
};

export interface Painted {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture | null;
  /** color + height in one, for the path tracer */
  pixels: Uint8ClampedArray<ArrayBuffer>;
  key: string;
}
const painted = new Map<string, Painted>();
export const TEXTURE_SIZE = SIZE;

const hex = (c: string | undefined, d: string) => {
  const k = new THREE.Color();
  try {
    k.set(c || d);
  } catch {
    k.set(d);
  }
  return k;
};

function paint(kind: TextureKind, color: string, color2: string | undefined): Painted {
  const def = KIND[kind];
  const key = `${kind}|${color}|${color2 ?? def.second}`;
  const had = painted.get(key);
  if (had) return had;
  const a = hex(color, "#cccccc").convertLinearToSRGB(), b = hex(color2, def.second).convertLinearToSRGB();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(SIZE, SIZE);
  const relief = ctx.createImageData(SIZE, SIZE);
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const [m, h, s] = def.at(x / SIZE, y / SIZE);
      const k = Math.min(1, Math.max(0, m));
      const i = (y * SIZE + x) * 4;
      for (const [j, p, q] of [[0, a.r, b.r], [1, a.g, b.g], [2, a.b, b.b]] as const) {
        const v = (p + (q - p) * k) * s * 255;
        img.data[i + j] = v;
        pixels[i + j] = v;
        relief.data[i + j] = h * 255;
      }
      img.data[i + 3] = relief.data[i + 3] = 255;
      pixels[i + 3] = h * 255;
    }
  ctx.putImageData(img, 0, 0);
  const tex = (c: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  let bump: THREE.CanvasTexture | null = null;
  if (def.bump) {
    const c2 = document.createElement("canvas");
    c2.width = c2.height = SIZE;
    c2.getContext("2d")!.putImageData(relief, 0, 0);
    bump = tex(c2, false);
  }
  const out: Painted = { map: tex(canvas, true), bump, pixels, key };
  painted.set(key, out);
  return out;
}

const num = (v: unknown, d: number, lo = 0, hi = 1) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

export interface SparkMaterial extends THREE.MeshPhysicalMaterial {
  userData: { spec: MaterialSpec; painted?: Painted; repeat: [number, number] };
}

const made = new Map<string, SparkMaterial>();

export function buildMaterial(spec: MaterialSpec | undefined): SparkMaterial {
  const s: MaterialSpec = spec && typeof spec === "object" ? spec : {};
  const key = JSON.stringify(s);
  const had = made.get(key);
  if (had) return had;
  const m = new THREE.MeshPhysicalMaterial({
    metalness: num(s.metalness, 0),
    roughness: num(s.roughness, 0.6),
    clearcoat: num(s.clearcoat, 0),
    clearcoatRoughness: 0.08,
    transmission: num(s.transmission, 0),
    ior: num(s.ior, 1.5, 1, 2.4),
    thickness: s.transmission ? 0.4 : 0,
    opacity: num(s.opacity, 1),
    transparent: num(s.opacity, 1) < 1,
    flatShading: s.flat === true,
    side: THREE.DoubleSide,
  }) as SparkMaterial;
  m.emissive = hex(s.emissive, "#000000");
  m.emissiveIntensity = num(s.emissiveIntensity, 1, 0, 100);
  const rep: [number, number] = Array.isArray(s.repeat) ? [Number(s.repeat[0]) || 1, Number(s.repeat[1]) || 1] : [Number(s.repeat) || 1, Number(s.repeat) || 1];
  m.userData = { spec: s, repeat: rep };
  if (s.texture && KIND[s.texture]) {
    const p = paint(s.texture, s.color ?? "#cccccc", s.color2);
    m.userData.painted = p;
    const own = (t: THREE.Texture) => {
      const c = t.clone();
      c.repeat.set(...rep);
      c.needsUpdate = true;
      return c;
    };
    m.map = own(p.map);
    const depth = num(s.bump, KIND[s.texture].bump);
    if (p.bump && depth > 0) {
      m.bumpMap = own(p.bump);
      m.bumpScale = depth * 3;
    }
    if (m.emissiveIntensity && s.emissive) m.emissiveMap = m.map;
  } else m.color = hex(s.color, "#cccccc");
  made.set(key, m);
  return m;
}

/** forget materials nothing uses any more */
export function sweepMaterials(used: Set<THREE.Material>) {
  if (made.size < 300) return;
  for (const [k, m] of made)
    if (!used.has(m)) {
      m.map?.dispose();
      m.bumpMap?.dispose();
      m.dispose();
      made.delete(k);
    }
}
