/* The sandbox itself: scene, physics, input, script, timeline and drawing. Runs inside the
   sandboxed preview frame; main.ts connects it to the app. */

import * as CANNON from "cannon-es";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { AssetSpec, ControlOp, FrameStatus, LoadArgs, PhysicsSpec, Quality, SceneDoc, SceneObject, StudioView, V3, WorldSpec } from "../types";
import { QUALITY } from "../types";
import { applyValue, buildAsset, geometryFor, place, pose, rest, sampleKeys, SKIES, skyTexture, statsOf, type BuiltAsset } from "./build";
import { startChess } from "./chess";
import { buildMaterial } from "./materials";
import { NativeFeed, type NativeSend } from "./native";
import { PathTracer } from "./pathtracer";
import { runScript, type Script } from "./script";
import { v3 } from "./shapes";

export interface Obj {
  id: string;
  spec: SceneObject;
  node: THREE.Group;
  asset?: BuiltAsset;
  body?: CANNON.Body;
  /** where the body's middle is, seen from the node's origin */
  offset: THREE.Vector3;
  half: THREE.Vector3;
  animation: string | null;
  animTime: number;
  /** keys an agent is holding down for this object */
  keys: Set<string>;
  grounded: boolean;
  heading: number;
  /** made by the script: gone after a reset */
  spawned: boolean;
}

const STEP = 1 / 60;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const round = (x: number) => Math.round(x * 1000) / 1000;
export const r3 = (v: { x: number; y: number; z: number }): V3 => [round(v.x), round(v.y), round(v.z)];

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.05, 2000);
  /** the viewport camera's vertical field of view in degrees: the person's choice (Graphics,
      Camera), the same in WebGL and in the native renderer, which gets it with every frame */
  viewFov = 60;
  readonly orbit: OrbitControls;
  readonly world = new CANNON.World();
  readonly objs = new Map<string, Obj>();
  doc: SceneDoc = { objects: [] };
  assets: Record<string, AssetSpec> = {};
  playing = false;
  time = 0;
  quality: Quality = QUALITY.realtime;
  hud = "";
  selected: string | null = null;
  timeline = { time: 0, playing: false };
  recording = false;
  readonly errors: string[] = [];
  readonly keys = new Set<string>();
  script: Script | null = null;
  emit: (event: string, data?: unknown) => void = () => {};

  private args: LoadArgs | null = null;
  private loaded = "";
  private gizmo: TransformControls;
  private outline: THREE.BoxHelper;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private pmrem: THREE.PMREMGenerator;
  private envs = new Map<string, THREE.Texture>();
  private ground: THREE.Mesh | null = null;
  private tracer: PathTracer | null = null;
  private tracerBroken = false;
  /** goes up whenever something in the scene changes */
  private version = 0;
  private traced = -1;
  private acc = 0;
  private last = performance.now();
  private slow = 16;
  private fps = 60;
  private tracing = false;
  private follow: { id: string; last: THREE.Vector3 } | null = null;
  private down: { x: number; y: number } | null = null;
  private fixedSize: { w: number; h: number } | null = null;
  private contacts: string[] = [];
  private runner: Promise<void> | null = null;
  private goal = 0;
  private keepPlaying = false;
  /** v8: Spark's native renderer (Windows, Direct3D 12 + DXR) draws the picture; WebGL only for pictures and videos */
  private native: NativeFeed | null = null;
  private nativeShown: boolean | null = null;

  /* the Asset Studio has a little stage of its own */
  readonly studio = {
    on: false,
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(40, 1, 0.01, 200),
    spec: null as AssetSpec | null,
    built: null as BuiltAsset | null,
    view: "solid" as StudioView,
    anim: null as string | null,
    time: 0,
    part: null as string | null,
    helper: null as THREE.Object3D | null,
  };
  private studioOrbit: OrbitControls;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private hudEl: HTMLElement
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    const r = this.renderer;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.setPixelRatio(Math.min(2, devicePixelRatio));
    this.pmrem = new THREE.PMREMGenerator(r);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    // 8.0.1: the left button only selects and drags (objects, gizmo handles); the right button
    // looks around from where the camera is (look(), below); the wheel or middle button zooms.
    // No more panning, and nothing orbits with the mouse.
    this.orbit.enablePan = false;
    this.orbit.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: null };
    this.orbit.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.studioOrbit = new OrbitControls(this.studio.camera, canvas);
    this.studioOrbit.enableDamping = true;
    this.studioOrbit.enabled = false;
    // the Asset Studio turns its turntable with either button: there is nothing in it to select
    this.studioOrbit.enablePan = false;
    this.studioOrbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 5;
    this.scene.add(this.sun, this.sun.target);

    this.gizmo = new TransformControls(this.camera, canvas);
    this.gizmo.setSize(0.8);
    this.gizmo.addEventListener("dragging-changed", (e) => {
      this.orbit.enabled = !e.value;
      if (!e.value && this.selected) this.moved(this.selected);
    });
    this.gizmo.addEventListener("objectChange", () => this.touch());
    this.scene.add(this.gizmo.getHelper());
    this.outline = new THREE.BoxHelper(new THREE.Object3D(), 0x2dd4bf);
    this.outline.visible = false;
    this.scene.add(this.outline);

    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
    (this.world.solver as CANNON.GSSolver).iterations = 14;
    this.world.defaultContactMaterial.friction = 0.4;
    this.world.defaultContactMaterial.restitution = 0.25;
    this.world.addEventListener("beginContact", (e: { bodyA?: CANNON.Body; bodyB?: CANNON.Body }) => {
      const a = this.idOf(e.bodyA), b = this.idOf(e.bodyB);
      if (!a || !b) return;
      this.contacts.push(`${a} hit ${b}`);
      if (this.contacts.length > 30) this.contacts.shift();
      this.script?.fire("collision", this.script.handle(a), this.script.handle(b));
    });

    addEventListener("keydown", (e) => {
      if (!this.playing && (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyZ" || e.code === "KeyY")) {
        e.preventDefault();
        this.emit(e.code === "KeyY" || e.shiftKey ? "redo" : "undo");
        return;
      }
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) e.preventDefault();
      if (!e.repeat) {
        this.keys.add(e.code);
        if (this.playing) this.script?.fire("key", e.code);
      }
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());
    canvas.addEventListener("pointerdown", (e) => {
      this.down = { x: e.clientX, y: e.clientY };
      this.lookStart(e);
    });
    canvas.addEventListener("pointermove", (e) => this.lookMove(e));
    canvas.addEventListener("pointercancel", (e) => this.lookEnd(e));
    canvas.addEventListener("lostpointercapture", (e) => this.lookEnd(e));
    canvas.addEventListener("pointerup", (e) => {
      this.lookEnd(e);
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || e.button !== 0) return;
      const b = canvas.getBoundingClientRect();
      this.clickAt((e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height, true);
    });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.setupStudio();
    this.resize();
  }

  /** something changed: the picture has to start over */
  touch() {
    this.version++;
  }

  fail(where: string, e: unknown) {
    const text = `${where}: ${(e as Error)?.message ?? e}`.slice(0, 600);
    if (this.errors[this.errors.length - 1] === text) return;
    this.errors.push(text);
    if (this.errors.length > 30) this.errors.shift();
    this.emit("error", text);
  }

  resize() {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const w = this.fixedSize?.w ?? Math.max(2, Math.round(box.width || 960));
    const h = this.fixedSize?.h ?? Math.max(2, Math.round(box.height || 540));
    this.renderer.setPixelRatio(this.fixedSize ? 1 : Math.min(2, devicePixelRatio));
    this.renderer.setSize(w, h, false);
    for (const c of [this.camera, this.studio.camera]) {
      c.aspect = w / h;
      c.updateProjectionMatrix();
    }
  }
  /** a fixed picture size while recording */
  lockSize(size: { w: number; h: number } | null) {
    this.fixedSize = size;
    this.resize();
  }

  /* ---------------- building the scene ---------------- */

  load(args: LoadArgs): void {
    const key = JSON.stringify(args);
    if (key === this.loaded) return;
    const before = this.doc;
    const beforeAssets = this.assets;
    const first = !this.args;
    const script = this.args?.script;
    this.loaded = key;
    this.args = args;
    this.doc = args.scene && typeof args.scene === "object" ? { ...args.scene, objects: Array.isArray(args.scene.objects) ? args.scene.objects : [] } : { objects: [] };
    this.assets = args.assets ?? {};
    const was = this.playing;
    this.errors.length = 0;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    // small edits don't rebuild the world
    if (!first && this.time === 0 && !this.script && !this.doc.game && !before.game && script === args.script && same(before.world, this.doc.world)) this.change(before.objects, beforeAssets);
    else this.rebuild();
    if (first || JSON.stringify(before.camera) !== JSON.stringify(this.doc.camera)) this.homeCamera();
    if (this.studio.on && this.studio.spec) {
      const now = Object.values(this.assets).find((a) => a.name === this.studio.spec!.name);
      if (now) this.openStudio(now, true);
    }
    if (was) this.play();
  }

  homeCamera() {
    const c = this.doc.camera ?? {};
    this.camera.position.set(...v3(c.position, [7, 5, 9]));
    this.orbit.target.set(...v3(c.target, [0, 0.8, 0]));
    this.camera.fov = this.viewFov;
    this.camera.updateProjectionMatrix();
    this.orbit.update();
    this.touch();
  }

  /** the person's view settings (state/sandbox.ts sends them to every scene) */
  setView(v: { fov?: number }) {
    if (typeof v.fov === "number" && Number.isFinite(v.fov)) this.viewFov = Math.min(110, Math.max(50, v.fov));
    this.camera.fov = this.viewFov;
    this.camera.updateProjectionMatrix();
    this.touch();
  }

  /** only what is different */
  private change(before: SceneObject[], assets: Record<string, AssetSpec>) {
    const old = new Map(before.filter((o) => o?.id).map((o) => [o.id, JSON.stringify(o)]));
    const redone = new Set(Object.keys({ ...assets, ...this.assets }).filter((n) => JSON.stringify(assets[n]) !== JSON.stringify(this.assets[n])));
    const now = new Map(this.doc.objects.filter((o) => o?.id).map((o) => [o.id, o]));
    const selected = this.selected;
    for (const id of old.keys()) {
      const o = now.get(id);
      if (!o || old.get(id) !== JSON.stringify(o) || (o.asset && redone.has(o.asset))) this.remove(id);
      else if (this.objs.has(id)) this.objs.get(id)!.spec = o;
    }
    this.addAll();
    if (selected && this.objs.has(selected)) this.select(selected);
    this.touch();
  }

  /** everything in the file that isn't in the scene yet, parents first */
  private addAll() {
    const rest: SceneObject[] = [];
    for (const s of this.doc.objects.slice(0, 2000)) {
      if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id || this.objs.has(s.id)) continue;
      if (s.parent) rest.push(s);
      else this.tryAdd(s);
    }
    for (let round = 0; round < 6 && rest.length; round++)
      for (const s of rest.splice(0)) {
        if (this.objs.has(s.parent!) || round === 5) this.tryAdd(s);
        else rest.push(s);
      }
  }

  /** back to how the file describes it */
  rebuild() {
    this.playing = false;
    this.time = 0;
    this.acc = 0;
    this.timeline.playing = false;
    this.script?.stop();
    this.script = null;
    this.hud = "";
    this.contacts = [];
    this.follow = null;
    this.keys.clear();
    for (const id of [...this.objs.keys()]) this.remove(id);
    this.buildWorld(this.doc.world ?? {});
    this.addAll();
    if (this.doc.game === "chess") this.start();
    if (this.selected && !this.objs.has(this.selected)) this.select(null);
    else if (this.selected) this.select(this.selected);
    this.touch();
  }

  private tryAdd(s: SceneObject) {
    try {
      this.add(s);
    } catch (e) {
      this.fail(`Object “${s.id}”`, e);
    }
  }

  private buildWorld(w: WorldSpec) {
    const name = w.environment && SKIES[w.environment] ? w.environment : "sky";
    const sky = SKIES[name];
    const tex = skyTexture(name);
    let env = this.envs.get(name);
    if (!env) this.envs.set(name, (env = this.pmrem.fromEquirectangular(tex).texture));
    this.scene.environment = env;
    this.scene.environmentIntensity = w.ambient ?? sky.ambient;
    this.scene.background = w.background ? new THREE.Color(w.background) : name === "studio" ? new THREE.Color("#d9dade") : tex;
    this.scene.backgroundIntensity = 1;
    this.renderer.toneMappingExposure = w.exposure ?? sky.exposure;
    this.scene.fog = w.fog ? new THREE.Fog(w.fog.color ?? "#cfd8e3", w.fog.near ?? 20, w.fog.far ?? 120) : null;
    this.sun.color.set(w.sun?.color ?? sky.sun.color);
    this.sun.intensity = w.sun?.intensity ?? sky.sun.intensity;
    this.sun.userData.dir = new THREE.Vector3(...v3(w.sun?.direction, sky.sun.direction)).normalize();
    this.world.gravity.set(...v3(w.gravity, [0, -9.81, 0]));

    for (const b of [...this.world.bodies]) this.world.removeBody(b);
    if (this.ground) this.scene.remove(this.ground);
    this.ground = null;
    if (w.ground !== false) {
      const g = w.ground ?? {};
      const size = g.size ?? 1200;
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(size / 2, 96).rotateX(-Math.PI / 2),
        buildMaterial({ color: g.color ?? sky.ground, roughness: g.roughness ?? 0.95, texture: g.texture, color2: g.color2, repeat: g.texture ? g.repeat ?? size / 5 : undefined })
      );
      disc.receiveShadow = true;
      this.ground = disc;
      this.scene.add(disc);
      const body = new CANNON.Body({ type: CANNON.Body.STATIC, shape: new CANNON.Plane(), material: new CANNON.Material({ friction: 1, restitution: 1 }) }); // cannon multiplies the two, so each object's own numbers count
      body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
      this.world.addBody(body);
    }
  }

  add(spec: SceneObject, spawned = false): Obj {
    this.remove(spec.id);
    const node = new THREE.Group();
    node.name = spec.id;
    node.userData.id = spec.id;
    let asset: BuiltAsset | undefined;
    if (spec.asset) {
      const def = this.assets[spec.asset];
      if (!def) this.fail(`Object “${spec.id}”`, `there is no asset “${spec.asset}” (assets/${spec.asset}.asset.json)`);
      else {
        asset = buildAsset(def, spec.materials);
        node.add(asset.group);
      }
    } else if (spec.shape) {
      const mesh = new THREE.Mesh(geometryFor(spec.shape, spec.modifiers), buildMaterial(spec.material));
      mesh.castShadow = spec.shadow !== false && !(spec.material?.transmission && spec.material.transmission > 0.3);
      mesh.receiveShadow = true;
      node.add(mesh);
    }
    if (spec.light) {
      const l = spec.light;
      const light = l.kind === "spot" ? new THREE.SpotLight(l.color ?? "#ffffff", l.intensity ?? 60, l.distance ?? 0, ((l.angle ?? 35) * Math.PI) / 180, 0.4) : new THREE.PointLight(l.color ?? "#ffffff", l.intensity ?? 20, l.distance ?? 0);
      light.castShadow = [...this.objs.values()].filter((o) => o.spec.light).length < 3;
      light.shadow.bias = -0.002;
      if (light instanceof THREE.SpotLight) {
        light.target.position.set(0, -1, 0);
        light.add(light.target);
      }
      node.add(light);
      if (!spec.shape && !spec.asset) {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 8), buildMaterial({ color: "#000000", emissive: l.color ?? "#ffffff", emissiveIntensity: 4 }));
        bulb.userData.bulb = true;
        node.add(bulb);
      }
    }
    place(node, spec);
    if (spec.visible === false) node.visible = false;
    const parent = spec.parent && spec.parent !== spec.id ? this.objs.get(spec.parent) : undefined;
    (parent?.node ?? this.scene).add(node);
    node.updateMatrixWorld(true);
    const o: Obj = { id: spec.id, spec, node, asset, offset: new THREE.Vector3(), half: new THREE.Vector3(0.5, 0.5, 0.5), animation: spec.animation ?? null, animTime: 0, keys: new Set(), grounded: false, heading: node.rotation.y, spawned };
    this.measure(o);
    this.objs.set(spec.id, o);
    if (!parent && (spec.physics || spec.control)) this.addBody(o);
    this.touch();
    return o;
  }

  private measure(o: Obj) {
    const { position, quaternion } = o.node;
    const p = position.clone(), q = quaternion.clone(), up = o.node.parent;
    o.node.removeFromParent();
    position.set(0, 0, 0);
    quaternion.identity();
    o.node.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(o.node, true);
    position.copy(p);
    quaternion.copy(q);
    up?.add(o.node);
    o.node.updateMatrixWorld(true);
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
    box.getCenter(o.offset);
    box.getSize(o.half).multiplyScalar(0.5);
    o.half.max(new THREE.Vector3(0.01, 0.01, 0.01));
  }

  private addBody(o: Obj) {
    const p: PhysicsSpec = typeof o.spec.physics === "string" ? { type: o.spec.physics } : o.spec.physics ?? { type: o.spec.control === "fly" ? "kinematic" : "dynamic" };
    const type = p.type ?? "dynamic";
    const { half, offset } = o;
    const shape = o.spec.shape;
    const kind = p.shape && p.shape !== "auto" ? p.shape : o.spec.control === "walk" ? "walker" : shape?.kind === "sphere" || shape?.kind === "rock" ? "sphere" : shape?.kind === "cylinder" ? "cylinder" : shape?.kind === "plane" && (shape.hills ?? 0) ? "hills" : "box";
    const mass = type === "dynamic" ? Math.max(0.01, p.mass ?? Math.min(500, Math.max(0.2, half.x * half.y * half.z * 8))) : 0;
    const body = new CANNON.Body({
      mass,
      type: type === "static" ? CANNON.Body.STATIC : type === "kinematic" ? CANNON.Body.KINEMATIC : CANNON.Body.DYNAMIC,
      material: new CANNON.Material({ friction: p.friction ?? 0.4, restitution: p.restitution ?? 0.25 }),
      linearDamping: p.linearDamping ?? 0.02,
      angularDamping: p.angularDamping ?? 0.06,
      fixedRotation: p.fixedRotation ?? (o.spec.control === "walk" || o.spec.control === "drive"),
      allowSleep: !o.spec.control,
      sleepSpeedLimit: 0.12,
      sleepTimeLimit: 0.6,
    });
    if (kind === "sphere") body.addShape(new CANNON.Sphere(Math.max(half.x, half.y, half.z)));
    else if (kind === "walker") {
      const r = Math.min(0.5, half.x, half.z, half.y);
      body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(0, -half.y + r, 0));
      body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(0, half.y - r, 0));
      if (half.y > r * 2) body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(0, 0, 0));
      body.material = new CANNON.Material({ friction: 0, restitution: 0 });
    } else if (kind === "cylinder") body.addShape(new CANNON.Cylinder(half.x, half.x, half.y * 2, 18));
    else if (kind === "hills" && shape?.kind === "plane") {
      const mesh = o.node.children[0] as THREE.Mesh;
      const at = mesh.geometry.attributes.position;
      const n = Math.round(Math.sqrt(at.count));
      const size = [Math.abs(shape.size?.[0] ?? 10) * o.node.scale.x, Math.abs(shape.size?.[1] ?? 10) * o.node.scale.z];
      const data: number[][] = [];
      for (let i = 0; i < n; i++) data.push(Array.from({ length: n }, (_, j) => at.getY((n - 1 - j) * n + i) * o.node.scale.y - offset.y));
      const field = new CANNON.Heightfield(data, { elementSize: size[0] / (n - 1) });
      body.addShape(field, new CANNON.Vec3(-size[0] / 2, 0, size[1] / 2), new CANNON.Quaternion().setFromEuler(-Math.PI / 2, 0, 0));
    } else if (kind === "parts") {
      const inv = new THREE.Matrix4().compose(o.node.position, o.node.quaternion, new THREE.Vector3(1, 1, 1)).invert();
      o.node.traverse((x) => {
        if (!(x instanceof THREE.Mesh) || x.userData.bulb || body.shapes.length > 60) return;
        x.geometry.computeBoundingBox();
        const b = (x.geometry.boundingBox as THREE.Box3).clone().applyMatrix4(x.matrixWorld.clone().premultiply(inv));
        const c = b.getCenter(new THREE.Vector3()).sub(offset), h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5);
        body.addShape(new CANNON.Box(new CANNON.Vec3(Math.max(0.01, h.x), Math.max(0.01, h.y), Math.max(0.01, h.z))), new CANNON.Vec3(c.x, c.y, c.z));
      });
    } else body.addShape(new CANNON.Box(new CANNON.Vec3(half.x, half.y, half.z)));
    if (o.spec.control === "drive") body.material = new CANNON.Material({ friction: 0, restitution: 0.1 }); // the wheels roll
    o.body = body;
    (body as CANNON.Body & { sparkId?: string }).sparkId = o.id;
    this.toBody(o);
    if (p.velocity) body.velocity.set(...v3(p.velocity, [0, 0, 0]));
    if (p.angularVelocity) body.angularVelocity.set(...v3(p.angularVelocity, [0, 0, 0]));
    this.world.addBody(body);
  }

  private idOf = (b: CANNON.Body | undefined) => (b as (CANNON.Body & { sparkId?: string }) | undefined)?.sparkId ?? null;

  /** node → body */
  toBody(o: Obj) {
    if (!o.body) return;
    const c = o.offset.clone().applyQuaternion(o.node.quaternion).add(o.node.position);
    o.body.position.set(c.x, c.y, c.z);
    o.body.quaternion.set(o.node.quaternion.x, o.node.quaternion.y, o.node.quaternion.z, o.node.quaternion.w);
    o.body.aabbNeedsUpdate = true;
    o.body.wakeUp();
  }
  /** body → node */
  private fromBody(o: Obj) {
    const b = o.body!;
    o.node.quaternion.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    const c = o.offset.clone().applyQuaternion(o.node.quaternion);
    o.node.position.set(b.position.x - c.x, b.position.y - c.y, b.position.z - c.z);
  }

  remove(id: string) {
    const o = this.objs.get(id);
    if (!o) return;
    for (const [k, c] of this.objs) if (c !== o && c.spec.parent === id) this.remove(k);
    if (o.body) this.world.removeBody(o.body);
    o.node.removeFromParent();
    this.objs.delete(id);
    if (this.selected === id) this.select(null);
    this.touch();
  }

  /* ---------------- play ---------------- */

  /** the rules and the script */
  private start() {
    if (this.script) return;
    this.script = runScript(this, this.args?.script ?? "");
    if (this.doc.game === "chess") startChess(this, this.script);
  }

  play() {
    if (this.playing) return;
    const fresh = this.time === 0;
    this.select(null);
    this.start();
    this.playing = true;
    this.last = performance.now();
    if (fresh) {
      for (const o of this.objs.values()) o.body?.wakeUp();
      if (this.doc.camera?.follow) this.setFollow(this.doc.camera.follow);
      this.script?.fire("start");
    }
    this.touch();
  }
  pause() {
    this.playing = false;
    this.touch();
  }
  reset() {
    this.rebuild();
    this.seek(0);
    if (this.doc.camera?.follow) this.homeCamera();
  }

  setFollow(id: string | null) {
    const o = id ? this.objs.get(id) : null;
    this.follow = o ? { id: o.id, last: o.node.getWorldPosition(new THREE.Vector3()) } : null;
  }

  /** move time forward; true when anything happened */
  private advance(dt: number) {
    if (this.timeline.playing) {
      const d = this.doc.timeline?.duration ?? 0;
      let t = this.timeline.time + dt;
      if (t >= d) {
        if (this.doc.timeline?.loop && !this.recording) t %= Math.max(0.01, d);
        else {
          t = d;
          this.timeline.playing = false;
          this.emit("timeline-end");
        }
      }
      this.seek(t);
    }
    // an agent is letting time pass: not twice
    if (!this.playing || this.runner) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step(STEP);
    }
  }

  private step(h: number) {
    this.time += h;
    for (const o of this.objs.values()) if (o.spec.control) this.drive(o, h);
    this.script?.fire("update", h, this.time);
    try {
      this.world.step(h);
    } catch (e) {
      this.fail("Physics", e);
      this.playing = false;
    }
    for (const o of this.objs.values()) {
      if (o.body && o.body.type === CANNON.Body.DYNAMIC) {
        if (o.body.position.y < -80) o.body.sleep();
        this.fromBody(o);
      }
      if (o.animation && o.asset) {
        const a = o.asset.animations.find((x) => x.name === o.animation);
        o.animTime += h;
        if (a) pose(o.asset.parts, a, o.animTime);
      }
    }
    this.script?.after(h);
    if (this.follow) {
      const o = this.objs.get(this.follow.id);
      if (o) {
        const now = o.node.getWorldPosition(new THREE.Vector3());
        const d = now.clone().sub(this.follow.last);
        this.camera.position.add(d);
        this.orbit.target.add(d);
        this.follow.last.copy(now);
      }
    }
  }

  /** keyboard-driven objects */
  private drive(o: Obj, h: number) {
    const b = o.body;
    const first = [...this.objs.values()].find((x) => x.spec.control);
    const mine = this.follow ? this.follow.id === o.id : first === o;
    const held = (...codes: string[]) => codes.some((c) => o.keys.has(c) || (mine && this.keys.has(c)));
    const fwd = (held("KeyW", "ArrowUp") ? 1 : 0) - (held("KeyS", "ArrowDown") ? 1 : 0);
    const side = (held("KeyD", "ArrowRight") ? 1 : 0) - (held("KeyA", "ArrowLeft") ? 1 : 0);
    const jump = held("Space");
    const speed = (o.spec.speed ?? (o.spec.control === "drive" ? 12 : o.spec.control === "fly" ? 10 : 4)) * (held("ShiftLeft", "ShiftRight") ? 1.8 : 1);
    if (o.spec.control === "fly") {
      o.heading -= side * 1.6 * h;
      const pitch = held("KeyQ") ? 0.6 : held("KeyE") ? -0.6 : 0;
      const dir = new THREE.Vector3(Math.sin(o.heading) * -1, pitch, Math.cos(o.heading) * -1);
      o.node.position.addScaledVector(dir, (fwd || pitch ? Math.max(fwd, pitch ? 0.4 : 0) : 0) * speed * h);
      o.node.rotation.set(pitch * 0.5, o.heading, -side * 0.35, "YXZ");
      if (b) this.toBody(o);
      return;
    }
    if (!b) return;
    b.wakeUp();
    // standing on something?
    const from = new CANNON.Vec3(b.position.x, b.position.y, b.position.z);
    const hit = new CANNON.RaycastResult();
    this.world.raycastClosest(from, new CANNON.Vec3(from.x, from.y - o.half.y - 0.12, from.z), { skipBackfaces: true, collisionFilterMask: -1 }, hit);
    o.grounded = hit.hasHit && hit.body !== b ? true : this.restingOnGround(o);
    if (o.spec.control === "drive") {
      const v = new THREE.Vector3(b.velocity.x, 0, b.velocity.z);
      const ahead = new THREE.Vector3(-Math.sin(o.heading), 0, -Math.cos(o.heading));
      let s = v.dot(ahead);
      if (o.grounded) {
        s += fwd * speed * 0.9 * h;
        if (!fwd) s *= 1 - 0.8 * h;
        if (jump) s *= 1 - 4 * h;
        s = Math.max(-speed * 0.4, Math.min(speed, s));
        o.heading -= side * 1.9 * h * Math.max(-1, Math.min(1, s / 4));
      }
      const a2 = new THREE.Vector3(-Math.sin(o.heading), 0, -Math.cos(o.heading));
      b.velocity.x = a2.x * s;
      b.velocity.z = a2.z * s;
      b.quaternion.setFromEuler(0, o.heading, 0);
      b.angularVelocity.set(0, 0, 0);
      const spin = o.asset?.animations.find((a) => a.name === "drive");
      if (spin) {
        o.animation = null;
        o.animTime = (((o.animTime + (s * h) / 2) % spin.duration) + spin.duration) % spin.duration;
        pose(o.asset!.parts, spin, o.animTime);
      }
      return;
    }
    // walking: relative to the camera for you, to the world (W = north, -z) for agents
    const dir = new THREE.Vector3(side, 0, -fwd);
    if (dir.lengthSq() > 0) dir.normalize();
    if (!o.keys.size && mine) {
      const yaw = Math.atan2(this.camera.position.x - this.orbit.target.x, this.camera.position.z - this.orbit.target.z);
      dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    }
    const grip = o.grounded ? 0.25 : 0.06;
    b.velocity.x += (dir.x * speed - b.velocity.x) * grip;
    b.velocity.z += (dir.z * speed - b.velocity.z) * grip;
    if (jump && o.grounded && b.velocity.y < 1) b.velocity.y = 5.4;
    if (dir.lengthSq() > 0) {
      const want = Math.atan2(dir.x, dir.z);
      let d = want - o.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      o.heading += d * Math.min(1, 12 * h);
    }
    b.quaternion.setFromEuler(0, o.heading, 0);
    const names = o.asset?.animations.map((a) => a.name) ?? [];
    const moving = Math.hypot(b.velocity.x, b.velocity.z);
    const want = !o.grounded && names.includes("jump") ? "jump" : moving > 5.5 && names.includes("run") ? "run" : moving > 0.4 && names.includes("walk") ? "walk" : names.includes("idle") ? "idle" : null;
    if (want && o.animation !== want) this.animate(o, want);
  }
  private restingOnGround = (o: Obj) => this.doc.world?.ground !== false && o.body!.position.y - o.half.y < 0.06;

  animate(o: Obj, name: string | null) {
    if (o.asset) rest(o.asset.parts);
    o.animation = name;
    o.animTime = 0;
  }

  /** let time pass right now (an agent playing, even while the panel is hidden) */
  async run(seconds: number) {
    if (!this.runner) this.keepPlaying = this.playing;
    this.play();
    const until = this.time + Math.min(60, Math.max(STEP, seconds));
    this.goal = Math.max(this.goal, until);
    // several agents share the same time: they move at once
    this.runner ??= this.runLoop();
    while (this.underway && this.time < until - STEP / 2) await pause(8);
  }
  private get underway() {
    return !!this.runner;
  }
  private async runLoop() {
    await pause(0);
    const started = performance.now(), t0 = this.time;
    try {
      for (let i = 1; this.playing && this.time < this.goal - STEP / 2; i++) {
        this.step(STEP);
        // on screen it's nicer to watch at normal speed
        const ahead = (this.time - t0) * 1000 - (performance.now() - started);
        if (document.hidden ? i % 120 === 0 : i % 30 === 0 || ahead > 30) await pause(!document.hidden && ahead > 30 ? 20 : 0);
      }
    } finally {
      if (!this.keepPlaying) this.playing = false;
      this.goal = 0;
      this.acc = 0;
      this.last = performance.now();
      this.runner = null;
      this.touch();
    }
  }

  /* ---------------- timeline ---------------- */

  seek(t: number) {
    const tl = this.doc.timeline;
    this.timeline.time = Math.max(0, Math.min(tl?.duration ?? 0, t));
    for (const tr of Array.isArray(tl?.tracks) ? tl!.tracks : []) {
      const v = Array.isArray(tr?.keys) ? sampleKeys(tr.keys, this.timeline.time) : null;
      if (v == null) continue;
      if (tr.target === "camera") {
        if (tr.property === "position" && Array.isArray(v)) this.camera.position.set(v[0], v[1], v[2]);
        else if (tr.property === "target" && Array.isArray(v)) this.orbit.target.set(v[0], v[1], v[2]);
        else if (tr.property === "fov" && typeof v === "number") {
          this.camera.fov = v;
          this.camera.updateProjectionMatrix();
        }
        this.camera.lookAt(this.orbit.target);
        continue;
      }
      const o = this.objs.get(tr.target);
      if (!o) continue;
      applyValue(o.node, tr.property, v);
      if (o.body && (tr.property === "position" || tr.property === "rotation")) this.toBody(o);
    }
    // assets move along with it
    if (!this.playing && tl)
      for (const o of this.objs.values()) {
        const a = o.animation ? o.asset?.animations.find((x) => x.name === o.animation) : null;
        if (a) pose(o.asset!.parts, a, this.timeline.time);
      }
    this.touch();
  }
  playTimeline(on: boolean, from?: number) {
    if (on && (from !== undefined || this.timeline.time >= (this.doc.timeline?.duration ?? 0))) this.seek(from ?? 0);
    this.timeline.playing = on && (this.doc.timeline?.duration ?? 0) > 0;
    this.last = performance.now();
  }

  /* ---------------- picking and moving things ---------------- */

  private hidden = (o: THREE.Object3D) => o === this.gizmo.getHelper() || o === this.outline;

  /* ---------------- the native renderer (v8) ---------------- */

  /** send: how messages reach spark-rt; null goes back to drawing with WebGL */
  setNative(send: NativeSend | null) {
    this.native = send ? new NativeFeed(send) : null;
    this.nativeShown = null;
    this.touch();
  }
  /** spark-rt started over: everything again */
  resetNative() {
    this.native?.reset();
    this.touch();
  }
  private clearCanvas() {
    const r = this.renderer, color = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
    r.setRenderTarget(null);
    r.setClearColor(0x0e0e10, 1);
    r.clear(true, true, false);
    r.setClearColor(color, alpha);
  }
  private syncNative() {
    const v = this.view;
    this.expose();
    if (!this.studio.on && this.outline.visible && this.selected) {
      const o = this.objs.get(this.selected);
      if (o) this.outline.setFromObject(o.node);
    }
    this.native!.sync({
      scene: v.scene,
      camera: v.camera,
      world: this.traceWorld(),
      exposure: this.renderer.toneMappingExposure,
      hidden: (x) => this.hidden(x) || x instanceof THREE.LineSegments,
      overlay: this.studio.on || this.recording ? [] : [this.outline, this.gizmo.getHelper()],
      version: this.version,
    });
  }

  pick(x: number, y: number): { id: string | null; point: V3 | null } {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    const roots: THREE.Object3D[] = [...this.objs.values()].map((o) => o.node).filter((n) => n.parent === this.scene && n.visible);
    if (this.ground) roots.push(this.ground);
    for (const h of ray.intersectObjects(roots, true)) {
      if (h.object.userData.ghost) continue;
      let n: THREE.Object3D | null = h.object;
      while (n && !n.userData.id) n = n.parent;
      return { id: n?.userData.id ?? null, point: r3(h.point) };
    }
    return { id: null, point: null };
  }

  clickAt(x: number, y: number, user: boolean): { id: string | null; point: V3 | null } {
    if (this.studio.on) return { id: null, point: null };
    const hit = this.pick(x, y);
    if (this.playing || this.doc.game) {
      this.script?.fire("click", hit.id ? this.script.handle(hit.id) : null, hit.point);
      this.touch();
    } else if (user && !this.gizmo.dragging) this.select(hit.id);
    return hit;
  }

  select(id: string | null) {
    const o = id ? this.objs.get(id) : null;
    this.selected = o?.id ?? null;
    if (o && !this.doc.game) {
      this.gizmo.attach(o.node);
      this.outline.setFromObject(o.node);
      this.outline.visible = true;
    } else {
      this.gizmo.detach();
      this.outline.visible = false;
    }
    this.touch();
    this.emit("select", this.selected);
  }
  gizmoMode(m: "translate" | "rotate" | "scale") {
    this.gizmo.setMode(m);
  }
  private moved(id: string) {
    const o = this.objs.get(id);
    if (!o) return;
    const deg = (x: number) => Math.round((x * 180) / Math.PI * 10) / 10;
    const { rotation: r, scale: s } = o.node;
    this.toBody(o);
    const at = { position: r3(o.node.position), rotation: [deg(r.x), deg(r.y), deg(r.z)] as V3, scale: s.x === s.y && s.y === s.z ? round(s.x) : r3(s) };
    // the app saves this: when it comes back as a file there's nothing left to do
    const spec = this.doc.objects.find((x) => x?.id === id);
    if (spec) Object.assign(spec, at);
    this.loaded = JSON.stringify(this.args);
    this.emit("moved", { id, ...at });
  }

  /* ---------------- agents ---------------- */

  async control(ops: ControlOp[]): Promise<unknown[]> {
    const out: unknown[] = [];
    for (const op of ops) {
      try {
        out.push(await this.one(op));
      } catch (e) {
        out.push({ error: (e as Error).message });
      }
    }
    this.touch();
    return out;
  }

  private need(id: string): Obj {
    const o = this.objs.get(id);
    if (!o) throw new Error(`There is no object “${id}”. Objects: ${[...this.objs.keys()].slice(0, 40).join(", ")}`);
    return o;
  }

  private async one(op: ControlOp & { id?: string }): Promise<unknown> {
    switch (op.do) {
      case "play":
        this.play();
        return "playing";
      case "pause":
        this.pause();
        return "paused";
      case "reset":
        this.reset();
        return "reset";
      case "step":
        await this.run(Math.min(60, Math.max(0.02, op.seconds || 1)));
        return { time: round(this.time) };
      case "keys": {
        const list = Array.isArray(op.keys) ? op.keys.map(keyCode) : [];
        const first = [...this.objs.values()].find((x) => x.spec.control);
        const o = op.id ? this.need(op.id) : first;
        const sets = [o?.keys, !o || (this.follow ? this.follow.id === o.id : !first || first === o) ? this.keys : null].filter((x) => !!x);
        const before = o ? r3(o.node.position) : null;
        this.play();
        list.forEach((k) => {
          sets.forEach((x) => x.add(k));
          this.script?.fire("key", k, o ? this.script.handle(o.id) : null);
        });
        await this.run(Math.min(30, Math.max(0.05, op.seconds ?? 0.5)));
        list.forEach((k) => sets.forEach((x) => x.delete(k)));
        return o ? { id: o.id, from: before, to: r3(o.node.position), grounded: o.grounded } : "ok";
      }
      case "impulse":
      case "velocity": {
        const o = this.need(op.id);
        if (!o.body) throw new Error(`“${op.id}” has no physics.`);
        const v = v3(op.vector, [0, 0, 0]);
        o.body.wakeUp();
        if (op.do === "impulse") o.body.applyImpulse(new CANNON.Vec3(...v));
        else o.body.velocity.set(...v);
        return "ok";
      }
      case "move": {
        const o = this.need(op.id);
        if (op.position) o.node.position.set(...v3(op.position, [0, 0, 0]));
        if (op.rotation) o.node.rotation.set(...(v3(op.rotation, [0, 0, 0]).map((x) => (x * Math.PI) / 180) as V3));
        this.toBody(o);
        return { id: o.id, position: r3(o.node.position) };
      }
      case "camera":
        if (op.position) this.camera.position.set(...v3(op.position, [7, 5, 9]));
        if (op.target) this.orbit.target.set(...v3(op.target, [0, 0, 0]));
        if (op.follow !== undefined) this.setFollow(op.follow);
        this.orbit.update();
        return { position: r3(this.camera.position), target: r3(this.orbit.target) };
      case "click": {
        this.draw();
        if (!op.id) return this.clickAt(op.x ?? 0.5, op.y ?? 0.5, false);
        this.need(op.id);
        this.start();
        this.script?.fire("click", this.script.handle(op.id), r3(this.need(op.id).node.position));
        return "clicked";
      }
      case "ray": {
        const from = new THREE.Vector3(...v3(op.from, [0, 1, 0])), d = new THREE.Vector3(...v3(op.direction, [0, -1, 0])).normalize();
        return this.raycast(from, d) ?? "nothing";
      }
      case "animate": {
        const o = this.need(op.id);
        const names = o.asset?.animations.map((a) => a.name) ?? [];
        if (!names.includes(op.animation)) throw new Error(`“${op.id}” can do: ${names.join(", ") || "nothing"}.`);
        this.animate(o, op.animation);
        return "ok";
      }
      case "action": {
        this.start();
        const a = this.script?.actions.get(op.name);
        if (!a) throw new Error(`There is no action “${op.name}”. Actions: ${[...(this.script?.actions.keys() ?? [])].join(", ") || "none (define them in scene.js with spark.action)"}`);
        return (await a.run(op.args)) ?? "ok";
      }
      default:
        throw new Error(`Unknown operation “${(op as { do?: string }).do}”.`);
    }
  }

  raycast(from: THREE.Vector3, dir: THREE.Vector3, skip?: string) {
    const ray = new THREE.Raycaster(from, dir);
    this.scene.updateMatrixWorld();
    const roots: THREE.Object3D[] = [...this.objs.values()].filter((o) => o.id !== skip && o.node.parent === this.scene).map((o) => o.node);
    if (this.ground) roots.push(this.ground);
    const h = ray.intersectObjects(roots, true).find((x) => !x.object.userData.ghost);
    if (!h) return null;
    let n: THREE.Object3D | null = h.object;
    while (n && !n.userData.id) n = n.parent;
    return { id: (n?.userData.id as string) ?? "ground", distance: round(h.distance), point: r3(h.point), normal: h.face ? r3(h.face.normal.clone().transformDirection(h.object.matrixWorld)) : null };
  }

  inspect(ids?: string[]) {
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const all = [...this.objs.values()].filter((o) => !ids?.length || ids.includes(o.id));
    const list = all.slice(0, 120).map((o) => {
      const p = o.node.getWorldPosition(new THREE.Vector3());
      const r = o.node.rotation;
      return {
        id: o.id,
        kind: o.spec.asset ? `asset ${o.spec.asset}` : o.spec.shape?.kind ?? (o.spec.light ? `${o.spec.light.kind} light` : "group"),
        position: r3(p),
        rotation: [r.x, r.y, r.z].map((x) => Math.round((x * 180) / Math.PI)),
        size: r3(o.half.clone().multiplyScalar(2)),
        ...(o.body && o.body.type === CANNON.Body.DYNAMIC ? { velocity: r3(o.body.velocity), asleep: o.body.sleepState === CANNON.Body.SLEEPING } : {}),
        ...(o.body ? { physics: o.body.type === CANNON.Body.STATIC ? "static" : o.body.type === CANNON.Body.KINEMATIC ? "kinematic" : "dynamic" } : {}),
        ...(o.spec.control ? { control: o.spec.control, grounded: o.grounded } : {}),
        ...(o.asset?.animations.length ? { animations: o.asset.animations.map((a) => a.name), playing: o.animation } : {}),
        onScreen: view.containsPoint(p),
      };
    });
    return {
      playing: this.playing,
      time: round(this.time),
      camera: { position: r3(this.camera.position), target: r3(this.orbit.target) },
      objects: list,
      ...(all.length > list.length ? { more: all.length - list.length } : {}),
      state: this.script?.snapshot() ?? {},
      actions: [...(this.script?.actions ?? [])].map(([name, a]) => ({ name, what: a.description })),
      turn: this.script?.turn() ?? null,
      over: this.script?.over() ?? null,
      hud: this.hud || undefined,
      collisions: this.contacts.slice(-8),
      errors: this.errors.slice(-6),
    };
  }

  /* ---------------- Asset Studio ---------------- */

  private setupStudio() {
    const s = this.studio;
    s.scene.background = new THREE.Color("#e4e5e8");
    s.scene.environmentIntensity = 0.9;
    const key = new THREE.DirectionalLight("#ffffff", 2.2);
    key.position.set(3, 5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.normalBias = 0.02;
    key.name = "key";
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 64).rotateX(-Math.PI / 2), buildMaterial({ color: "#e4e5e8", roughness: 0.9 }));
    floor.receiveShadow = true;
    s.scene.add(key, floor);
  }

  openStudio(spec: AssetSpec | null, keepView = false) {
    const s = this.studio;
    s.built?.group.removeFromParent();
    s.helper?.removeFromParent();
    s.helper = null;
    s.on = !!spec;
    s.spec = spec;
    s.built = null;
    this.orbit.enabled = !s.on;
    this.studioOrbit.enabled = s.on;
    this.gizmo.detach();
    this.outline.visible = false;
    this.touch();
    if (!spec) return null;
    if (!this.envs.has("studio")) this.envs.set("studio", this.pmrem.fromEquirectangular(skyTexture("studio")).texture);
    s.scene.environment = this.envs.get("studio")!;
    s.built = buildAsset(spec);
    s.scene.add(s.built.group);
    s.built.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(s.built.group, true);
    const size = box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3());
    const mid = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    if (!box.isEmpty()) s.built.group.position.y -= box.min.y;
    const reach = Math.max(size.x, size.y, size.z);
    const key = s.scene.getObjectByName("key") as THREE.DirectionalLight;
    key.position.set(reach * 1.2, reach * 2, reach * 1.6);
    const c = key.shadow.camera;
    c.left = c.bottom = -reach * 1.6;
    c.right = c.top = reach * 1.6;
    c.far = reach * 8;
    c.updateProjectionMatrix();
    if (!keepView) {
      s.camera.position.set(mid.x + reach * 1.15, size.y * 0.5 + reach * 0.7, mid.z + reach * 1.75);
      this.studioOrbit.target.set(mid.x, size.y * 0.5, mid.z);
      s.anim = null;
      s.part = null;
      s.view = "solid";
    }
    this.studioOrbit.update();
    this.studioLook();
    return statsOf(s.built);
  }

  /** how the asset is shown: solid, its mesh, its UVs or its normals; one part picked out */
  studioLook(view = this.studio.view, part = this.studio.part) {
    const s = this.studio;
    s.view = view;
    s.part = part;
    s.helper?.removeFromParent();
    s.helper = null;
    if (!s.built) return;
    const lines = new THREE.Group();
    s.built.group.updateMatrixWorld(true);
    s.built.parts.forEach((o, id) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.userData.plain ??= o.material;
      o.material = view === "uv" ? uvMaterial() : view === "normals" ? NORMALS : view === "wire" ? CLAY : o.userData.plain;
      if (view === "wire" || id === part) {
        const l = new THREE.LineSegments(new THREE.WireframeGeometry(o.geometry), new THREE.LineBasicMaterial({ color: id === part ? 0x0d9488 : 0x30343b, transparent: true, opacity: id === part ? 0.9 : 0.35 }));
        l.matrixAutoUpdate = false;
        l.matrix.copy(o.matrixWorld);
        lines.add(l);
      }
    });
    s.helper = lines;
    s.scene.add(lines);
    this.touch();
  }
  studioAnimate(name: string | null) {
    this.studio.anim = name;
    this.studio.time = 0;
    if (this.studio.built) rest(this.studio.built.parts);
    this.studioLook();
  }

  /* ---------------- drawing ---------------- */

  setQuality(q: Partial<Quality>) {
    const within = (v: number | undefined, d: number, hi: number) => Math.min(hi, Math.max(1, Math.round(v ?? d) || 1));
    this.quality = { mode: q.mode ?? this.quality.mode, rays: within(q.rays, this.quality.rays, 16), samples: within(q.samples, this.quality.samples, 4000), bounces: within(q.bounces, this.quality.bounces, 16) };
    if (this.quality.mode !== "realtime") this.prepareTracer();
    this.traced = -1;
    this.touch();
  }
  get canTrace() {
    return !this.tracerBroken;
  }

  private prepareTracer(): PathTracer | null {
    if (this.tracer || this.tracerBroken) return this.tracer;
    try {
      if (!this.renderer.extensions.has("EXT_color_buffer_float")) throw new Error("this graphics card can't draw to float textures");
      this.renderer.extensions.has("OES_texture_float_linear");
      this.tracer = new PathTracer(this.renderer);
    } catch (e) {
      this.tracerBroken = true;
      this.fail("Ray tracing isn't available", e);
    }
    return this.tracer;
  }

  private traceWorld() {
    if (this.studio.on) {
      const key = this.studio.scene.getObjectByName("key") as THREE.DirectionalLight;
      return { env: skyTexture("studio"), envIntensity: 0.9, background: new THREE.Color("#e4e5e8"), sun: { direction: key.position.clone(), color: key.color.clone().multiplyScalar(key.intensity) }, fog: null };
    }
    const w = this.doc.world ?? {};
    const name = w.environment && SKIES[w.environment] ? w.environment : "sky";
    const f = this.scene.fog as THREE.Fog | null;
    return {
      env: skyTexture(name),
      envIntensity: w.ambient ?? SKIES[name].ambient,
      background: this.scene.background instanceof THREE.Color ? this.scene.background : null,
      sun: this.sun.intensity > 0 ? { direction: this.sun.userData.dir as THREE.Vector3, color: this.sun.color.clone().multiplyScalar(this.sun.intensity) } : null,
      fog: f ? { color: f.color, near: f.near, far: f.far } : null,
    };
  }

  private get view() {
    return this.studio.on ? { scene: this.studio.scene, camera: this.studio.camera } : { scene: this.scene, camera: this.camera };
  }

  /** one path traced frame; false when it isn't ready yet */
  private trace(t: PathTracer, o: { full?: boolean; samples?: number } = {}): boolean {
    if (!t.compiled) return false;
    if (!t.update(this.view.scene, this.traceWorld(), (x) => this.hidden(x) || x instanceof THREE.LineSegments, this.traced !== this.version, o.full)) return false;
    this.traced = this.version;
    const s = this.renderer.getSize(new THREE.Vector2());
    this.expose();
    t.render(this.view.camera, { width: s.x, height: s.y, ...this.quality, ...o });
    if (!this.studio.on && (this.outline.visible || this.gizmo.getHelper().visible)) this.drawHandles();
    return true;
  }

  /** the selection and its handles, on top of the traced picture */
  private drawHandles() {
    const r = this.renderer, { scene, camera } = this, background = scene.background;
    const o = this.selected ? this.objs.get(this.selected) : null;
    if (o && this.outline.visible) this.outline.setFromObject(o.node);
    for (const x of [this.outline, this.gizmo.getHelper()]) x.traverse((c) => c.layers.enable(1));
    scene.background = null;
    r.autoClear = false;
    r.shadowMap.autoUpdate = false;
    camera.layers.set(1);
    r.clearDepth();
    r.render(scene, camera);
    camera.layers.set(0);
    r.shadowMap.autoUpdate = true;
    r.autoClear = true;
    scene.background = background;
  }

  private expose() {
    this.renderer.toneMappingExposure = this.studio.on ? 0.95 : this.doc.world?.exposure ?? SKIES[this.doc.world?.environment ?? "sky"]?.exposure ?? 1;
  }

  /** the fast way */
  draw() {
    this.fitSun();
    if (this.outline.visible && this.selected) {
      const o = this.objs.get(this.selected);
      if (o) this.outline.setFromObject(o.node);
    }
    this.expose();
    this.renderer.render(this.view.scene, this.view.camera);
  }

  /** shadows where you're looking */
  private fitSun() {
    const dir = this.sun.userData.dir as THREE.Vector3 | undefined;
    if (!dir) return;
    const reach = Math.min(60, Math.max(6, this.camera.position.distanceTo(this.orbit.target) * 1.5));
    const c = this.sun.shadow.camera;
    if (Math.abs(c.right - reach) > reach * 0.1) {
      c.left = c.bottom = -reach;
      c.right = c.top = reach;
      c.near = 0.1;
      c.far = reach * 6;
      c.updateProjectionMatrix();
    }
    this.sun.target.position.copy(this.orbit.target);
    this.sun.position.copy(this.orbit.target).addScaledVector(dir, reach * 3);
  }

  frame = () => {
    requestAnimationFrame(this.frame);
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.slow += ((now - this.last) - this.slow) * 0.08;
    this.fps = 1000 / Math.max(1, this.slow);
    this.last = now;
    try {
      this.tick(dt);
      if (this.native) {
        // what the native renderer can't show (the Asset Studio's wireframe, normals and UV views,
        // and videos, which are recorded from this canvas) WebGL draws, and the app shows it
        const nativeDraws = !this.recording && !(this.studio.on && this.studio.view !== "solid");
        if (nativeDraws !== this.nativeShown) {
          this.nativeShown = nativeDraws;
          this.emit("nativeView", nativeDraws);
          // the app's controls over the viewport are cut out of spark-rt's window: what shows through is dark, not an old frame
          if (nativeDraws) this.clearCanvas();
        }
        this.syncNative();
        if (nativeDraws) {
          this.tracing = false;
          return;
        }
      }
      const t = this.quality.mode === "realtime" || (this.studio.on && this.studio.view !== "solid") ? null : this.prepareTracer();
      this.tracing = !!t && this.trace(t);
      if (!this.tracing) this.draw();
    } catch (e) {
      this.fail("Drawing", e);
    }
  };

  private tick(dt: number) {
    if (this.hudEl.textContent !== this.hud) this.hudEl.textContent = this.hud;
    let moving = this.timeline.playing;
    this.advance(dt);
    if (this.playing) {
      const awake = [...this.objs.values()].some((o) => (o.body && o.body.type === CANNON.Body.DYNAMIC && o.body.sleepState !== CANNON.Body.SLEEPING) || (o.animation && o.asset));
      moving ||= awake || !!this.script?.busy();
    }
    const s = this.studio;
    if (s.on && s.built && s.anim) {
      const a = s.built.animations.find((x) => x.name === s.anim);
      s.time += dt;
      if (a) pose(s.built.parts, a, s.time);
      moving = true;
    }
    if (moving) this.touch();
    this.fly(dt);
    const orbit = s.on ? this.studioOrbit : this.orbit;
    if (orbit.enabled && !(this.timeline.playing && !s.on)) orbit.update();
  }

  /** Right-drag (or one finger) looks around from where the camera stands (8.0.1): all the way
      round, up and down to just short of straight up or down. The orbit point stays in front, as
      far as it was, so the wheel still zooms towards what is in the middle of the picture. */
  private looking: { id: number; x: number; y: number; yaw: number; pitch: number; dist: number } | null = null;
  private touchesDown = new Set<number>();
  private lookStart(e: PointerEvent) {
    if (e.pointerType === "touch") this.touchesDown.add(e.pointerId);
    const touch = e.pointerType === "touch" && this.touchesDown.size === 1;
    if (this.looking && e.pointerType === "touch" && this.touchesDown.size > 1) this.looking = null;  // pinch: zoom instead
    if (!(touch || e.button === 2) || this.studio.on || !this.orbit.enabled || this.gizmo.dragging || this.follow) return;
    const cam = this.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    this.looking = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      yaw: Math.atan2(dir.x, dir.z),
      pitch: Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)),
      dist: Math.max(0.5, cam.position.distanceTo(this.orbit.target)),
    };
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // a replayed native event has no real pointer to capture
    }
  }
  private lookMove(e: PointerEvent) {
    const l = this.looking;
    if (!l || e.pointerId !== l.id) return;
    if (e.pointerType !== "touch" && !(e.buttons & 2)) return this.lookEnd(e);
    // client positions, not movementX/Y: Spark's native window replays the mouse without them
    const k = 0.0035;
    const yaw = l.yaw - (e.clientX - l.x) * k;
    const limit = Math.PI / 2 - 0.01;
    const pitch = THREE.MathUtils.clamp(l.pitch - (e.clientY - l.y) * k, -limit, limit);
    const cam = this.camera;
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    this.orbit.target.copy(cam.position).addScaledVector(dir, l.dist);
    cam.lookAt(this.orbit.target);
    this.orbit.update();
    this.touch();
  }
  private lookEnd(e: PointerEvent) {
    if (e.pointerType === "touch" && e.type !== "lostpointercapture") this.touchesDown.delete(e.pointerId);
    if (this.looking?.id === e.pointerId) this.looking = null;
  }

  /** what you steer with WASD while the scene plays: the object the camera follows if it has a
      control, else (following nothing) the first one with a control, as drive() has it. None if
      that one can't move (no body, or a static one). */
  private steered(): Obj | null {
    const o = this.follow ? this.objs.get(this.follow.id) : [...this.objs.values()].find((x) => x.spec.control);
    if (!o?.spec.control) return null;
    return o.spec.control === "fly" || (o.body && o.body.type !== CANNON.Body.STATIC) ? o : null;
  }

  /** WASD / arrow keys fly the camera (v7.8): Shift to go faster, Space or E up, Q down. While the
      scene plays too (8.1), except while they steer something (above) or a timeline moves the
      camera, and minus the keys scene.js uses itself. Before 8.1 any steerable object anywhere,
      a camera that follows something, or a script reading any key at all (K to kick, R to
      restart) turned them off as soon as Play was pressed, and then nothing answered WASD. */
  private flyVel = new THREE.Vector3();
  private fly(dt: number) {
    const s = this.studio.on;
    const orbit = s ? this.studioOrbit : this.orbit;
    const cam = s ? this.studio.camera : this.camera;
    const k = this.keys;
    const game = !s && this.playing;
    const off =
      !orbit.enabled ||
      this.recording ||
      (!s && this.timeline.playing) ||
      (game && !!this.steered()) ||
      ["ControlLeft", "ControlRight", "MetaLeft", "MetaRight", "AltLeft", "AltRight"].some((c) => k.has(c));
    const want = new THREE.Vector3();
    if (!off) {
      // a key and its twin (W and the up arrow) mean the same: if scene.js takes one, both are its
      const theirs = (code: string) => game && !!this.script?.claims(code);
      const on = (...codes: string[]) => !codes.some(theirs) && codes.some((c) => k.has(c));
      const f = (on("KeyW", "ArrowUp") ? 1 : 0) - (on("KeyS", "ArrowDown") ? 1 : 0);
      const r = (on("KeyD", "ArrowRight") ? 1 : 0) - (on("KeyA", "ArrowLeft") ? 1 : 0);
      const u = (on("Space") || on("KeyE") ? 1 : 0) - (on("KeyQ") ? 1 : 0);
      if (f || r || u) {
        const ahead = cam.getWorldDirection(new THREE.Vector3());
        const right = new THREE.Vector3().crossVectors(ahead, cam.up).normalize();
        // speed follows how far away the orbit point is, so small and big scenes both feel right
        const speed = Math.min(60, Math.max(1.5, cam.position.distanceTo(orbit.target) * 1.1)) * (on("ShiftLeft", "ShiftRight") ? 3 : 1);
        want.addScaledVector(ahead, f).addScaledVector(right, r).addScaledVector(cam.up, u).normalize().multiplyScalar(speed);
      }
    }
    // eases in and out instead of jumping to full speed
    this.flyVel.lerp(want, 1 - Math.exp(-dt * 12));
    if (this.flyVel.lengthSq() < 1e-4 && !want.lengthSq()) {
      this.flyVel.set(0, 0, 0);
      return;
    }
    const step = this.flyVel.clone().multiplyScalar(dt);
    cam.position.add(step);
    orbit.target.add(step);
  }

  /** a picture, as good as the current quality allows in a few seconds */
  async picture(type = "image/jpeg", samples = 48, width = 4096): Promise<string> {
    const shot = () => {
      const c = this.canvas;
      if (c.width <= width) return c.toDataURL(type, 0.86);
      const s = document.createElement("canvas");
      s.width = width;
      s.height = Math.round((c.height * width) / c.width);
      s.getContext("2d")!.drawImage(c, 0, 0, s.width, s.height);
      return s.toDataURL(type, 0.86);
    };
    if (!this.studio.on) this.scene.updateMatrixWorld(true);
    const helper = this.gizmo.getHelper();
    const shown = [helper.visible, this.outline.visible];
    helper.visible = this.outline.visible = false;
    try {
      const t = this.quality.mode === "realtime" ? null : this.prepareTracer();
      if (t) {
        const gl = this.renderer.getContext() as WebGL2RenderingContext;
        const until = performance.now() + 5000;
        const want = Math.max(96, Math.min(samples * 4, this.quality.samples));
        let drawn = false;
        // until it's clean, but never long; the window stays usable all the while
        for (let i = 0; performance.now() < until && (i < 24 || t.samples < want); i++) {
          drawn = this.trace(t, { full: true, samples: 4000 });
          const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
          gl.flush();
          do await pause(drawn ? 2 : 30);
          while (gl.clientWaitSync(done, 0, 0) === gl.TIMEOUT_EXPIRED && performance.now() < until);
          gl.deleteSync(done);
        }
        if (drawn && this.trace(t, { full: true })) return shot();
      }
      this.draw();
      return shot();
    } finally {
      helper.visible = shown[0];
      this.outline.visible = shown[1];
    }
  }

  /** the graphics backend and card, as the browser reports them (v7.8) */
  private gfxSeen: ReturnType<typeof gfxOf> | null = null;
  get gfx() {
    return (this.gfxSeen ??= gfxOf(this.renderer.getContext()));
  }

  status(): FrameStatus {
    return {
      playing: this.playing,
      time: round(this.time),
      fps: Math.round(this.fps / 5) * 5,
      samples: this.tracer?.samples ?? 0,
      target: this.quality.samples,
      tracing: this.tracing,
      spp: this.tracing ? (this.tracer?.spp ?? 1) * this.quality.rays : 0,
      gfx: this.gfx,
      timeline: { time: round(this.timeline.time), playing: this.timeline.playing, duration: this.doc.timeline?.duration ?? 0 },
      recording: this.recording,
      triangles: this.renderer.info.render.triangles,
      objects: this.objs.size,
      selected: this.selected,
      hud: this.hud,
      turn: this.script?.turn() ?? null,
      over: this.script?.over() ?? null,
    };
  }
}

const NORMALS = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
const CLAY = new THREE.MeshStandardMaterial({ color: "#f3f4f6", roughness: 0.9, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
let uvMat: THREE.MeshBasicMaterial | null = null;
/** a numbered grid that shows how the texture lies on the surface */
function uvMaterial() {
  if (uvMat) return uvMat;
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = "600 22px sans-serif";
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      g.fillStyle = `hsl(${x * 40} ${(x + y) % 2 ? 60 : 45}% ${35 + y * 6}%)`;
      g.fillRect(x * 64, y * 64, 64, 64);
      g.fillStyle = "rgba(255,255,255,.85)";
      g.fillText(`${"ABCDEFGH"[x]}${y + 1}`, x * 64 + 32, y * 64 + 33);
    }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return (uvMat = new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide, toneMapped: false }));
}

/** "ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 (0x00002F04) Direct3D11 vs_5_0 ps_5_0, D3D11)"
    → { api: "WebGL 2", backend: "Direct3D 11", gpu: "NVIDIA GeForce RTX 5070" } */
export function gfxOf(gl: WebGLRenderingContext | WebGL2RenderingContext): { api: string; backend: string; gpu: string } {
  const api = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext ? "WebGL 2" : "WebGL";
  let raw = "";
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    raw = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  } catch {
    /* hidden by the browser */
  }
  const m = /^ANGLE \((.*)\)$/.exec(raw.trim());
  const inner = m ? m[1] : raw;
  const parts = inner.split(/,\s*/);
  const tag = (m ? parts[parts.length - 1] : raw).toLowerCase();
  const backend = /d3d11|direct3d ?11/.test(tag) ? "Direct3D 11" : /d3d9/.test(tag) ? "Direct3D 9" : /vulkan/.test(inner.toLowerCase()) ? "Vulkan" : /metal/.test(tag) ? "Metal" : /swiftshader/i.test(inner) ? "SwiftShader (software)" : /opengl|gl es/.test(tag) ? "OpenGL" : "WebGL";
  let gpu = (m ? parts.slice(1, -1).join(", ") || parts[0] : raw)
    .replace(/Vulkan [\d.]+ \((.*)\)/, "$1")
    .replace(/\(0x[0-9a-f]+\)/gi, "")
    .replace(/\b(Direct3D\d+|vs_\d_\d|ps_\d_\d|OpenGL.*|Metal.*)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  gpu = gpu.replace(/^(NVIDIA|AMD|Intel)\s+(?=\1)/i, "");
  return { api, backend, gpu: gpu || "unknown graphics card" };
}

/** "w", "up", "space" → KeyW, ArrowUp, Space */
function keyCode(k: string): string {
  const s = String(k).trim();
  if (/^(Key|Arrow|Digit|Shift|Control)/.test(s)) return s;
  const l = s.toLowerCase();
  if (/^[a-z]$/.test(l)) return `Key${l.toUpperCase()}`;
  if (/^\d$/.test(l)) return `Digit${l}`;
  return { up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", space: "Space", jump: "Space", shift: "ShiftLeft", enter: "Enter" }[l] ?? s;
}
