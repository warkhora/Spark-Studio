/* Feeds Spark Studio's native renderer (spark-rt: Direct3D 12 + DirectX Raytracing, Windows) from the
   engine. Geometry, materials, textures and the sky go across when they change; the camera, lights
   and whatever moved go every frame. The engine stays in charge of the scene, physics, scripts and
   input; spark-rt only draws. Message layouts: native/spark-rt/src/ipc.h (all little-endian). */

import * as THREE from "three";
import { TEXTURE_SIZE, type SparkMaterial } from "./materials";
import type { TraceWorld } from "./pathtracer";

export const NATIVE_MSG = { mesh: 3, meshFree: 4, materials: 5, textures: 6, env: 7, instances: 8, frame: 9, overlay: 10 } as const;
export type NativeSend = (type: number, data: ArrayBuffer) => void;

const MAX_LIGHTS = 64;
const MAX_MAPS = 64;
const MAX_TRIANGLES = 8_000_000;
/** milliseconds per frame for turning new geometry into messages; the rest waits for the next frame */
const BUDGET_MS = 8;
/** geometry nobody has used for this many frames is freed in spark-rt */
const FORGET_AFTER = 600;
const FRAME_BYTES = 38 * 4;
const LIGHT_BYTES = 48;

interface Sent {
  id: number;
  version: string;
  triangles: number;
  used: number;
}
export interface NativeView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: TraceWorld;
  exposure: number;
  /** what never goes to spark-rt as scene geometry (the handles) */
  hidden: (o: THREE.Object3D) => boolean;
  /** drawn on top of the picture: the selection outline and the gizmo */
  overlay: THREE.Object3D[];
  /** the engine's change counter: a new value means the picture has to start over */
  version: number;
}

const ageOf = (x: unknown) => (x as THREE.BufferAttribute | null | undefined)?.version ?? "-";

export class NativeFeed {
  private geo = new WeakMap<THREE.BufferGeometry, { smooth?: Sent; flat?: Sent }>();
  private live = new Map<number, Sent>();
  private nextMesh = 1;
  private objects = new WeakMap<THREE.Object3D, number>();
  private nextObject = 1;
  private frameNo = 0;

  private signature = "";
  private placed: Float32Array = new Float32Array(0);
  private materialData: Float32Array = new Float32Array(0);
  private mapKey: string | null = null;
  private env: THREE.Texture | null = null;
  private lastCamera = new Float32Array(16);
  private lastVersion = -1;
  private overlayKey = "";

  constructor(private send: NativeSend) {}

  /** everything again (spark-rt started over) */
  reset() {
    this.geo = new WeakMap();
    this.live.clear();
    this.signature = "";
    this.placed = new Float32Array(0);
    this.materialData = new Float32Array(0);
    this.mapKey = null;
    this.env = null;
    this.lastVersion = -1;
    this.overlayKey = "";
  }

  /** one frame of the engine */
  sync(v: NativeView) {
    this.frameNo++;
    const { scene, camera, world } = v;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    const meshes: THREE.Mesh[] = [];
    const lights: (THREE.PointLight | THREE.SpotLight)[] = [];
    const visit = (o: THREE.Object3D) => {
      if (!o.visible || v.hidden(o)) return;
      if (o instanceof THREE.Mesh && o.geometry?.attributes.position?.count >= 3) meshes.push(o);
      else if ((o instanceof THREE.PointLight || o instanceof THREE.SpotLight) && o.intensity > 0) lights.push(o);
      o.children.forEach(visit);
    };
    visit(scene);

    // geometry, while there's time this frame
    const until = performance.now() + BUDGET_MS;
    const mats = new Map<THREE.Material, number>();
    type Row = { mesh: number; material: number; object: number; flags: number; m: THREE.Matrix4 };
    const rows: Row[] = [];
    let total = 0;
    for (const m of meshes) {
      const material = (Array.isArray(m.material) ? m.material[0] : m.material) as SparkMaterial | undefined;
      if (!material || material.visible === false) continue;
      if (Math.abs(m.matrixWorld.determinant()) < 1e-15) continue;
      const sent = this.meshFor(m.geometry, !!material.flatShading, until);
      if (!sent || !sent.triangles) continue;
      if (total + sent.triangles > MAX_TRIANGLES) continue;
      total += sent.triangles;
      sent.used = this.frameNo;
      if (!mats.has(material)) mats.set(material, mats.size);
      let object = this.objects.get(m);
      if (!object) this.objects.set(m, (object = this.nextObject++));
      const seeThrough = (material.transmission ?? 0) >= 0.05 || (material.transparent && material.opacity < 0.99);
      // 2: casts no shadow, as in WebGL (a light's bulb sits on the light); glass tints shadows instead
      const flags = seeThrough ? 1 : m.castShadow ? 0 : 2;
      rows.push({ mesh: sent.id, material: mats.get(material)!, object, flags, m: m.matrixWorld });
    }
    this.forget();
    this.materials([...mats.keys()] as SparkMaterial[]);
    if (world.env !== this.env) this.sky(world.env);

    // the list of objects when it changes; otherwise only what moved
    const signature = rows.map((r) => `${r.mesh},${r.material},${r.object},${r.flags}`).join(";");
    const moves: number[] = [];
    if (signature !== this.signature) {
      this.signature = signature;
      this.placed = new Float32Array(rows.length * 16);
      const b = new ArrayBuffer(4 + rows.length * 80);
      const dv = new DataView(b);
      dv.setUint32(0, rows.length, true);
      rows.forEach((r, i) => {
        const o = 4 + i * 80;
        dv.setUint32(o, r.mesh, true);
        dv.setUint32(o + 4, r.material, true);
        dv.setUint32(o + 8, r.object, true);
        dv.setUint32(o + 12, r.flags, true);
        new Float32Array(b, o + 16, 16).set(r.m.elements);
        this.placed.set(r.m.elements, i * 16);
      });
      this.send(NATIVE_MSG.instances, b);
    } else {
      rows.forEach((r, i) => {
        const e = r.m.elements, at = i * 16;
        for (let k = 0; k < 16; k++)
          if (Math.fround(e[k]) !== this.placed[at + k]) {
            this.placed.set(e, at);
            moves.push(i);
            break;
          }
      });
    }

    this.overlay(v.overlay);

    // the frame: camera, world, lights, moves
    const cam = camera.matrixWorld.elements;
    let cameraMoved = false;
    for (let k = 0; k < 16; k++) if (Math.fround(cam[k]) !== this.lastCamera[k]) cameraMoved = true;
    this.lastCamera.set(cam);
    const still = !cameraMoved && !moves.length && v.version === this.lastVersion;
    this.lastVersion = v.version;
    const nl = Math.min(MAX_LIGHTS, lights.length);
    const b = new ArrayBuffer(FRAME_BYTES + 4 + nl * LIGHT_BYTES + 4 + moves.length * 68);
    const dv = new DataView(b);
    const f = new Float32Array(b, 0, FRAME_BYTES / 4);
    f.set(cam, 0);
    // the field of view WebGL draws with (zoom included), so both renderers show the same picture
    f[16] = THREE.MathUtils.degToRad(camera.getEffectiveFOV());
    f[17] = camera.near;
    f[18] = camera.far;
    f[19] = v.exposure;
    const bg = world.background;
    if (bg) f.set([bg.r, bg.g, bg.b], 20);
    dv.setUint32(23 * 4, bg ? 1 : 0, true);
    f[24] = world.envIntensity;
    if (world.sun) {
      const d = world.sun.direction.clone().normalize();
      f.set([d.x, d.y, d.z], 25);
      f.set([world.sun.color.r, world.sun.color.g, world.sun.color.b], 28);
    } else f.set([0, 1, 0, 0, 0, 0], 25);
    dv.setUint32(31 * 4, world.fog ? 1 : 0, true);
    if (world.fog) {
      f[32] = world.fog.near;
      f[33] = world.fog.far;
      f.set([world.fog.color.r, world.fog.color.g, world.fog.color.b], 34);
    }
    dv.setUint32(37 * 4, still ? 1 : 0, true);
    let o = FRAME_BYTES;
    dv.setUint32(o, nl, true);
    o += 4;
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    for (const l of lights.slice(0, nl)) {
      l.getWorldPosition(p);
      const k = l.intensity, spot = l instanceof THREE.SpotLight;
      const L = new Float32Array(b, o, 12);
      L.set([p.x, p.y, p.z, 0.12, l.color.r * k, l.color.g * k, l.color.b * k, spot ? 1 : 0]);
      if (spot) {
        const d = l.target.getWorldPosition(t).sub(p).normalize();
        L.set([d.x, d.y, d.z, Math.cos(l.angle)], 8);
      }
      o += LIGHT_BYTES;
    }
    dv.setUint32(o, moves.length, true);
    o += 4;
    for (const i of moves) {
      dv.setUint32(o, i, true);
      new Float32Array(b, o + 4, 16).set(rows[i].m.elements);
      o += 68;
    }
    this.send(NATIVE_MSG.frame, b);
  }

  /* ---------------- geometry ---------------- */

  private meshFor(g: THREE.BufferGeometry, flat: boolean, until: number): Sent | null {
    const pa = g.attributes.position;
    const version = `${ageOf(pa)}|${ageOf(g.index)}|${ageOf(g.attributes.normal)}|${ageOf(g.attributes.uv)}|${pa.count}`;
    let k = this.geo.get(g);
    if (!k) this.geo.set(g, (k = {}));
    const had = flat ? k.flat : k.smooth;
    const live = !!had && this.live.has(had.id);
    if (had && live && had.version === version) return had;
    if (performance.now() > until) return live ? had! : null;
    if (had) this.free(had);
    const made = this.encode(g, flat);
    if (!made) return null;
    const sent: Sent = { id: this.nextMesh++, version, triangles: made.triangles, used: this.frameNo };
    const dv = new DataView(made.data);
    dv.setUint32(0, sent.id, true);
    this.send(NATIVE_MSG.mesh, made.data);
    this.live.set(sent.id, sent);
    if (flat) k.flat = sent;
    else k.smooth = sent;
    return sent;
  }

  /** id, vertex count, index count, positions, normals, texture coordinates, indices */
  private encode(g: THREE.BufferGeometry, flat: boolean): { data: ArrayBuffer; triangles: number } | null {
    const pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv, index = g.index;
    const corners = index ? index.count : pa.count;
    const triangles = Math.floor(corners / 3);
    if (!triangles) return null;
    const faceted = flat || !na;
    const nv = faceted ? triangles * 3 : pa.count;
    const ni = faceted ? 0 : index ? triangles * 3 : 0;
    const data = new ArrayBuffer(12 + nv * 32 + ni * 4);
    const head = new DataView(data);
    head.setUint32(4, nv, true);
    head.setUint32(8, ni, true);
    const pos = new Float32Array(data, 12, nv * 3);
    const nrm = new Float32Array(data, 12 + nv * 12, nv * 3);
    const uv = new Float32Array(data, 12 + nv * 24, nv * 2);
    if (faceted) {
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
      const at = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
      for (let t = 0; t < triangles; t++) {
        const i0 = at(t, 0), i1 = at(t, 1), i2 = at(t, 2);
        a.fromBufferAttribute(pa, i0);
        b.fromBufferAttribute(pa, i1);
        c.fromBufferAttribute(pa, i2);
        n.subVectors(b, a).cross(e.subVectors(c, a)).normalize();
        const o = t * 9;
        a.toArray(pos, o);
        b.toArray(pos, o + 3);
        c.toArray(pos, o + 6);
        for (let k = 0; k < 3; k++) n.toArray(nrm, o + k * 3);
        if (ua)
          [i0, i1, i2].forEach((i, k) => {
            uv[t * 6 + k * 2] = ua.getX(i);
            uv[t * 6 + k * 2 + 1] = ua.getY(i);
          });
      }
    } else {
      for (let i = 0; i < nv; i++) {
        pos[i * 3] = pa.getX(i);
        pos[i * 3 + 1] = pa.getY(i);
        pos[i * 3 + 2] = pa.getZ(i);
        nrm[i * 3] = na.getX(i);
        nrm[i * 3 + 1] = na.getY(i);
        nrm[i * 3 + 2] = na.getZ(i);
        if (ua) {
          uv[i * 2] = ua.getX(i);
          uv[i * 2 + 1] = ua.getY(i);
        }
      }
      if (ni) {
        const idx = new Uint32Array(data, 12 + nv * 32, ni);
        for (let i = 0; i < ni; i++) idx[i] = index!.getX(i);
      }
    }
    return { data, triangles };
  }

  private free(s: Sent) {
    if (!this.live.delete(s.id)) return;
    const b = new ArrayBuffer(4);
    new DataView(b).setUint32(0, s.id, true);
    this.send(NATIVE_MSG.meshFree, b);
  }

  /** geometry that hasn't been drawn for a while goes, so spark-rt's memory doesn't only grow */
  private forget() {
    if (this.frameNo % 120) return;
    for (const s of [...this.live.values()]) if (this.frameNo - s.used > FORGET_AFTER) this.free(s);
    // a geometry that comes back is sent again (meshFor only trusts ids that are still live)
  }

  /* ---------------- materials, pictures, sky ---------------- */

  /** four float4 a material, as in the WebGL path tracer */
  private materials(list: SparkMaterial[]) {
    const d = new Float32Array(Math.max(1, list.length) * 16);
    const layers = new Map<string, number>();
    const pixels: Uint8ClampedArray[] = [];
    list.forEach((m, i) => {
      const o = i * 16;
      const k = m.color ?? new THREE.Color(0.8, 0.8, 0.8);
      const paint = m.userData?.painted;
      let layer = -1;
      if (paint) {
        layer = layers.get(paint.key) ?? -1;
        if (layer < 0 && pixels.length < MAX_MAPS) {
          layer = pixels.length;
          layers.set(paint.key, layer);
          pixels.push(paint.pixels);
        }
      }
      const e = m.emissive, p = m.emissiveIntensity ?? 0;
      d.set([k.r, k.g, k.b, m.metalness ?? 0], o);
      d.set([e ? e.r * p : 0, e ? e.g * p : 0, e ? e.b * p : 0, m.roughness ?? 0.8], o + 4);
      d.set([m.transmission ?? 0, m.ior ?? 1.5, layer, m.transparent ? m.opacity : 1], o + 8);
      const rep = m.userData?.repeat ?? [1, 1];
      d.set([m.clearcoat ?? 0, m.bumpMap ? m.bumpScale / 3 : 0, rep[0], rep[1]], o + 12);
    });
    const key = [...layers.keys()].join("\n");
    if (key !== this.mapKey) {
      this.mapKey = key;
      const size = TEXTURE_SIZE, n = pixels.length;
      const b = new ArrayBuffer(8 + n * size * size * 4);
      const dv = new DataView(b);
      dv.setUint32(0, n, true);
      dv.setUint32(4, size, true);
      pixels.forEach((x, i) => new Uint8Array(b, 8 + i * size * size * 4, size * size * 4).set(x));
      this.send(NATIVE_MSG.textures, b);
    }
    const same = d.length === this.materialData.length && d.every((x, i) => x === this.materialData[i]);
    if (same) return;
    this.materialData = d;
    const b = new ArrayBuffer(4 + d.byteLength);
    new DataView(b).setUint32(0, list.length, true);
    new Float32Array(b, 4).set(d);
    this.send(NATIVE_MSG.materials, b);
  }

  private sky(t: THREE.Texture) {
    this.env = t;
    const img = (t as THREE.DataTexture).image as { data?: ArrayLike<number>; width: number; height: number } | undefined;
    if (!img?.data || !img.width || !img.height || img.data.length < img.width * img.height * 4) return;
    const b = new ArrayBuffer(8 + img.width * img.height * 16);
    const dv = new DataView(b);
    dv.setUint32(0, img.width, true);
    dv.setUint32(4, img.height, true);
    const n = img.width * img.height * 4;
    const src = img.data instanceof Float32Array ? img.data.subarray(0, n) : Float32Array.from(img.data as ArrayLike<number>).subarray(0, n);
    new Float32Array(b, 8, n).set(src);
    this.send(NATIVE_MSG.env, b);
  }

  /* ---------------- the handles on top ---------------- */

  private overlay(roots: THREE.Object3D[]) {
    const tris: number[] = [], lines: number[] = [];
    const tc: number[] = [], lc: number[] = [];
    const p = new THREE.Vector3();
    const colorOf = (m: THREE.Material & { color?: THREE.Color; opacity: number }) => {
      const c = m.color ?? new THREE.Color(1, 1, 1);
      const h = c.getHex(THREE.SRGBColorSpace);
      const a = Math.round(Math.min(1, Math.max(0, m.opacity ?? 1)) * 255);
      // R, G, B, A bytes in memory order
      return ((h >> 16) & 255) | (((h >> 8) & 255) << 8) | ((h & 255) << 16) | (a << 24);
    };
    const visit = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const any = o as THREE.Mesh | THREE.Line;
      const material = (Array.isArray(any.material) ? any.material[0] : any.material) as (THREE.Material & { color?: THREE.Color }) | undefined;
      const g = any.geometry as THREE.BufferGeometry | undefined;
      if (material && material.visible !== false && material.opacity > 0.01 && g?.attributes.position) {
        const pa = g.attributes.position, index = g.index;
        const count = index ? index.count : pa.count;
        const at = (i: number) => (index ? index.getX(i) : i);
        const put = (into: number[], colors: number[], i: number, col: number) => {
          p.fromBufferAttribute(pa, at(i)).applyMatrix4(o.matrixWorld);
          into.push(p.x, p.y, p.z);
          colors.push(col);
        };
        const col = colorOf(material as THREE.Material & { opacity: number });
        if (o instanceof THREE.Mesh) {
          for (let i = 0; i + 2 < count; i += 3) for (let k = 0; k < 3; k++) put(tris, tc, i + k, col);
        } else if (o instanceof THREE.LineSegments) {
          for (let i = 0; i + 1 < count; i += 2) {
            put(lines, lc, i, col);
            put(lines, lc, i + 1, col);
          }
        } else if (o instanceof THREE.Line) {
          for (let i = 0; i + 1 < count; i++) {
            put(lines, lc, i, col);
            put(lines, lc, i + 1, col);
          }
          if (o instanceof THREE.LineLoop && count > 2) {
            put(lines, lc, count - 1, col);
            put(lines, lc, 0, col);
          }
        }
      }
      o.children.forEach(visit);
    };
    for (const r of roots) visit(r);
    const nt = tc.length, nl = lc.length;
    // the same handles in the same place are not sent again
    let h = 2166136261;
    for (const x of tris) h = Math.imul(h ^ Math.round(x * 4096), 16777619);
    for (const x of lines) h = Math.imul(h ^ Math.round(x * 4096), 16777619);
    for (const x of tc) h = Math.imul(h ^ x, 16777619);
    for (const x of lc) h = Math.imul(h ^ x, 16777619);
    const key = `${nt}.${nl}.${h >>> 0}`;
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    const b = new ArrayBuffer(8 + (nt + nl) * 16);
    const dv = new DataView(b);
    dv.setUint32(0, nt, true);
    dv.setUint32(4, nl, true);
    const write = (pos: number[], colors: number[], from: number) => {
      for (let i = 0; i < colors.length; i++) {
        const o = 8 + (from + i) * 16;
        dv.setFloat32(o, pos[i * 3], true);
        dv.setFloat32(o + 4, pos[i * 3 + 1], true);
        dv.setFloat32(o + 8, pos[i * 3 + 2], true);
        dv.setUint32(o + 12, colors[i] >>> 0, true);
      }
    };
    write(tris, tc, 0);
    write(lines, lc, nt);
    this.send(NATIVE_MSG.overlay, b);
  }
}
