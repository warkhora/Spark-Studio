/* The agent's hands in the 3D sandbox: build, look, play, film. Only "switch to 3D" is always
   there; the rest appears once the sandbox is on, so ordinary work isn't burdened with it. */

import type { AgentHost } from "@/core/agent/executor";
import type { ConnectorResult, ConnectorTool } from "@/core/connectors/registry";
import { SANDBOX_OFF_PROMPT, sandboxPrompt } from "@/sandbox3d/prompt";
import { recipe, RECIPES } from "@/sandbox3d/recipes";
import { starter, STARTERS } from "@/sandbox3d/scenes";
import { assetFile, assetName, assetSlug, SCENE_FILE, SCRIPT_FILE, type AssetSpec, type AssetStats, type ControlOp, type Quality, type RenderMode, type SceneDoc, type SceneObject } from "@/sandbox3d/types";
import type { Files } from "@/core/workspace/vfs";
import { applyQuality, freeId, openAsset, readScene, recordScene, sandboxMode, sceneFrame, sceneText, useSandbox, type PlaySetup, type Player } from "./sandbox";

export interface SandboxContext {
  sid: string;
  host: AgentHost;
  tools: Map<string, ConnectorTool>;
  /** bring the sandbox on screen (if the user is in this conversation) */
  show(): boolean;
  play(setup: PlaySetup, title: string): Promise<string>;
}

type Args = Record<string, any>;
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const list = (items: unknown, description: string) => ({ type: "array", items, description });
const any = (description: string) => ({ type: "object", description, additionalProperties: true });
const vec = (description: string) => ({ type: "array", items: { type: "number" }, description });
const good = (content: string, images?: ConnectorResult["images"]): ConnectorResult => ({ content, images });
const bad = (content: string): ConnectorResult => ({ content, isError: true });
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** some models send arrays and objects as text */
const loose = (v: unknown): any => {
  if (typeof v !== "string" || !/^\s*[[{]/.test(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};

export const isSceneFile = (p: string) => p === SCENE_FILE || p === SCRIPT_FILE || !!assetName(p);

/** does the scene load and run? null = yes */
export async function checkScene(sid: string, files: Files): Promise<string | null> {
  const f = sceneFrame(sid);
  const { errors } = await f.sync(files);
  if (!errors.length && !readScene(files).scene.game) {
    await f.call("control", { ops: [{ do: "step", seconds: 1.5 }] }, 60_000);
    const s = await f.call<{ errors: string[] }>("inspect", {});
    errors.push(...s.errors.filter((e) => !errors.includes(e)));
    await f.call("reset");
  }
  return errors.length ? errors.map((e) => `- [3D scene] ${e}`).join("\n") : null;
}

/** Adds the tools; returns the instructions that go with them (they change when 3D is switched on). */
export function addSandboxTools(ctx: SandboxContext): () => string {
  const { sid, host } = ctx;
  const frame = () => sceneFrame(sid);

  let chain: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };

  const write = async (path: string, content: string) => {
    const before = await host.readFile(path);
    if (before === content) return;
    if (host.diskConnected() && before) {
      if (!(await host.permit("overwrite", "Edit local file", path))) throw new Error(`The user didn't allow changing ${path}.`);
    } else if (!host.autoApproveEdits && !(await host.requestApproval(before == null ? "Create file" : "Edit file", path))) throw new Error("The user didn't allow the change.");
    const w = await host.writeFile(path, content);
    if (!w.ok) throw new Error(w.error ?? `Couldn't write ${path}`);
    host.onFileChange?.(path);
  };
  const current = async () => {
    await host.readFile(SCENE_FILE);
    return readScene(host.getFiles());
  };
  const sync = async () => {
    const { errors } = await frame().sync(host.getFiles());
    return errors.length ? `\n\nProblems in the scene:\n${errors.map((e) => `- ${e}`).join("\n")}` : "";
  };
  const tab = (t: "scene" | "studio" | "timeline" | "players") => useSandbox.getState().patch(sid, { tab: t });

  const picture = async (width = 1024) => {
    if (!host.vision) return undefined;
    const url = await frame().call<string>("picture", { type: "image/jpeg", samples: 64, width }, 60_000);
    return [{ mime: "image/jpeg", dataUrl: url }];
  };
  const describe = (s: AssetStats) =>
    `${s.parts.filter((p) => p.kind !== "joint").length} parts, ${s.vertices.toLocaleString("en-US")} vertices, ${s.triangles.toLocaleString("en-US")} triangles, size ${s.size.join(" × ")} m. Materials: ${s.materials.map((m) => m.name).join(", ") || "none"}.${s.animations.length ? ` Animations: ${s.animations.map((a) => a.name).join(", ")}.` : ""}`;

  const tool = (name: string, description: string, parameters: Record<string, unknown>, summary: (a: Args) => string, run: (a: Args) => Promise<ConnectorResult>, extra: Partial<ConnectorTool> = {}): ConnectorTool => ({
    source: "spark",
    capability: null,
    spec: { name, description, parameters },
    summary,
    run: async (a) => {
      const args: Args = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, loose(v)]));
      return run(args);
    },
    ...extra,
  });

  const modeTool = tool(
    "set_sandbox_mode",
    `Switch the Builder panel between "2d" (web pages) and "3d" (a 3D scene with physics, assets, ray tracing and playtesting). Call it before any 3D work.`,
    obj({ mode: { type: "string", enum: ["2d", "3d"] }, start_from: { type: "string", enum: STARTERS.map((s) => s.id), description: `Only for a new scene: ${STARTERS.map((s) => `${s.id} (${s.description.toLowerCase()})`).join(", ")}.` } }, ["mode"]),
    (a) => (a.mode === "2d" ? "Switch to 2D" : "Switch to 3D"),
    async (a) => {
      if (a.mode === "2d") {
        useSandbox.getState().setMode(sid, "2d");
        for (const t of threeD) ctx.tools.delete(t.spec.name);
        return good("The Builder shows web pages again.");
      }
      useSandbox.getState().setMode(sid, "3d");
      for (const t of threeD) ctx.tools.set(t.spec.name, t);
      ctx.show();
      const fresh = !(await host.readFile(SCENE_FILE));
      if (fresh || (a.start_from && starter(a.start_from)))
        for (const [p, c] of Object.entries((starter(String(a.start_from ?? "stage")) ?? STARTERS[0]).files())) await write(p, c);
      const problems = await sync();
      const { scene, assets } = await current();
      return good(`The 3D sandbox is on. ${scene.objects.length} objects in scene.json${scene.objects.length ? ` (${scene.objects.slice(0, 30).map((o) => o.id).join(", ")})` : ""}; assets: ${Object.keys(assets).join(", ") || "none yet"}. Your 3D tools: ${threeD.map((t) => t.spec.name).join(", ")}.${problems}`);
    }
  );

  const edit = tool(
    "sandbox_edit",
    "Change the 3D scene: add, update or remove objects, set the world, camera or rules. Everything is optional; what you leave out stays. Saved to scene.json and scene.js.",
    obj({
      title: str("The scene's name"),
      add: list(any("SceneObject"), "New objects (an existing id is replaced)"),
      update: list(any("{ id, …the fields to change }"), "Changes to existing objects"),
      remove: list({ type: "string" }, "Ids to remove; “*” removes everything"),
      world: any("World settings to change"),
      camera: any("Where the camera starts"),
      game: { type: "string", enum: ["chess", "none"], description: "Built-in rules" },
      script: str("The complete contents of scene.js"),
    }),
    (a) => {
      const n = [Array.isArray(a.add) && a.add.length ? `add ${a.add.map((o: Args) => o?.id).filter(Boolean).slice(0, 4).join(", ")}${a.add.length > 4 ? "…" : ""}` : "", Array.isArray(a.update) && a.update.length ? `change ${a.update.length}` : "", Array.isArray(a.remove) && a.remove.length ? `remove ${a.remove.length}` : "", a.world ? "world" : "", a.camera ? "camera" : "", a.script != null ? "scene.js" : ""].filter(Boolean);
      return `Edit the scene${n.length ? `: ${n.join("; ")}` : ""}`;
    },
    (a) =>
      inTurn(async () => {
        const { scene, problems } = await current();
        if (problems.some((p) => p.startsWith(SCENE_FILE))) return bad(`scene.json can't be read (${problems.join("; ")}). Fix it with write_file first.`);
        const notes: string[] = [];
        const remove: unknown[] = Array.isArray(a.remove) ? a.remove : [];
        if (remove.includes("*")) scene.objects = [];
        for (const id of remove) scene.objects = scene.objects.filter((o) => o.id !== id);
        for (const o of Array.isArray(a.add) ? a.add : []) {
          if (!isObj(o)) continue;
          const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : freeId(scene.objects, assetSlug(String(o.asset ?? (o.shape as Args)?.kind ?? "object")));
          const at = scene.objects.findIndex((x) => x.id === id);
          const made = { ...o, id } as unknown as SceneObject;
          if (at >= 0) scene.objects[at] = made;
          else scene.objects.push(made);
        }
        for (const o of Array.isArray(a.update) ? a.update : []) {
          const at = scene.objects.findIndex((x) => x.id === o?.id);
          if (at < 0) notes.push(`There is no object “${o?.id}”.`);
          else scene.objects[at] = Object.fromEntries(Object.entries({ ...scene.objects[at], ...o }).filter(([, v]) => v !== null)) as unknown as SceneObject;
        }
        if (typeof a.title === "string") scene.title = a.title;
        if (isObj(a.world)) scene.world = { ...scene.world, ...(a.world as SceneDoc["world"]) };
        if (isObj(a.camera)) scene.camera = { ...scene.camera, ...(a.camera as SceneDoc["camera"]) };
        if (a.game === "chess") scene.game = "chess";
        else if (a.game === "none") delete scene.game;
        await write(SCENE_FILE, sceneText(scene));
        if (typeof a.script === "string") await write(SCRIPT_FILE, a.script);
        ctx.show();
        const errors = await sync();
        return { content: `Saved. The scene has ${scene.objects.length} objects.${notes.length ? ` ${notes.join(" ")}` : ""}${errors}`, isError: !!errors };
      })
  );

  const inspect = tool(
    "sandbox_inspect",
    "What is in the running scene right now: positions, velocities, what's on screen, the game's state, whose turn it is, the available actions, collisions and errors.",
    obj({ ids: list({ type: "string" }, "Only these objects") }),
    () => "Look at the scene's state",
    async (a) => {
      await sync();
      return good(JSON.stringify(await frame().call("inspect", { ids: Array.isArray(a.ids) ? a.ids : undefined })));
    }
  );

  const control = tool(
    "sandbox_control",
    "Play inside the scene: press keys, move the camera, push and click things, run the scene's actions, let time pass. The operations run in order and each one reports what happened.",
    obj(
      {
        ops: list(
          any("One operation"),
          'E.g. {"do":"play"} · {"do":"pause"} · {"do":"reset"} · {"do":"step","seconds":2} · {"do":"keys","keys":["w","space"],"seconds":1.5,"id":"hero"} (walking: w is -z; driving: w is ahead) · {"do":"impulse","id":"ball","vector":[0,5,0]} · {"do":"velocity",…} · {"do":"move","id":"x","position":[0,1,0],"rotation":[0,90,0]} (only until reset) · {"do":"camera","position":[…],"target":[…],"follow":"id"} · {"do":"click","id":"door"} · {"do":"ray","from":[…],"direction":[…]} · {"do":"animate","id":"hero","animation":"walk"} · {"do":"action","name":"move","args":{"move":"e4"}}'
        ),
      },
      ["ops"]
    ),
    (a) => {
      const ops: Args[] = Array.isArray(a.ops) ? a.ops : [];
      return `Play: ${ops.slice(0, 4).map((o) => (o?.do === "keys" ? (o.keys ?? []).join("+") : o?.do === "action" ? o.name : o?.do)).join(", ") || "nothing"}${ops.length > 4 ? "…" : ""}`;
    },
    async (a) => {
      const ops = (Array.isArray(a.ops) ? a.ops : []).slice(0, 40) as ControlOp[];
      if (!ops.length) return bad("sandbox_control needs ops.");
      ctx.show();
      const problems = await sync();
      const out = await frame().call<unknown[]>("control", { ops }, 200_000);
      return good(`${out.map((r, i) => `${i + 1}. ${ops[i].do}: ${typeof r === "string" ? r : JSON.stringify(r)}`).join("\n")}${problems}`);
    },
    { untimed: true }
  );

  const screenshot = tool(
    "sandbox_screenshot",
    "See the 3D scene with your own eyes (in the current render quality). Optionally from another place.",
    obj({ position: vec("Where the camera stands"), target: vec("What it looks at") }),
    () => "Take a picture of the scene",
    async (a) => {
      const problems = await sync();
      await openAsset(sid, null, null);
      if (a.position || a.target) await frame().call("control", { ops: [{ do: "camera", position: a.position, target: a.target }] });
      const images = await picture();
      if (images) return good(`The scene as it looks now.${problems}`, images);
      const s = await frame().call("inspect", {});
      return good(`This model can't see pictures; here's the scene in words: ${JSON.stringify(s)}${problems}`);
    }
  );

  const quality = tool(
    "set_render_quality",
    'How the scene is drawn. "realtime": fast, for building and playing. "ray": quick ray tracing. "path": full path tracing (global illumination, soft shadows, reflections, glass, glowing surfaces), also while things move, and sharper when they stand still.',
    obj({ mode: { type: "string", enum: ["realtime", "ray", "path"] }, rays: num("Rays per pixel in each frame, 1-16. 1 is fastest and usually enough"), samples: num("Rays per pixel for a still picture, 100-4000"), bounces: num("How often light bounces, 1-16") }, ["mode"]),
    (a) => `Render quality: ${a.mode}`,
    async (a) => {
      const q: Partial<Quality> = { mode: a.mode as RenderMode, ...(a.rays ? { rays: Number(a.rays) } : {}), ...(a.samples ? { samples: Number(a.samples) } : {}), ...(a.bounces ? { bounces: Number(a.bounces) } : {}) };
      const r = await applyQuality(sid, q);
      return a.mode !== "realtime" && !r.available ? bad("This computer's graphics card can't do ray tracing; the scene stays in realtime quality.") : good(`Render quality is ${a.mode}.`);
    }
  );

  const studio = tool(
    "enable_asset_studio",
    "Open the 3D Asset Studio, where assets are made and inspected (parts, vertices, UVs, materials, animations).",
    obj({ asset: str("The asset to open") }),
    (a) => `Open the Asset Studio${a.asset ? `: ${a.asset}` : ""}`,
    async (a) => {
      ctx.show();
      tab("studio");
      await sync();
      const { assets } = await current();
      const name = a.asset ? assetSlug(String(a.asset)) : Object.keys(assets)[0];
      if (!name || !assets[name]) return good(`The Asset Studio is open. Assets: ${Object.keys(assets).join(", ") || "none yet"}. Make one with generate_3d_asset. Recipes: ${RECIPES.map((r) => r.id).join(", ")}.`);
      const s = await openAsset(sid, name, assets[name]);
      return good(`“${name}” is open in the Asset Studio. ${s ? describe(s) : ""}\n${JSON.stringify(s?.parts.map((p) => ({ id: p.id, parent: p.parent, kind: p.kind, vertices: p.vertices, material: p.material })))}`, await picture(768));
    }
  );

  const generate = tool(
    "generate_3d_asset",
    "Make a detailed, multi-part, textured 3D asset in the Asset Studio: from a recipe, or from parts you design yourself (15-60 of them). Saved to assets/<name>.asset.json; place puts it in the scene right away.",
    obj(
      {
        name: str("Short name, e.g. “lighthouse”. The same name replaces it."),
        description: str("What it is"),
        recipe: { type: "string", enum: RECIPES.map((r) => r.id), description: "Start from a detailed, ready-made design" },
        options: any("For recipes: { color, accent, seed, style }"),
        materials: any("{ name: Material }; with a recipe: changes to its materials"),
        parts: list(any("Part"), "Your own design; with a recipe: extra parts"),
        animations: list(any("Animation"), "Animations"),
        place: any("Put it in the scene: { id, position, rotation, scale, physics, control }, or an array of those"),
      },
      ["name"]
    ),
    (a) => `Make a 3D asset: ${a.name}`,
    (a) =>
      inTurn(async () => {
        const name = assetSlug(String(a.name ?? ""));
        const made = a.recipe ? recipe(String(a.recipe))?.make(isObj(a.options) ? a.options : {}) : null;
        if (a.recipe && !made) return bad(`There is no recipe “${a.recipe}”. Recipes: ${RECIPES.map((r) => r.id).join(", ")}.`);
        const own = (Array.isArray(a.parts) ? a.parts : []).filter((p: unknown) => isObj(p) && typeof p.id === "string");
        if (!made && !own.length) return bad(`Design the asset: give parts (each with an id, a shape and a material) or a recipe (${RECIPES.map((r) => r.id).join(", ")}).`);
        const materials = { ...made?.materials };
        for (const [k, v] of Object.entries(isObj(a.materials) ? a.materials : {})) if (isObj(v)) materials[k] = { ...materials[k], ...v };
        const spec: AssetSpec = { name, description: String(a.description ?? made?.description ?? ""), materials, parts: [...(made?.parts ?? []).filter((p) => !own.some((o: Args) => o.id === p.id)), ...own], animations: [...(made?.animations ?? []), ...(Array.isArray(a.animations) ? a.animations : [])] };
        if (!spec.animations?.length) delete spec.animations;
        const missing = spec.parts.filter((p) => typeof p.material === "string" && !materials[p.material]).map((p) => p.material);
        await write(assetFile(name), sceneText(spec));
        ctx.show();
        tab("studio");
        const errors = await sync();
        const stats = await openAsset(sid, name, spec);
        const images = await picture(768);
        let placed = "";
        if (a.place) {
          const { scene } = await current();
          const ids: string[] = [];
          for (const p of (Array.isArray(a.place) ? a.place : [a.place]).filter(isObj).slice(0, 200)) {
            const id = typeof p.id === "string" && p.id ? p.id : freeId(scene.objects, name);
            const o = { ...p, id, asset: name } as unknown as SceneObject;
            const at = scene.objects.findIndex((x) => x.id === id);
            if (at >= 0) scene.objects[at] = o;
            else scene.objects.push(o);
            ids.push(id);
          }
          await write(SCENE_FILE, sceneText(scene));
          await sync();
          tab("scene");
          await openAsset(sid, null, null);
          placed = ` Placed as ${ids.slice(0, 12).join(", ")}${ids.length > 12 ? "…" : ""}.`;
        }
        return good(`Made “${name}” (${assetFile(name)}): ${stats ? describe(stats) : ""}${placed}${missing.length ? ` These materials aren't defined: ${[...new Set(missing)].join(", ")}.` : ""}${errors}`, images);
      })
  );

  const timeline = tool(
    "animate_timeline",
    "Set the scene's timeline: keyframed camera moves and object animation, for films and cutscenes. Replaces the existing timeline.",
    obj(
      {
        duration: num("Seconds"),
        loop: { type: "boolean" },
        tracks: list(any('{ target: object id or "camera", property: "position"|"rotation"|"scale"|"color"|"visible"|"emissiveIntensity"|"intensity" (camera: "position"|"target"|"fov"), keys: [{ t, v, ease }] }'), "What moves"),
        play: { type: "boolean", description: "Play it now" },
      },
      ["duration", "tracks"]
    ),
    (a) => `Animate: ${a.duration} s, ${Array.isArray(a.tracks) ? a.tracks.length : 0} tracks`,
    (a) =>
      inTurn(async () => {
        const { scene } = await current();
        const tracks = (Array.isArray(a.tracks) ? a.tracks : []).filter((t: Args) => isObj(t) && Array.isArray(t.keys));
        const ids = new Set(scene.objects.map((o) => o.id));
        const lost = tracks.filter((t: Args) => t.target !== "camera" && !ids.has(t.target)).map((t: Args) => t.target);
        scene.timeline = { duration: Math.max(0.1, Math.min(600, Number(a.duration) || 5)), loop: a.loop === true || undefined, tracks };
        await write(SCENE_FILE, sceneText(scene));
        ctx.show();
        tab("timeline");
        const errors = await sync();
        if (a.play !== false) await frame().call("timeline", { playing: true, from: 0 });
        return good(`The timeline is ${scene.timeline.duration} s long with ${tracks.length} tracks.${lost.length ? ` Not in the scene: ${lost.join(", ")}.` : ""}${errors}`);
      })
  );

  const record = tool(
    "record_video",
    "Film the scene. With timeline true: the whole timeline from the start; otherwise seconds of whatever is going on. The video appears in the Timeline tab, where the user can save it.",
    obj({ name: str("File name"), timeline: { type: "boolean" }, seconds: num("How long, up to 180"), width: num("Up to 1920"), height: num("Up to 1080"), format: { type: "string", enum: ["mp4", "webm"] }, play: { type: "boolean", description: "Run the physics and scene.js while filming" } }),
    (a) => `Record a video${a.name ? `: ${a.name}` : ""}`,
    async (a) => {
      if (!ctx.show()) return bad("The user is looking at another conversation, so there's nothing on screen to film. Ask them to open this one.");
      tab("timeline");
      await openAsset(sid, null, null);
      await sync();
      // the panel slides in first
      await new Promise((r) => setTimeout(r, 700));
      if (a.play) await frame().call("play");
      const rec = await recordScene(sid, { name: String(a.name ?? "scene"), timeline: a.timeline === true, seconds: a.timeline === true ? undefined : Math.max(1, Math.min(180, Number(a.seconds) || 6)), width: a.width, height: a.height, format: a.format });
      if (a.play) await frame().call("pause");
      return good(`Recorded ${rec.name}: ${rec.seconds} s, ${(rec.bytes / 1e6).toFixed(1)} MB. The user can watch and save it in the Timeline tab.`);
    },
    { untimed: true }
  );

  const players = tool(
    "set_sandbox_players",
    "Put several agents in the 3D scene at once, each with a name and a goal, and let them play until it's decided: opponents (3D chess, White against Black), a race, or testers working together. Games with turns go in turns; otherwise all act at the same time. Returns what happened.",
    obj(
      {
        title: str("What they do together"),
        players: list(
          obj(
            {
              name: str("E.g. “Agent White”"),
              goal: str("What this one is trying to do, and how it plays"),
              side: str("In games with turns: the side it plays, as the game calls it (chess: White or Black)"),
              object: str("The object it steers (needs control in the scene)"),
              buddy: str("A SparkBuddy by name, to use its instructions and model"),
              user: { type: "boolean", description: "This one is the user, who plays along" },
            },
            ["name", "goal"]
          ),
          "2 to 6 players"
        ),
        limit: num("Most moves (turns) or steps (at the same time) before it stops. Default 160 or 14."),
      },
      ["title", "players"]
    ),
    (a) => `Players: ${String(a.title ?? "")}`,
    async (a) => {
      const list: Player[] = (Array.isArray(a.players) ? a.players : [])
        .filter(isObj)
        .slice(0, 6)
        .map((p: Args, i: number) => ({ id: `p${i + 1}`, name: String(p.name ?? `Player ${i + 1}`).slice(0, 40), goal: String(p.goal ?? ""), side: p.side ? String(p.side) : undefined, object: p.object ? String(p.object) : undefined, buddy: p.buddy ? String(p.buddy) : undefined, human: p.user === true || undefined }));
      if (!list.length) return bad("set_sandbox_players needs players.");
      await sync();
      return good(await ctx.play({ players: list, limit: Number(a.limit) || 0 }, String(a.title ?? "Players").slice(0, 80)));
    },
    { untimed: true, silent: true }
  );

  const threeD = [edit, inspect, control, screenshot, quality, studio, generate, timeline, record, players];
  ctx.tools.set(modeTool.spec.name, modeTool);
  if (sandboxMode(sid, host.getFiles()) === "3d") for (const t of threeD) ctx.tools.set(t.spec.name, t);

  return () => (ctx.tools.has(edit.spec.name) ? sandboxPrompt() : SANDBOX_OFF_PROMPT);
}
