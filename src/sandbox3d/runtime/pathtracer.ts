/* Real-time path tracing in WebGL2. Everything per pixel (rays, shading, denoising) runs on the
   graphics card. Each geometry gets a tree of its own once; a small tree over the objects is made
   anew whenever something moves, so moving things cost next to nothing. */

import * as THREE from "three";
import { buildBvh } from "./bvh";
import { TEXTURE_SIZE, type SparkMaterial } from "./materials";
import { COMPOSE, MAX_LIGHTS, PRESENT, RAW, RESOLVE, TEMPORAL, TRACE, VERTEX, WAVELET } from "./shaders";

const MAX_MAPS = 32;
const TEXELS = 4;
/** milliseconds of graphics card time per frame: while things move (v7.8: ~200 FPS, fewer pixels
    if it must), and while the picture settles (more rays per pixel instead) */
const BUDGET = 5, BUDGET_STILL = 14;
/** once the camera stops, the resolution the picture settles at: full if a frame fits in this */
const STILL_FRAME = 33;
/** rays per pixel per frame, at most, while the camera is still */
const MAX_SPP = 16;
/** the shader's links can't count further */
const MAX_TRIANGLES = 2_000_000;

export interface TraceWorld {
  env: THREE.Texture;
  envIntensity: number;
  background: THREE.Color | null;
  sun: { direction: THREE.Vector3; color: THREE.Color } | null;
  fog: { color: THREE.Color; near: number; far: number } | null;
}

/** one geometry, ready for the shader */
interface Chunk {
  nodes: Float32Array;
  root: number;
  pos: Float32Array;
  normal: Float32Array;
  triangles: number;
  box: THREE.Box3;
  /** where it is in the textures */
  nodeAt: number;
  triAt: number;
}
interface Instance {
  chunk: Chunk;
  id: number;
  material: number;
  solid: boolean;
  now: THREE.Matrix4;
  was: THREE.Matrix4;
}
export interface TraceOptions {
  width: number;
  height: number;
  bounces: number;
  rays: number;
  /** where a still picture is finished */
  samples: number;
  /** every pixel, however long it takes */
  full?: boolean;
}

const u = (value: unknown): { value: any } => ({ value });
const halton = (i: number, b: number) => {
  let f = 1, r = 0;
  for (; i > 0; i = Math.floor(i / b)) r += (f /= b) * (i % b);
  return r;
};

const dataOf = (t: THREE.DataTexture) => t.image.data as unknown as Float32Array;
/** room for `floats` numbers; keeps the texture if it's big enough */
function roomy(t: THREE.DataTexture | null, width: number, floats: number): THREE.DataTexture {
  if (t && dataOf(t).length >= floats) return t;
  t?.dispose();
  const rows = Math.max(1, Math.ceil((floats * 1.25) / (width * 4)));
  const made = new THREE.DataTexture(new Float32Array(width * rows * 4), width, rows, THREE.RGBAFormat, THREE.FloatType);
  made.needsUpdate = true;
  return made;
}

const HALF = THREE.HalfFloatType, FLOAT = THREE.FloatType;
function target(types: THREE.TextureDataType[], linear = false): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(4, 4, { count: types.length, depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: HALF });
  t.textures.forEach((x, i) => {
    x.type = types[i];
    if (linear) x.minFilter = x.magFilter = THREE.LinearFilter;
  });
  return t;
}

export class PathTracer {
  /** rays per pixel since the picture last changed */
  samples = 0;
  triangles = 0;
  /** the shaders are compiled */
  compiled = false;
  /** how much of the full resolution is traced */
  scale = 0.75;
  /** milliseconds on the graphics card, last time it was measured */
  ms = 0;
  /** rays per pixel in each frame while the picture settles (v7.8: grows to fill the budget) */
  spp = 1;

  private quad = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)));
  private flat = new THREE.OrthographicCamera();
  /* each pair: this frame's, the last one's */
  private g = [0, 1].map(() => target([HALF, FLOAT, HALF, HALF]));
  private t = [0, 1].map(() => target([HALF, HALF]));
  private h = [0, 1].map(() => target([HALF], true));
  private r = [0, 1].map(() => target([FLOAT], true));
  private w = [0, 1].map(() => target([HALF]));
  private c = target([HALF], true);
  private m: Record<"trace" | "temporal" | "wavelet" | "compose" | "resolve" | "raw" | "present", THREE.ShaderMaterial>;

  private size = new THREE.Vector2(4, 4);
  private count = 0;
  private stillFor = 0;
  private fresh = true;
  private changed = true;
  private moved = false;
  private viewProj = new THREE.Matrix4();
  private prevViewProj = new THREE.Matrix4();
  private prevCam = new THREE.Vector3();

  private chunks = new Map<string, Chunk>();
  private keys = new WeakMap<THREE.BufferGeometry, { key: string; version: string }>();
  private placed = new Set<Chunk>();
  private nodeEnd = 0;
  private triEnd = 0;
  private ids = new WeakMap<THREE.Object3D, number>();
  private nextId = 1;
  private was = new Map<THREE.Object3D, THREE.Matrix4>();
  private instances: Instance[] = [];
  private nodes: THREE.DataTexture | null = null;
  private pos: THREE.DataTexture | null = null;
  private normal: THREE.DataTexture | null = null;
  private top: THREE.DataTexture | null = null;
  private table: THREE.DataTexture | null = null;
  private maps: THREE.DataArrayTexture | null = null;
  private mapKey = "?";

  private timer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }; query: WebGLQuery; pixels: number } | null = null;
  private cost = 0;
  private last = 0;

  constructor(private renderer: THREE.WebGLRenderer) {
    const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const four = () => u(Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()));
    const none = (...names: string[]) => Object.fromEntries(names.map((n) => [n, u(null)]));
    this.m = {
      trace: pass(TRACE, {
        ...none("nodes", "triPos", "triNormal", "top", "materials", "maps", "env"),
        instances: u(0), topRoot: u(0), envIntensity: u(1), background: u(new THREE.Color()), plainBackground: u(false),
        sunDir: u(new THREE.Vector3(0, 1, 0)), sunColor: u(new THREE.Color(0, 0, 0)), sunSize: u(0.03),
        lightCount: u(0), lightPos: four(), lightColor: four(), lightDir: four(),
        camWorld: u(new THREE.Matrix4()), camInvProj: u(new THREE.Matrix4()), viewProj: u(this.viewProj), prevViewProj: u(this.prevViewProj), prevCam: u(this.prevCam),
        resolution: u(new THREE.Vector2()), jitter: u(new THREE.Vector2()), frame: u(0), bounces: u(4), rays: u(1), fog: u(new THREE.Vector4()), fogColor: u(new THREE.Color()),
      }),
      temporal: pass(TEMPORAL, { ...none("light", "guide", "albedo", "motion", "prevLight", "prevMoments", "prevGuide"), longest: u(32), still: u(false) }),
      wavelet: pass(WAVELET, { ...none("light", "moments", "guide"), reach: u(1), first: u(true) }),
      compose: pass(COMPOSE, none("light", "albedo")),
      resolve: pass(RESOLVE, { ...none("color", "guide", "motion", "history"), resolution: u(this.size), jitter: u(new THREE.Vector2()), blend: u(0.1), fresh: u(true), still: u(false) }),
      raw: pass(RAW, { ...none("light", "albedo", "history"), blend: u(1) }),
      present: new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: PRESENT, depthTest: false, depthWrite: false, uniforms: { ...none("map", "raw"), settled: u(0), resolution: u(new THREE.Vector2()) } }),
    };
    this.quad.frustumCulled = false;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const query = ext && gl.createQuery();
    if (query) this.timer = { ext, query, pixels: 0 };
    void this.compile();
  }

  /** compile next to the picture, not in its way */
  private async compile() {
    const into: [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null][] = [
      [this.m.trace, this.g[0]],
      [this.m.temporal, this.t[0]],
      [this.m.wavelet, this.w[0]],
      [this.m.compose, this.c],
      [this.m.resolve, this.h[0]],
      [this.m.raw, this.r[0]],
      [this.m.present, null],
    ];
    const was = this.renderer.getRenderTarget();
    const all = into.map(([m, t]) => {
      this.renderer.setRenderTarget(t);
      return this.renderer.compileAsync(new THREE.Mesh(this.quad.geometry, m), this.flat);
    });
    this.renderer.setRenderTarget(was);
    await Promise.all(all);
    this.compiled = true;
  }

  /* ---------------- the scene ---------------- */

  private chunk(g: THREE.BufferGeometry, flat: boolean, until: number): Chunk | null {
    const pa = g.attributes.position;
    const age = (x: unknown) => (x as THREE.BufferAttribute | null | undefined)?.version ?? "-";
    const version = `${age(pa)}|${age(g.index)}|${age(g.attributes.normal)}|${pa.count}`;
    let k = this.keys.get(g);
    if (!k || k.version !== version) {
      // geometries that look the same share everything
      let a = 2166136261, b = 5381;
      for (const x of [pa, g.attributes.normal, g.attributes.uv, g.index]) {
        if (!x) continue;
        const n = x.array;
        const bytes = new Uint8Array(n.buffer, n.byteOffset, n.byteLength);
        const words = n.byteOffset % 4 ? bytes : new Uint32Array(n.buffer, n.byteOffset, Math.floor(n.byteLength / 4));
        for (let i = 0; i < words.length; i++) {
          a = Math.imul(a ^ words[i], 16777619);
          b = (Math.imul(b, 33) + words[i]) | 0;
        }
      }
      k = { key: `${a >>> 0}.${b >>> 0}.${pa.count}.${g.index?.count ?? 0}`, version };
      this.keys.set(g, k);
    }
    const key = `${k.key}${flat ? "f" : ""}`;
    const had = this.chunks.get(key);
    if (had) return had;
    if (performance.now() > until) return null;
    const na = flat ? null : g.attributes.normal, ua = g.attributes.uv, index = g.index;
    const n = Math.floor((index?.count ?? pa.count) / 3);
    const boxes = new Float32Array(n * 6), box = new THREE.Box3();
    const p = new THREE.Vector3();
    const corner = (t: number, c: number) => (index ? index.getX(t * 3 + c) : t * 3 + c);
    for (let t = 0; t < n; t++) {
      const o = t * 6;
      boxes.fill(Infinity, o, o + 3);
      boxes.fill(-Infinity, o + 3, o + 6);
      for (let c = 0; c < 3; c++) {
        p.fromBufferAttribute(pa, corner(t, c));
        box.expandByPoint(p);
        for (let j = 0; j < 3; j++) {
          const x = p.getComponent(j);
          if (x < boxes[o + j]) boxes[o + j] = x;
          if (x > boxes[o + 3 + j]) boxes[o + 3 + j] = x;
        }
      }
    }
    const tree = buildBvh(boxes, n, 4);
    const pos = new Float32Array(n * 12), normal = new Float32Array(n * 12);
    const v = [0, 1, 2].map(() => new THREE.Vector3()), e = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const t = tree.order[i], o = i * 12;
      const uv: number[] = [];
      for (let c = 0; c < 3; c++) {
        const at = corner(t, c);
        v[c].fromBufferAttribute(pa, at).toArray(pos, o + c * 4);
        uv.push(ua ? ua.getX(at) : 0, ua ? ua.getY(at) : 0);
        if (na) p.fromBufferAttribute(na, at).toArray(normal, o + c * 4);
      }
      if (!na) {
        e.subVectors(v[2], v[0]);
        p.subVectors(v[1], v[0]).cross(e).normalize();
        for (let c = 0; c < 3; c++) p.toArray(normal, o + c * 4);
      }
      // the texture coordinates fill the gaps
      for (let c = 0; c < 3; c++) {
        pos[o + c * 4 + 3] = uv[c];
        normal[o + c * 4 + 3] = uv[c + 3];
      }
    }
    const made: Chunk = { nodes: tree.nodes, root: tree.root, pos, normal, triangles: n, box, nodeAt: -1, triAt: -1 };
    this.chunks.set(key, made);
    return made;
  }

  /** put geometries that aren't there yet into the textures */
  private place(used: Set<Chunk>) {
    const add = [...used].filter((c) => !this.placed.has(c));
    if (!add.length) return;
    const sum = (f: (c: Chunk) => number, list: Chunk[]) => list.reduce((n, c) => n + f(c), 0);
    const fits = (t: THREE.DataTexture | null, floats: number) => !!t && dataOf(t).length >= floats;
    let list = add;
    if (!fits(this.nodes, this.nodeEnd * 16 + sum((c) => c.nodes.length, add)) || !fits(this.pos, (this.triEnd + sum((c) => c.triangles, add)) * 12)) {
      // start over with what's in use
      list = [...used];
      for (const [k, c] of this.chunks) if (!used.has(c)) this.chunks.delete(k);
      this.placed.clear();
      this.nodeEnd = this.triEnd = 0;
      this.nodes = roomy(this.nodes, 2048, sum((c) => c.nodes.length, list) + 2048);
      const t = sum((c) => c.triangles, list) * 12 + 2048;
      this.pos = roomy(this.pos, 3072, t);
      this.normal = roomy(this.normal, 3072, t);
    }
    const N = dataOf(this.nodes!);
    for (const c of list) {
      c.nodeAt = this.nodeEnd;
      c.triAt = this.triEnd;
      const link = (x: number) => (x >= 0 ? x + c.nodeAt : x - c.triAt * 8);
      const o = c.nodeAt * 16;
      N.set(c.nodes, o);
      for (let i = 0; i < c.nodes.length; i += 16) {
        N[o + i + 3] = link(c.nodes[i + 3]);
        N[o + i + 7] = link(c.nodes[i + 7]);
      }
      dataOf(this.pos!).set(c.pos, c.triAt * 12);
      dataOf(this.normal!).set(c.normal, c.triAt * 12);
      this.nodeEnd += c.nodes.length / 16;
      this.triEnd += c.triangles;
      this.placed.add(c);
    }
    for (const t of [this.nodes!, this.pos!, this.normal!]) t.needsUpdate = true;
    const x = this.m.trace.uniforms;
    x.nodes.value = this.nodes;
    x.triPos.value = this.pos;
    x.triNormal.value = this.normal;
  }

  /** collect what the scene looks like right now; false while new geometry is being prepared */
  update(scene: THREE.Scene, world: TraceWorld, hidden: (o: THREE.Object3D) => boolean, changed: boolean, hurry = false): boolean {
    // once more after the last change, so nothing seems to keep moving
    if (!changed && !this.moved) return true;
    scene.updateMatrixWorld(true);
    const until = hurry ? Infinity : performance.now() + 10;
    const meshes: THREE.Mesh[] = [];
    const lights: (THREE.PointLight | THREE.SpotLight)[] = [];
    const visit = (o: THREE.Object3D) => {
      if (!o.visible || hidden(o)) return;
      if (o instanceof THREE.Mesh && o.geometry?.attributes.position?.count >= 3) meshes.push(o);
      if ((o instanceof THREE.PointLight || o instanceof THREE.SpotLight) && o.intensity > 0) lights.push(o);
      o.children.forEach(visit);
    };
    visit(scene);

    const mats = new Map<THREE.Material, number>();
    const used = new Set<Chunk>();
    const was = new Map<THREE.Object3D, THREE.Matrix4>();
    let ready = true, moved = false, total = 0;
    this.instances = [];
    for (const m of meshes) {
      const material = (Array.isArray(m.material) ? m.material[0] : m.material) as SparkMaterial;
      const c = this.chunk(m.geometry, !!material.flatShading, until);
      if (!c) {
        ready = false;
        continue;
      }
      if (!c.triangles || Math.abs(m.matrixWorld.determinant()) < 1e-15) continue;
      if (!used.has(c)) {
        if (total + c.triangles > MAX_TRIANGLES) continue;
        total += c.triangles;
        used.add(c);
      }
      if (!mats.has(material)) mats.set(material, mats.size);
      let id = this.ids.get(m);
      if (!id) this.ids.set(m, (id = this.nextId = (this.nextId % 16000) + 1));
      const now = m.matrixWorld.clone(), before = this.was.get(m) ?? now;
      if (!before.equals(now)) moved = true;
      was.set(m, now);
      this.instances.push({ chunk: c, id, material: mats.get(material)!, solid: !((material.transmission ?? 0) >= 0.05 || (material.transparent && material.opacity < 0.99)), now, was: before });
    }
    this.was = was;
    this.moved = moved;
    this.changed ||= changed;
    this.triangles = this.instances.reduce((n, x) => n + x.chunk.triangles, 0);
    this.place(used);
    this.layOut();
    if (changed) {
      this.packMaterials([...mats.keys()]);
      this.light(lights, world);
    }
    return ready;
  }

  /** the tree over all objects */
  private layOut() {
    const n = this.instances.length;
    const boxes = new Float32Array(n * 6), b = new THREE.Box3();
    this.instances.forEach((x, i) => {
      b.copy(x.chunk.box).applyMatrix4(x.now);
      boxes.set([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z], i * 6);
    });
    const tree = buildBvh(boxes, n, 1);
    this.top = roomy(this.top, 8, Math.max(1, n + Math.ceil(tree.nodes.length / 32)) * 32);
    const D = dataOf(this.top);
    const inv = new THREE.Matrix4();
    tree.order.forEach((which, i) => {
      const x = this.instances[which], o = i * 32;
      const a = inv.copy(x.now).invert().elements, w = x.was.elements;
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 4; c++) {
          D[o + r * 4 + c] = a[c * 4 + r];
          D[o + 12 + r * 4 + c] = w[c * 4 + r];
        }
      const root = x.chunk.root;
      D[o + 24] = root >= 0 ? root + x.chunk.nodeAt : root - x.chunk.triAt * 8;
      D[o + 25] = x.material;
      D[o + 26] = x.id;
      D[o + 27] = x.solid ? 1 : 0;
    });
    D.set(tree.nodes, n * 32);
    this.top.needsUpdate = true;
    const t = this.m.trace.uniforms;
    t.top.value = this.top;
    t.instances.value = n;
    t.topRoot.value = tree.root;
  }

  private light(lights: (THREE.PointLight | THREE.SpotLight)[], world: TraceWorld) {
    const x = this.m.trace.uniforms;
    const p = new THREE.Vector3();
    lights.slice(0, MAX_LIGHTS).forEach((l, i) => {
      l.getWorldPosition(p);
      x.lightPos.value[i].set(p.x, p.y, p.z, 0.12);
      const k = l.intensity;
      const spot = l instanceof THREE.SpotLight;
      x.lightColor.value[i].set(l.color.r * k, l.color.g * k, l.color.b * k, spot ? 1 : 0);
      if (spot) {
        const d = l.target.getWorldPosition(new THREE.Vector3()).sub(p).normalize();
        x.lightDir.value[i].set(d.x, d.y, d.z, Math.cos(l.angle));
      }
    });
    x.lightCount.value = Math.min(MAX_LIGHTS, lights.length);
    x.env.value = world.env;
    x.envIntensity.value = world.envIntensity;
    x.plainBackground.value = !!world.background;
    if (world.background) x.background.value.copy(world.background);
    if (world.sun) {
      x.sunDir.value.copy(world.sun.direction).normalize();
      x.sunColor.value.copy(world.sun.color);
    } else x.sunColor.value.setRGB(0, 0, 0);
    x.fog.value.set(world.fog ? 1 : 0, world.fog?.near ?? 0, world.fog?.far ?? 1, 0);
    if (world.fog) x.fogColor.value.copy(world.fog.color);
  }

  private packMaterials(list: THREE.Material[]) {
    this.table = roomy(this.table, TEXELS, Math.max(1, list.length) * TEXELS * 4);
    const d = dataOf(this.table);
    const layers = new Map<string, number>();
    const pixels: Uint8ClampedArray[] = [];
    list.forEach((raw, i) => {
      const m = raw as SparkMaterial;
      const o = i * TEXELS * 4;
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
    this.table.needsUpdate = true;
    this.m.trace.uniforms.materials.value = this.table;
    const key = [...layers.keys()].join("\n");
    if (key === this.mapKey) return;
    this.mapKey = key;
    this.maps?.dispose();
    const n = Math.max(1, pixels.length);
    const size = pixels.length ? TEXTURE_SIZE : 1;
    const all = new Uint8Array(size * size * 4 * n);
    pixels.forEach((x, i) => all.set(x, i * size * size * 4));
    this.maps = new THREE.DataArrayTexture(all, size, size, n);
    this.maps.format = THREE.RGBAFormat;
    this.maps.wrapS = this.maps.wrapT = THREE.RepeatWrapping;
    this.maps.minFilter = THREE.LinearMipmapLinearFilter;
    this.maps.magFilter = THREE.LinearFilter;
    this.maps.generateMipmaps = true;
    this.maps.needsUpdate = true;
    this.m.trace.uniforms.maps.value = this.maps;
  }

  /* ---------------- drawing ---------------- */

  private pass(m: THREE.ShaderMaterial, into: THREE.WebGLRenderTarget | null, values: Record<string, unknown> = {}) {
    for (const [k, v] of Object.entries(values)) m.uniforms[k].value = v;
    this.quad.material = m;
    this.renderer.setRenderTarget(into);
    this.renderer.render(this.quad, this.flat);
  }

  /** how long the graphics card needs decides how many pixels it gets */
  private adapt(still: boolean) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const t = this.timer;
    const now = performance.now(), gap = now - this.last;
    this.last = now;
    let ms = 0, pixels = this.g[1].width * this.g[1].height;
    if (t?.pixels && gl.getQueryParameter(t.query, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(t.ext.GPU_DISJOINT_EXT)) ms = (gl.getQueryParameter(t.query, gl.QUERY_RESULT) as number) / 1e6;
      pixels = t.pixels;
      t.pixels = 0;
    }
    // without a timer, slow frames tell
    if (!t && gap < 500) ms = gap > 22 ? gap : 8;
    if (!ms) return;
    this.ms = ms;
    this.cost = this.cost ? this.cost + (ms / pixels - this.cost) * 0.25 : ms / pixels;
    const full = this.size.x * this.size.y;
    if (still) {
      // the resolution stays put (see render); time to spare goes into more rays in each frame
      this.spp = Math.max(1, Math.min(MAX_SPP, Math.floor(BUDGET_STILL / (this.cost * full * this.scale * this.scale))));
      return;
    }
    this.spp = 1;
    const want = Math.min(1, Math.max(0.35, Math.sqrt(BUDGET / (this.cost * full))));
    // small steps would only make it shimmer
    if (Math.abs(want - this.scale) > 0.08 || (want === 1 && this.scale > 0.9)) this.scale = want;
  }

  /** trace, denoise and show one frame */
  render(camera: THREE.PerspectiveCamera, o: TraceOptions) {
    const r = this.renderer;
    const was = { target: r.getRenderTarget(), clear: r.autoClear };
    r.autoClear = false;
    camera.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const steady = vp.elements.every((x, i) => Math.abs(x - this.prevViewProj.elements[i]) < 2e-5);
    const resized = this.size.x !== o.width || this.size.y !== o.height;
    this.size.set(o.width, o.height);
    if (resized) for (const x of this.h) x.setSize(o.width, o.height);
    const still = steady && !this.changed && !this.moved && !this.fresh && !resized;
    if (still) this.stillFor++;
    else this.samples = this.stillFor = 0;
    // just stopped: settle at the best resolution the graphics card can keep up with, and stay there,
    // so the finished picture is never the reduced one used while moving
    if (still && this.stillFor === 1 && !o.full) this.scale = this.cost ? Math.min(1, Math.max(0.35, Math.sqrt(STILL_FRAME / (this.cost * this.size.x * this.size.y)))) : 1;
    // still: as many rays a frame as the graphics card has time for; moving: one, at a lower resolution if need be
    const rays = o.full || !still ? o.rays : Math.max(o.rays, Math.min(this.spp, o.samples - this.samples));
    if (this.samples < o.samples) this.trace(camera, vp, { ...o, rays }, still, resized);
    this.changed = false;
    r.setRenderTarget(was.target);
    this.present();
    r.autoClear = was.clear;
  }

  private trace(camera: THREE.PerspectiveCamera, vp: THREE.Matrix4, o: TraceOptions, still: boolean, resized: boolean) {
    const scale = o.full ? 1 : this.scale;
    const w = Math.max(2, Math.round(this.size.x * scale)), h = Math.max(2, Math.round(this.size.y * scale));
    const [g, gp] = this.g, [t, tp] = this.t, [w0, w1] = this.w, [a, ap] = this.h, [ra, rb] = this.r;
    const differs = (x: THREE.WebGLRenderTarget) => x.width !== w || x.height !== h;
    // the last frame may have another size: it's looked up by place, not by pixel
    for (const x of [g, t, w0, w1, this.c]) if (differs(x)) x.setSize(w, h);
    if (differs(ra) || differs(rb)) {
      ra.setSize(w, h);
      rb.setSize(w, h);
      this.samples = 0;
    }
    this.count++;
    if (this.fresh) {
      this.prevViewProj.copy(vp);
      this.prevCam.setFromMatrixPosition(camera.matrixWorld);
    }
    this.viewProj.copy(vp);
    const { m } = this, x = m.trace.uniforms, turn = (this.count % 1024) + 1;
    x.camWorld.value.copy(camera.matrixWorld);
    x.camInvProj.value.copy(camera.projectionMatrixInverse);
    x.resolution.value.set(w, h);
    x.jitter.value.set(halton(turn, 2) - 0.5, halton(turn, 3) - 0.5);
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const timer = this.timer && !this.timer.pixels && !o.full ? this.timer : null;
    if (timer) gl.beginQuery(timer.ext.TIME_ELAPSED_EXT, timer.query);
    this.pass(m.trace, g, { frame: this.count, bounces: o.bounces, rays: o.rays });

    const [light, guide, albedo, motion] = g.textures;
    const longest = this.fresh ? 1 : still ? 256 : this.changed || this.moved ? 14 : 28;
    this.pass(m.temporal, t, { light, guide, albedo, motion, prevLight: tp.textures[0], prevMoments: tp.textures[1], prevGuide: gp.textures[1], longest, still });
    let from = t.textures[0];
    [w0, w1, w0].forEach((to, i) => {
      this.pass(m.wavelet, to, { light: from, moments: t.textures[1], guide, reach: 1 << i, first: i === 0 });
      from = to.texture;
    });
    this.pass(m.compose, this.c, { light: from, albedo });
    this.pass(m.resolve, a, { color: this.c.texture, guide, motion, history: ap.texture, jitter: x.jitter.value, blend: still ? Math.max(0.03, 1 / (this.stillFor + 8)) : 0.12, fresh: this.fresh || resized, still });
    this.pass(m.raw, ra, { light, albedo, history: rb.texture, blend: o.rays / (this.samples + o.rays) });
    if (timer) {
      gl.endQuery(timer.ext.TIME_ELAPSED_EXT);
      timer.pixels = w * h * o.rays;
    }

    this.samples += o.rays;
    for (const pair of [this.g, this.t, this.h, this.r]) pair.reverse();
    this.prevViewProj.copy(vp);
    this.prevCam.setFromMatrixPosition(camera.matrixWorld);
    this.fresh = false;
    if (!o.full) this.adapt(still);
  }

  /** the latest picture, on the screen: denoised at first, the plain average once that's clean */
  private present() {
    // the plain average only at full resolution; below it, the denoised picture is the sharper one
    const m = this.m.present, k = this.scale >= 0.99 ? Math.min(1, Math.max(0, (this.samples - 400) / 1000)) : 0;
    this.renderer.getDrawingBufferSize(m.uniforms.resolution.value);
    this.pass(m, null, { map: this.h[1].texture, raw: this.r[1].texture, settled: k * k * (3 - 2 * k) });
  }
}
