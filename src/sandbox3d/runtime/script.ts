/* What scene.js can do: the `spark` object. The code runs here, in the sandboxed frame, where it
   can't reach the app, its files or its keys. */

import * as CANNON from "cannon-es";
import * as THREE from "three";
import type { SceneObject, V3 } from "../types";
import type { Engine } from "./engine";
import { applyValue } from "./build";
import { v3 } from "./shapes";

type Fn = (...a: any[]) => any;

interface Glide {
  node: THREE.Object3D;
  from: THREE.Vector3;
  to: THREE.Vector3;
  lift: number;
  t: number;
  d: number;
}

export interface Action {
  description: string;
  run: Fn;
}

export class Script {
  readonly actions = new Map<string, Action>();
  state: Record<string, unknown> = {};
  turn: () => string | null = () => null;
  over: () => string | null = () => null;
  private on = new Map<string, Fn[]>();
  private glides: Glide[] = [];

  constructor(private e: Engine) {}

  listen(event: string, fn: Fn) {
    if (typeof fn === "function") this.on.set(event, [...(this.on.get(event) ?? []), fn]);
  }
  fire(event: string, ...args: unknown[]) {
    for (const fn of this.on.get(event) ?? []) {
      try {
        fn(...args);
      } catch (err) {
        this.e.fail(`scene.js (${event})`, err);
      }
    }
  }
  /** the keys the scene's rules use: named in scene.js, or asked about while it plays. While it
      plays, WASD and the arrows fly the camera with the keys it leaves alone (8.1; before, one key
      read anywhere, even K or R, turned them all off) */
  private claimed = new Set<string>();
  claim(code: string) {
    const c = String(code);
    this.claimed.add(c);
    if (c.length === 1) this.claimed.add(`Key${c.toUpperCase()}`);
    if (c === "Shift") this.claimed.add("ShiftLeft").add("ShiftRight");
  }
  claims = (code: string) => this.claimed.has(code);
  /** is something happening every frame? */
  busy = () => (this.on.get("update")?.length ?? 0) > 0 || this.glides.length > 0;
  stop() {
    this.on.clear();
    this.glides = [];
  }
  snapshot(): unknown {
    try {
      const s = JSON.stringify(this.state);
      return s.length > 6000 ? `${s.slice(0, 6000)}…` : JSON.parse(s);
    } catch {
      return {};
    }
  }

  /** slide something to a place, over a little arc */
  glide(id: string, to: V3, seconds = 0.4, lift = 0) {
    const o = this.e.objs.get(id);
    if (!o) return;
    this.glides = this.glides.filter((g) => g.node !== o.node);
    this.glides.push({ node: o.node, from: o.node.position.clone(), to: new THREE.Vector3(...to), lift, t: 0, d: Math.max(0.01, seconds) });
    this.e.touch();
  }
  after(h: number) {
    for (const g of this.glides) {
      g.t = Math.min(1, g.t + h / g.d);
      const k = g.t * g.t * (3 - 2 * g.t);
      g.node.position.lerpVectors(g.from, g.to, k);
      g.node.position.y += Math.sin(Math.PI * k) * g.lift;
    }
    this.glides = this.glides.filter((g) => g.t < 1);
  }
  settle() {
    for (const g of this.glides) g.node.position.copy(g.to);
    this.glides = [];
  }

  handle(id: string) {
    const e = this.e;
    const o = e.objs.get(id);
    if (!o) return null;
    const vec = (v: unknown, d: V3 = [0, 0, 0]): V3 => (v instanceof THREE.Vector3 || v instanceof CANNON.Vec3 ? [v.x, v.y, v.z] : v3(v, d));
    const script = this;
    return {
      id,
      object: o.node,
      body: o.body ?? null,
      get position() {
        return o.node.position.clone();
      },
      get velocity() {
        return o.body ? new THREE.Vector3(o.body.velocity.x, o.body.velocity.y, o.body.velocity.z) : new THREE.Vector3();
      },
      /** is whoever steers this holding the key down? */
      pressed: (code: string) => (this.claim(code), o.keys.has(code) || o.keys.has(`Key${code.toUpperCase()}`)),
      get grounded() {
        return o.grounded;
      },
      moveTo(p: unknown) {
        o.node.position.set(...vec(p));
        e.toBody(o);
      },
      rotateTo(r: unknown) {
        const [x, y, z] = vec(r);
        o.node.rotation.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180);
        e.toBody(o);
      },
      glideTo: (p: unknown, seconds?: number, lift?: number) => script.glide(id, vec(p), seconds, lift),
      setVelocity(v: unknown) {
        o.body?.wakeUp();
        o.body?.velocity.set(...vec(v));
      },
      spin(v: unknown) {
        o.body?.wakeUp();
        o.body?.angularVelocity.set(...vec(v));
      },
      push(v: unknown) {
        o.body?.wakeUp();
        o.body?.applyImpulse(new CANNON.Vec3(...vec(v)));
      },
      force(v: unknown) {
        o.body?.wakeUp();
        o.body?.applyForce(new CANNON.Vec3(...vec(v)));
      },
      color: (c: string) => applyValue(o.node, "color", c),
      glow: (n: number) => applyValue(o.node, "emissiveIntensity", n),
      scale: (n: number) => applyValue(o.node, "scale", n),
      show: (v = true) => {
        o.node.visible = v;
      },
      animate: (name: string | null) => e.animate(o, name),
      distanceTo(other: unknown) {
        const p = typeof other === "string" ? e.objs.get(other)?.node.position : new THREE.Vector3(...vec(other));
        return p ? o.node.position.distanceTo(p) : Infinity;
      },
      remove: () => e.remove(id),
    };
  }
}

export function runScript(e: Engine, code: string): Script {
  const s = new Script(e);
  // the movement keys scene.js names ("KeyW", "ArrowUp", "Space", ...) are its own from the start
  for (const m of String(code).matchAll(/\b(Key[A-Z]|Arrow(?:Up|Down|Left|Right)|Space|Shift(?:Left|Right)?)\b/g)) s.claim(m[1]);
  const spark = {
    THREE,
    CANNON,
    get state() {
      return s.state;
    },
    set state(v: Record<string, unknown>) {
      if (v && typeof v === "object") s.state = v;
    },
    get time() {
      return e.time;
    },
    get playing() {
      return e.playing;
    },
    scene: e.scene,
    world: e.world,
    camera: {
      object: e.camera,
      set: (position: V3, target?: V3) => {
        e.camera.position.set(...v3(position, [7, 5, 9]));
        if (target) e.orbit.target.set(...v3(target, [0, 0, 0]));
        e.camera.lookAt(e.orbit.target);
      },
      follow: (id: string | null) => e.setFollow(id),
    },
    on: (event: string, fn: Fn) => s.listen(event, fn),
    get: (id: string) => s.handle(id),
    all: () => [...e.objs.keys()],
    add: (spec: SceneObject) => {
      if (!spec || typeof spec !== "object") throw new Error("spark.add needs an object like the ones in scene.json");
      const id = spec.id || `spawn-${Math.random().toString(36).slice(2, 8)}`;
      if (e.objs.size > 3000) throw new Error("There are too many objects.");
      e.add({ ...spec, id }, true);
      return s.handle(id);
    },
    remove: (id: string) => e.remove(id),
    key: (code: string) => (s.claim(code), e.keys.has(code) || e.keys.has(`Key${code.toUpperCase()}`)),
    raycast: (from: V3, direction: V3, skip?: string) => e.raycast(new THREE.Vector3(...v3(from, [0, 0, 0])), new THREE.Vector3(...v3(direction, [0, -1, 0])).normalize(), skip),
    action: (name: string, description: string, run: Fn) => {
      if (typeof run === "function") s.actions.set(String(name), { description: String(description ?? ""), run });
    },
    /** whose turn it is, for games several agents play */
    turn: (fn: () => string | null) => (s.turn = safe(fn)),
    over: (fn: () => string | null) => (s.over = safe(fn)),
    hud: (text: unknown) => {
      e.hud = text == null ? "" : String(text).slice(0, 2000);
    },
    log: (...a: unknown[]) => e.emit("log", a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ").slice(0, 600)),
    pause: () => e.pause(),
    reset: () => setTimeout(() => e.reset()),
  };
  function safe(fn: () => string | null) {
    return () => {
      try {
        const v = fn?.();
        return v == null ? null : String(v);
      } catch {
        return null;
      }
    };
  }
  if (code.trim()) {
    try {
      new Function("spark", "THREE", "CANNON", `"use strict";\n${code}\n//# sourceURL=scene.js`)(spark, THREE, CANNON);
    } catch (err) {
      e.fail("scene.js", err);
    }
  }
  return s;
}
