/* Shapes and modifiers → geometry with normals and UVs. */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import type { BlobBall, LoftSection, Modifier, ShapeSpec, V2, V3 } from "../types";

const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const pos = (v: unknown, d: number) => Math.max(1e-4, Math.abs(n(v, d)));
const int = (v: unknown, d: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, n(v, d))));
export const v3 = (v: unknown, d: V3): V3 => (Array.isArray(v) && v.length >= 3 ? [n(v[0], d[0]), n(v[1], d[1]), n(v[2], d[2])] : d);
const pts2 = (v: unknown): V2[] => (Array.isArray(v) ? v.filter((p) => Array.isArray(p) && p.length >= 2).map((p) => [n(p[0], 0), n(p[1], 0)] as V2) : []);
const pts3 = (v: unknown): THREE.Vector3[] => (Array.isArray(v) ? v.filter((p) => Array.isArray(p)).map((p) => new THREE.Vector3(n(p[0], 0), n(p[1], 0), n(p[2], 0))) : []);

/* ---------------- noise ---------------- */

const hash = (x: number, y: number, z: number, s: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const fade = (t: number) => t * t * (3 - 2 * t);
/** smooth noise, -1..1 */
export function noise3(x: number, y: number, z: number, seed = 1): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const at = (dx: number, dy: number, dz: number) => hash(xi + dx, yi + dy, zi + dz, seed);
  return l(l(l(at(0, 0, 0), at(1, 0, 0), u), l(at(0, 1, 0), at(1, 1, 0), u), v), l(l(at(0, 0, 1), at(1, 0, 1), u), l(at(0, 1, 1), at(1, 1, 1), u), v), w) * 2 - 1;
}

/* ---------------- shapes ---------------- */

export function buildShape(s: ShapeSpec): THREE.BufferGeometry {
  switch (s.kind) {
    case "box": {
      const [x, y, z] = v3(s.size, [1, 1, 1]).map((k) => Math.max(1e-4, Math.abs(k))) as V3;
      const r = Math.min(n(s.radius, 0), Math.min(x, y, z) / 2 - 1e-4);
      const seg = int(s.segments, 1, 1, 32);
      return r > 0 ? new RoundedBoxGeometry(x, y, z, int(s.segments, 4, 1, 10), r) : new THREE.BoxGeometry(x, y, z, seg, seg, seg);
    }
    case "sphere": {
      const seg = int(s.segments, 40, 6, 128);
      return new THREE.SphereGeometry(pos(s.radius, 0.5), seg, Math.max(4, seg >> 1), 0, Math.PI * 2, 0, Math.PI * Math.min(1, Math.max(0.05, n(s.cut, 1))));
    }
    case "cylinder": {
      const r = pos(s.radius, 0.5);
      return new THREE.CylinderGeometry(Math.abs(n(s.radiusTop, r)), Math.abs(n(s.radiusBottom, r)), pos(s.height, 1), int(s.segments, 40, 3, 128), 4, s.open === true);
    }
    case "cone":
      return new THREE.ConeGeometry(pos(s.radius, 0.5), pos(s.height, 1), int(s.segments, 40, 3, 128), 4);
    case "capsule":
      return new THREE.CapsuleGeometry(pos(s.radius, 0.25), pos(s.height, 0.5), 10, int(s.segments, 28, 6, 64));
    case "torus":
      return new THREE.TorusGeometry(pos(s.radius, 0.5), pos(s.tube, 0.15), 20, int(s.segments, 64, 6, 160), (Math.PI / 180) * n(s.arc, 360));
    case "rock":
      return displace(new THREE.IcosahedronGeometry(pos(s.radius, 0.5), int(s.detail, 4, 0, 6)), 0.25, 1.6, 3);
    case "plane": {
      const size: V2 = Array.isArray(s.size) ? [pos(s.size[0], 10), pos(s.size[1], 10)] : [10, 10];
      const hills = n(s.hills, 0);
      const seg = int(s.segments, hills ? 96 : 1, 1, 200);
      const g = new THREE.PlaneGeometry(size[0], size[1], seg, seg).rotateX(-Math.PI / 2);
      if (hills) {
        const p = g.attributes.position;
        const seed = Math.round(n(s.seed, 1));
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i) / 6, z = p.getZ(i) / 6;
          p.setY(i, hills * (noise3(x, 0, z, seed) + 0.4 * noise3(x * 2.3, 5, z * 2.3, seed) + 0.15 * noise3(x * 5, 9, z * 5, seed)));
        }
        g.computeVertexNormals();
      }
      return g;
    }
    case "lathe": {
      let profile = pts2(s.profile).map(([r, y]) => new THREE.Vector2(Math.max(0, r), y));
      if (profile.length < 2) profile = [new THREE.Vector2(0.5, 0), new THREE.Vector2(0.5, 1)];
      if (profile[0].y > profile[profile.length - 1].y) profile.reverse();
      if (s.smooth !== false && profile.length > 2) profile = new THREE.SplineCurve(profile).getPoints(Math.min(160, profile.length * 5)).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
      const g = new THREE.LatheGeometry(profile, int(s.segments, 48, 3, 128), 0, (Math.PI / 180) * n(s.arc, 360));
      return s.smooth === false ? toCreasedNormals(g, 0.6) : g;
    }
    case "extrude": {
      let outline = pts2(s.outline);
      if (outline.length < 3) outline = [[0, 0], [1, 0], [1, 1]];
      const shape = outlineShape(outline, s.smooth === true);
      for (const hole of Array.isArray(s.holes) ? s.holes : []) {
        const h = pts2(hole);
        if (h.length > 2) shape.holes.push(outlineShape(h, s.smooth === true));
      }
      const depth = pos(s.depth, 0.2);
      const bevel = Math.max(0, n(s.bevel, 0));
      const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 12 });
      g.translate(0, 0, -depth / 2);
      return toCreasedNormals(g, s.smooth === true ? 0.9 : 0.45);
    }
    case "tube": {
      const path = pts3(s.path);
      if (path.length < 2) path.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0));
      const closed = s.closed === true && path.length > 2;
      const curve = new THREE.CatmullRomCurve3(path, closed, "centripetal");
      const along = Math.min(240, path.length * 14);
      const around = int(s.segments, 14, 3, 48);
      const r = pos(s.radius, 0.1);
      const g = new THREE.TubeGeometry(curve, along, r, around, closed);
      const end = Math.abs(n(s.radiusEnd, r));
      if (end !== r) {
        const p = g.attributes.position;
        for (let i = 0; i <= along; i++) {
          const c = curve.getPointAt(i / along);
          const k = (r + (end - r) * (i / along)) / r;
          for (let j = 0; j <= around; j++) {
            const q = i * (around + 1) + j;
            p.setXYZ(q, c.x + (p.getX(q) - c.x) * k, c.y + (p.getY(q) - c.y) * k, c.z + (p.getZ(q) - c.z) * k);
          }
        }
        g.computeVertexNormals();
      }
      if (closed) return g;
      const cap = (t: number, rad: number) => new THREE.SphereGeometry(Math.max(1e-4, rad), around, 8).translate(...(curve.getPointAt(t).toArray() as V3));
      return join([g, cap(0, r), cap(1, end)]);
    }
    case "loft":
      return loft(s.sections, s.axis ?? "y", int(s.segments, 32, 6, 96), int(s.steps, 6, 1, 16), s.caps !== false);
    case "blob":
      return blob(s.balls, Math.max(0.001, n(s.blend, 0.12)), int(s.resolution, 44, 12, 80));
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

function outlineShape(outline: V2[], smooth: boolean): THREE.Shape {
  const p = outline.map(([x, y]) => new THREE.Vector2(x, y));
  if (!smooth) return new THREE.Shape(p);
  const c = new THREE.CatmullRomCurve3(p.map((q) => new THREE.Vector3(q.x, q.y, 0)), true, "centripetal");
  return new THREE.Shape(c.getPoints(Math.min(200, p.length * 8)).map((q) => new THREE.Vector2(q.x, q.y)));
}

function join(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const same = list.map((g) => {
    const x = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(x.attributes)) if (k !== "position" && k !== "normal" && k !== "uv") x.deleteAttribute(k);
    if (!x.attributes.uv) x.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(x.attributes.position.count * 2), 2));
    x.clearGroups();
    return x;
  });
  return mergeGeometries(same, false) ?? list[0];
}

function loft(raw: LoftSection[], axis: "x" | "y" | "z", around: number, steps: number, caps: boolean): THREE.BufferGeometry {
  const list = (Array.isArray(raw) ? raw : []).map((s) => ({ at: v3(s?.at, [0, 0, 0]), w: pos(s?.size?.[0], 0.5), d: pos(s?.size?.[1], 0.5), p: Math.max(1, n(s?.power, 2)) }));
  if (list.length < 2) return new THREE.BoxGeometry(1, 1, 1);
  const last = list.length - 1;
  const spline = (get: (s: (typeof list)[number]) => number) => {
    const vals = list.map(get);
    return (t: number) => {
      const i = Math.min(vals.length - 2, Math.max(0, Math.floor(t)));
      const f = t - i;
      const a = vals[Math.max(0, i - 1)], b = vals[i], c = vals[i + 1], d = vals[Math.min(vals.length - 1, i + 2)];
      const m0 = (c - a) / 2, m1 = (d - b) / 2;
      const f2 = f * f, f3 = f2 * f;
      return (2 * f3 - 3 * f2 + 1) * b + (f3 - 2 * f2 + f) * m0 + (-2 * f3 + 3 * f2) * c + (f3 - f2) * m1;
    };
  };
  const ax = spline((s) => s.at[0]), ay = spline((s) => s.at[1]), az = spline((s) => s.at[2]);
  const w = spline((s) => s.w), d = spline((s) => s.d), pw = spline((s) => s.p);
  const centre = (t: number) => new THREE.Vector3(ax(t), ay(t), az(t));
  const point = (t: number, a: number): V3 => {
    const e = 2 / Math.max(1, pw(t));
    const c = Math.cos(a), q = Math.sin(a);
    const u = Math.sign(c) * Math.abs(c) ** e * Math.max(1e-4, w(t)) * 0.5;
    const v = Math.sign(q) * Math.abs(q) ** e * Math.max(1e-4, d(t)) * 0.5;
    const [x, y, z] = [ax(t), ay(t), az(t)];
    return axis === "y" ? [x + u, y, z - v] : axis === "x" ? [x, y + v, z - u] : [x + u, y + v, z];
  };
  const rows = last * steps;
  const position: number[] = [], uv: number[] = [], index: number[] = [];
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= around; j++) {
      position.push(...point((i / rows) * last, (j / around) * Math.PI * 2));
      uv.push(j / around, i / rows);
    }
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < around; j++) {
      const a = i * (around + 1) + j, b = a + around + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const skin = new THREE.BufferGeometry();
  skin.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  skin.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  skin.setIndex(index);
  skin.computeVertexNormals();
  const nm = skin.attributes.normal as THREE.BufferAttribute;
  // the two sides of the seam share their normals
  for (let i = 0; i <= rows; i++) {
    const a = i * (around + 1), b = a + around;
    const m = new THREE.Vector3().fromBufferAttribute(nm, a).add(new THREE.Vector3().fromBufferAttribute(nm, b)).normalize();
    nm.setXYZ(a, m.x, m.y, m.z);
    nm.setXYZ(b, m.x, m.y, m.z);
  }
  // which way the faces point depends on the axis and the order of the sections
  const row = Math.round(rows / 2);
  const out = new THREE.Vector3(...point((row / rows) * last, 0)).sub(centre((row / rows) * last));
  if (new THREE.Vector3().fromBufferAttribute(nm, row * (around + 1)).dot(out) < 0) flip(skin);
  const all = [skin];
  if (caps)
    for (const end of [0, 1]) {
      const t = end * last;
      const c = centre(t);
      const dir = c.clone().sub(centre(end ? t - 0.05 : 0.05)).normalize();
      const p: number[] = c.toArray(), nn: number[] = dir.toArray(), u: number[] = [0.5, 0.5], ix: number[] = [];
      for (let j = 0; j <= around; j++) {
        const a = (j / around) * Math.PI * 2;
        p.push(...point(t, a));
        nn.push(...dir.toArray());
        u.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
        if (j) ix.push(0, j, j + 1);
      }
      const A = new THREE.Vector3(p[3], p[4], p[5]).sub(c), B = new THREE.Vector3(p[6], p[7], p[8]).sub(c);
      if (A.cross(B).dot(dir) < 0) for (let k = 0; k < ix.length; k += 3) [ix[k + 1], ix[k + 2]] = [ix[k + 2], ix[k + 1]];
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nn, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(u, 2));
      g.setIndex(ix);
      all.push(g);
    }
  return join(all);
}

function flip(g: THREE.BufferGeometry) {
  const ix = g.index;
  if (ix)
    for (let i = 0; i < ix.count; i += 3) {
      const b = ix.getX(i + 1);
      ix.setX(i + 1, ix.getX(i + 2));
      ix.setX(i + 2, b);
    }
  const nm = g.attributes.normal;
  if (nm) for (let i = 0; i < nm.count; i++) nm.setXYZ(i, -nm.getX(i), -nm.getY(i), -nm.getZ(i));
}

const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

/** surface nets over capsules melted together */
function blob(raw: BlobBall[], blend: number, res: number): THREE.BufferGeometry {
  const balls = (Array.isArray(raw) ? raw : []).slice(0, 80).map((b) => {
    const a = new THREE.Vector3(...v3(b?.at, [0, 0, 0]));
    const r = pos(b?.r, 0.3);
    const to = Array.isArray(b?.to) ? new THREE.Vector3(...v3(b.to, [0, 0, 0])) : a.clone();
    return { a, ab: to.clone().sub(a), l2: Math.max(1e-9, to.distanceToSquared(a)), r, r2: pos(b?.r2, r) };
  });
  if (!balls.length) return new THREE.SphereGeometry(0.5, 32, 16);
  const box = new THREE.Box3();
  for (const b of balls)
    for (const [p, r] of [[b.a, b.r], [b.a.clone().add(b.ab), b.r2]] as const) {
      box.expandByPoint(p.clone().addScalar(r + blend * 0.5));
      box.expandByPoint(p.clone().subScalar(r + blend * 0.5));
    }
  const size = box.getSize(new THREE.Vector3());
  const h = Math.max(size.x, size.y, size.z) / res;
  box.expandByScalar(h * 2);
  box.getSize(size);
  const nx = Math.ceil(size.x / h) + 1, ny = Math.ceil(size.y / h) + 1, nz = Math.ceil(size.z / h) + 1;
  const o = box.min;
  const sdf = (x: number, y: number, z: number) => {
    let d = 1e9;
    for (const b of balls) {
      const px = x - b.a.x, py = y - b.a.y, pz = z - b.a.z;
      const t = Math.min(1, Math.max(0, (px * b.ab.x + py * b.ab.y + pz * b.ab.z) / b.l2));
      const ex = px - b.ab.x * t, ey = py - b.ab.y * t, ez = pz - b.ab.z * t;
      const q = Math.sqrt(ex * ex + ey * ey + ez * ez) - (b.r + (b.r2 - b.r) * t);
      const k = Math.max(blend - Math.abs(d - q), 0) / blend;
      d = Math.min(d, q) - k * k * blend * 0.25;
    }
    return d;
  };
  const f = new Float32Array(nx * ny * nz);
  const at = (x: number, y: number, z: number) => x + nx * (y + ny * z);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) f[at(x, y, z)] = sdf(o.x + x * h, o.y + y * h, o.z + z * h);
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const P: number[] = [];
  const c = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let mask = 0;
        for (let i = 0; i < 8; i++) {
          c[i] = f[at(x + (i & 1), y + ((i >> 1) & 1), z + (i >> 2))];
          if (c[i] < 0) mask |= 1 << i;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, k = 0;
        for (const [a, b] of EDGES) {
          if (c[a] < 0 === c[b] < 0) continue;
          const t = c[a] / (c[a] - c[b]);
          sx += (a & 1) + t * ((b & 1) - (a & 1));
          sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1));
          sz += (a >> 2) + t * ((b >> 2) - (a >> 2));
          k++;
        }
        cell[at(x, y, z)] = P.length / 3;
        P.push(o.x + (x + sx / k) * h, o.y + (y + sy / k) * h, o.z + (z + sz / k) * h);
      }
  const I: number[] = [];
  const quad = (a: number, b: number, e: number, d: number, out: boolean) => {
    if (a < 0 || b < 0 || e < 0 || d < 0) return;
    if (out) I.push(a, b, e, a, e, d);
    else I.push(a, e, b, a, d, e);
  };
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const s = f[at(x, y, z)] < 0;
        if (s !== f[at(x + 1, y, z)] < 0) quad(cell[at(x, y - 1, z - 1)], cell[at(x, y, z - 1)], cell[at(x, y, z)], cell[at(x, y - 1, z)], s);
        if (s !== f[at(x, y + 1, z)] < 0) quad(cell[at(x - 1, y, z - 1)], cell[at(x - 1, y, z)], cell[at(x, y, z)], cell[at(x, y, z - 1)], s);
        if (s !== f[at(x, y, z + 1)] < 0) quad(cell[at(x - 1, y - 1, z)], cell[at(x, y - 1, z)], cell[at(x, y, z)], cell[at(x - 1, y, z)], s);
      }
  // pull the points onto the surface; its slope is the normal
  const N: number[] = [], U: number[] = [];
  const e = h * 0.5;
  const mid = box.getCenter(new THREE.Vector3());
  const g = new THREE.Vector3();
  for (let i = 0; i < P.length; i += 3) {
    let x = P[i], y = P[i + 1], z = P[i + 2];
    for (let k = 0; k < 2; k++) {
      g.set(sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)).normalize();
      const d = sdf(x, y, z);
      x -= g.x * d;
      y -= g.y * d;
      z -= g.z * d;
    }
    P[i] = x;
    P[i + 1] = y;
    P[i + 2] = z;
    N.push(g.x, g.y, g.z);
    U.push(0.5 + Math.atan2(x - mid.x, z - mid.z) / (Math.PI * 2), (y - box.min.y) / Math.max(1e-6, size.y));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  geo.setIndex(I);
  return geo;
}

/* ---------------- modifiers ---------------- */

/** push every point in or out by noise, without opening seams */
function displace(g: THREE.BufferGeometry, amount: number, scale: number, seed: number): THREE.BufferGeometry {
  g.computeBoundingSphere();
  const p = g.attributes.position;
  const size = Math.max(1e-6, g.boundingSphere!.radius);
  const c = g.boundingSphere!.center;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(c);
    const x = (v.x * scale) / size, y = (v.y * scale) / size, z = (v.z * scale) / size;
    const k = 1 + amount * (noise3(x, y, z, seed) + 0.5 * noise3(x * 2.1, y * 2.1, z * 2.1, seed + 7) + 0.25 * noise3(x * 4.3, y * 4.3, z * 4.3, seed + 13));
    v.multiplyScalar(k).add(c);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  return smoothed(g);
}

/** normals that ignore the UV seams */
function smoothed(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const bare = new THREE.BufferGeometry();
  bare.setAttribute("position", out.attributes.position.clone());
  const welded = mergeVertices(bare, 1e-4);
  welded.computeVertexNormals();
  out.setAttribute("normal", welded.toNonIndexed().attributes.normal);
  return out;
}

export function modify(geometry: THREE.BufferGeometry, list: Modifier[] | undefined): THREE.BufferGeometry {
  let g = geometry;
  for (const m of Array.isArray(list) ? list : []) {
    switch (m?.kind) {
      case "mirror": {
        const a = m.axis ?? "x";
        const twin = g.index ? g.toNonIndexed() : g.clone();
        twin.scale(a === "x" ? -1 : 1, a === "y" ? -1 : 1, a === "z" ? -1 : 1);
        for (const at of Object.values(twin.attributes)) {
          const arr = at.array as Float32Array, k = at.itemSize;
          for (let i = 0; i < at.count; i += 3)
            for (let j = 0; j < k; j++) {
              const x = arr[(i + 1) * k + j];
              arr[(i + 1) * k + j] = arr[(i + 2) * k + j];
              arr[(i + 2) * k + j] = x;
            }
        }
        g = join([g, twin]);
        break;
      }
      case "array": {
        const o = v3(m.offset, [1, 0, 0]);
        g = join(Array.from({ length: int(m.count, 2, 1, 100) }, (_, i) => g.clone().translate(o[0] * i, o[1] * i, o[2] * i)));
        break;
      }
      case "radial": {
        const count = int(m.count, 6, 1, 100);
        const a = m.axis ?? "y";
        const r = n(m.radius, 0);
        g = join(
          Array.from({ length: count }, (_, i) => {
            const c = g.clone().translate(a === "x" ? 0 : r, a === "x" ? r : 0, 0);
            const t = (i / count) * Math.PI * 2;
            return a === "x" ? c.rotateX(t) : a === "z" ? c.rotateZ(t) : c.rotateY(t);
          })
        );
        break;
      }
      case "noise":
        g = displace(g, Math.min(2, Math.abs(n(m.amount, 0.1))), pos(m.scale, 1.5), Math.round(n(m.seed, 1)));
        break;
      case "twist":
      case "taper":
      case "bend": {
        g = g.clone();
        g.computeBoundingBox();
        const b = g.boundingBox!;
        const h = Math.max(1e-6, b.max.y - b.min.y);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const t = (y - b.min.y) / h;
          if (m.kind === "twist") {
            const a = (Math.PI / 180) * n(m.angle, 90) * t;
            p.setXYZ(i, x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a));
          } else if (m.kind === "taper") {
            const k = 1 + (n(m.top, 0.5) - 1) * t;
            p.setXYZ(i, x * k, y, z * k);
          } else {
            const a = (Math.PI / 180) * n(m.angle, 45);
            if (Math.abs(a) < 1e-4) continue;
            const r = h / a;
            p.setXYZ(i, r - (r - x) * Math.cos(a * t), b.min.y + (r - x) * Math.sin(a * t), z);
          }
        }
        g = smoothed(g);
        break;
      }
    }
  }
  return g;
}
