/* What the agent needs to know to build in 3D. */

import { RECIPES } from "./recipes";
import { TEXTURES } from "./types";

const SCENE = `3D SANDBOX (on): the Builder panel shows a 3D scene. It lives in ordinary files: scene.json (what is in it), scene.js (its rules, optional) and assets/<name>.asset.json. Change it with sandbox_edit (the file tools work too). Units are metres, degrees and kilograms; y is up, the ground is y = 0, the camera looks towards -z. Positions are [x, y, z]. set_sandbox_mode with mode "2d" goes back to web pages. More tools, through discover_tools: asset_studio (detailed models), rendering (ray and path tracing), video, playtesting.

How to work: make the assets first (load asset_studio), place them, then LOOK (sandbox_screenshot) and PLAY (sandbox_control, sandbox_inspect) yourself and fix what's wrong before you say you're done. Build things from detailed assets, never from bare boxes: a car has wheels, windows, lights and mirrors.

SceneObject: { id, asset | shape+material | light, position, rotation, scale, parent?, physics?, control?, animation?, materials? }
- physics: "dynamic" | "static" | "kinematic", or { type, mass, friction, restitution, shape: "auto"|"box"|"sphere"|"cylinder"|"parts", linearDamping, angularDamping, fixedRotation, velocity }. The ground is solid by itself. Anything others should bump into needs physics; use shape "parts" for things with holes or gaps.
- control: "walk" | "drive" | "fly" makes it playable with WASD/arrows + Space (speed in m/s). With nothing to steer, WASD/arrows fly the camera while the scene plays, except keys scene.js names or reads itself. Characters face +z and animate by themselves; vehicles drive towards -z.
- light: { kind: "point"|"spot", color, intensity (20-100), distance, angle }
- materials: { "<the asset's material name>": { color: "#hex" } } recolors one copy.
world: { environment: "sky"|"sunset"|"night"|"studio"|"overcast"|"space", background?, gravity?, sun: { intensity, color, direction }, ambient, exposure, fog: { color, near, far }, ground: { texture, color, color2, size } | false }
camera: { position, target, fov, follow: "<object id>" }
game: "chess" gives a complete 3D chess game with all the rules (board and pieces included).`;

const ASSETS = () => `3D ASSETS (generate_3d_asset):
Asset: { name, description, materials: { name: Material }, parts: [Part], animations? }
Part: { id, parent?, shape?, material: "name", position, rotation, scale, modifiers? }. A part without a shape is a joint (shoulder, wheel axle). Children move with their parent.
Material: { color, metalness, roughness, emissive, emissiveIntensity, transmission (glass), ior, opacity, clearcoat, flat, texture, color2, repeat, bump }. Textures: ${TEXTURES.join(", ")}.
Shapes (centred on their origin unless noted):
- box { size:[x,y,z], radius (rounded edges) } · sphere { radius, cut } · cylinder { radius or radiusTop/radiusBottom, height, open } · cone { radius, height } · capsule { radius, height } · torus { radius, tube, arc } · plane { size:[x,z], hills (height of a landscape), seed } · rock { radius, detail }
- lathe { profile: [[radius, y], …] bottom to top, smooth }: bottles, wheels, columns, chess pieces
- extrude { outline: [[x,y], …], holes, depth, bevel, smooth }: signs, gears, blades, windows
- tube { path: [[x,y,z], …], radius, radiusEnd, closed }: cables, rails, horns, tails
- loft { axis: "x"|"y"|"z", sections: [{ at:[x,y,z], size:[w,d], power: 2 round … 6 boxy }, …] }: car bodies, limbs, hulls, shoes
- blob { balls: [{ at, r, to?, r2? }, …], blend }: heads, animals, hands, clouds. The balls melt together.
Modifiers: mirror { axis }, array { count, offset }, radial { count, axis, radius }, twist { angle }, taper { top }, bend { angle }, noise { amount, scale, seed }.
Animation: { name, duration, loop, tracks: [{ target: part id, property: "position"|"rotation"|"scale"|"color"|"emissiveIntensity"|"visible", keys: [{ t, v, ease: "linear"|"smooth"|"in"|"out"|"bounce"|"step" }] }] }. Name them idle, walk, run and jump for characters, drive for vehicles: they then play at the right time. Rotations are added to how the part stands.
Recipes for generate_3d_asset (detailed and ready; adjust with color, accent, seed, style): ${RECIPES.map((r) => `${r.id}${r.styles ? ` (${r.styles.join(" | ")})` : ""}`).join(", ")}. For anything else, design the parts yourself: 15 to 60 of them, real proportions, textures and several materials.`;

const SCRIPT = `scene.js runs when Play is pressed, with a global \`spark\`:
spark.on("start"|"update"(dt, time)|"key"(code, who)|"click"(object, point)|"collision"(a, b), fn) · spark.get(id) → { id, position, velocity, grounded, moveTo, rotateTo, glideTo(p, seconds, lift), setVelocity, push, force, spin, color, glow, scale, show, animate, distanceTo, pressed(code), remove, object (THREE), body (cannon-es) } · spark.add(SceneObject) · spark.remove(id) · spark.all() · spark.key(code) · spark.raycast(from, direction, skipId) · spark.camera.set(position, target) / follow(id) · spark.hud(text) · spark.state = {…} (what players can read) · spark.action(name, description, fn(args)) (what agents can do) · spark.turn(() => "White") and spark.over(() => null | "White wins") for games · spark.log · spark.pause · spark.reset · THREE · CANNON
A game that agents play needs spark.state, spark.action and, when players take turns, spark.turn and spark.over.`;

const PLAYERS = `Several agents in one scene: set_sandbox_players gives each a name and a goal and lets them play until it's decided (3D chess White against Black, a race, co-op testing).`;

/** only what goes with the tools that are loaded */
export const sandboxPrompt = (has: (tool: string) => boolean): string =>
  !has("sandbox_edit") ? "" : [SCENE, SCRIPT, has("generate_3d_asset") ? ASSETS() : "", has("set_sandbox_players") ? PLAYERS : ""].filter(Boolean).join("\n\n");
