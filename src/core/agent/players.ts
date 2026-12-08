/* ============================================================
   Agents that play in the 3D sandbox together: White against Black, two testers in one level,
   a race. Each one sees the scene, decides, and acts; games with turns go in turns, everything
   else happens at the same time. One short request per move, so a whole game of chess is cheap,
   and it works with every model (no tool calling needed).
   ============================================================ */

import { completeOnce } from "../llm/client";
import { costOf } from "../pricing";
import { clearTick, tickTimeout } from "../runtime/clock";
import type { AgentLogItem, AgentRun, Attachment, Block, ChatMsg, Usage } from "../types";
import type { AgentHost } from "./executor";
import type { WorkerModel } from "./workers";

export interface PlayerAgent {
  name: string;
  icon?: string;
  goal: string;
  role?: string;
  object?: string;
  side?: string;
  human?: boolean;
  model: WorkerModel;
}

/** what the sandbox says about itself */
export interface SceneState {
  turn: string | null;
  over: string | null;
  time: number;
  state: unknown;
  hud?: string;
  actions: { name: string; what: string }[];
  objects: { id: string; kind: string; position: number[]; velocity?: number[]; control?: string; grounded?: boolean }[];
  collisions: string[];
  errors: string[];
}

export interface PlayersContext {
  host: Pick<AgentHost, "addBlock" | "updateBlock">;
  title: string;
  limit: number;
  signal: AbortSignal;
  inspect(): Promise<SceneState>;
  control(ops: Record<string, unknown>[]): Promise<unknown[]>;
  picture(): Promise<string | null>;
  onUsage(u: Usage, cost: number | null, model: string): void;
}

const uid = () => Math.random().toString(36).slice(2, 10);
const MAY = new Set(["action", "keys", "step", "click", "ray", "animate", "impulse"]);
const REMEMBER = 8;
const same = (a: string | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

interface Reply {
  say: string;
  ops: Record<string, unknown>[];
  done: boolean;
}

/** the JSON in an answer, however it's wrapped */
export function parseReply(text: string): Reply | null {
  const at = text.indexOf("{");
  if (at < 0) return null;
  for (let end = text.lastIndexOf("}"); end > at; end = text.lastIndexOf("}", end - 1)) {
    try {
      const v = JSON.parse(text.slice(at, end + 1)) as Record<string, unknown>;
      if (!v || typeof v !== "object") return null;
      const ops = Array.isArray(v.ops) ? v.ops : v.do ? [v] : v.move ? [{ do: "action", name: "move", args: { move: v.move } }] : [];
      return { say: typeof v.say === "string" ? v.say.trim().slice(0, 240) : "", ops: ops.filter((o): o is Record<string, unknown> => !!o && typeof o === "object").slice(0, 8), done: v.done === true };
    } catch {
      /* a shorter piece, then */
    }
  }
  return null;
}

function systemFor(p: PlayerAgent, all: PlayerAgent[], turns: boolean): string {
  const others = all.filter((x) => x !== p).map((x) => `${x.name}${x.human ? " (the user)" : ""}`);
  return [
    `You are “${p.name}”, ${others.length ? `in a 3D sandbox together with ${others.join(", ")}` : "on your own in a 3D sandbox"}.`,
    p.role?.trim() ? `About you:\n${p.role.trim().slice(0, 4000)}` : "",
    `Your goal: ${p.goal.trim() || (turns ? "Win." : "Explore the scene, try everything, and find what's broken.")}`,
    p.object ? `You steer the object “${p.object}”.` : "",
    `Every turn you're told what is going on. Answer with ONE JSON object and nothing else:
{"say": "one short sentence the others read", "ops": [what you do], "done": false}
Ops:
- {"do":"action","name":"<an action from the list>","args":{…}}
- {"do":"keys","keys":["w"],"seconds":1}: hold keys down. Walking: w = -z, s = +z, a = -x, d = +x, space = jump, shift = run. Driving: w = ahead, s = back, a/d = steer.
- {"do":"step","seconds":1}: wait and see · {"do":"click","id":"<object>"} · {"do":"ray","from":[x,y,z],"direction":[x,y,z]}
${turns ? "Make exactly one move per turn, with an op of kind action." : "Set done to true when your goal is reached or there's nothing more to do; then say in one or two sentences what you found."}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

const short = (v: unknown, n: number) => {
  const s = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

export async function runPlayers(players: PlayerAgent[], ctx: PlayersContext): Promise<{ runs: AgentRun[]; result: string }> {
  const runs: AgentRun[] = players.map((p) => ({ id: uid(), name: p.name, icon: p.icon, task: p.goal, status: "queued", activity: p.human ? "You" : "Waiting", log: [] }));
  const blockId = uid();
  const first = await ctx.inspect();
  const turns = first.turn != null || first.over != null;
  ctx.host.addBlock({ id: blockId, type: "agents", title: ctx.title, flow: turns ? "turns" : "parallel", agents: runs.map((r) => ({ ...r })) });
  let timer: number | null = null;
  const draw = () => {
    if (timer != null) clearTick(timer);
    timer = null;
    ctx.host.updateBlock(blockId, { agents: runs.map((r) => ({ ...r, log: [...r.log] })) } as Partial<Block>);
  };
  const soon = () => (timer ??= tickTimeout(draw, 150));

  const memory: ChatMsg[][] = players.map(() => []);
  const heard: string[][] = players.map(() => []);
  const did: string[][] = players.map(() => []);
  const news: string[] = players.map(() => "");
  const log = (i: number, text: string, status: AgentLogItem["status"] = "done") => {
    runs[i].log.push({ id: uid(), kind: "tool", text: text.slice(0, 160), status });
    if (runs[i].log.length > 80) runs[i].log.shift();
    soon();
  };
  const wait = (ms: number) =>
    new Promise<void>((r) => {
      const t = tickTimeout(r, ms);
      ctx.signal.addEventListener("abort", () => (clearTick(t), r()), { once: true });
    });

  const scene = async (i: number, s: SceneState): Promise<string> => {
    const p = players[i];
    const lines: string[] = [];
    if (s.turn) lines.push(`It's your turn (${s.turn}).`);
    if (s.actions.some((a) => a.name === "legal_moves")) {
      const [x] = (await ctx.control([{ do: "action", name: "legal_moves" }])) as [{ board?: string; moves?: string[] }];
      if (x?.board) lines.push(x.board);
      if (x?.moves) lines.push(`Legal moves: ${x.moves.join(" ")}`);
    }
    lines.push(`State: ${short(s.state, 1800)}`);
    if (s.hud) lines.push(`On screen: ${s.hud}`);
    if (s.actions.length) lines.push(`Actions:\n${s.actions.map((a) => `- ${a.name}: ${a.what}`).join("\n")}`);
    const objects = s.objects.filter((o) => !o.id.startsWith("chess:"));
    if (!turns || objects.length < 12)
      lines.push(`Objects: ${objects.slice(0, 45).map((o) => `${o.id}${o.id === p.object ? " (you)" : ""} [${o.position.map((x) => Math.round(x * 10) / 10).join(", ")}]${o.velocity && Math.hypot(...o.velocity) > 0.2 ? ` moving ${o.velocity.map((x) => Math.round(x * 10) / 10).join(", ")}` : ""}`).join("; ")}`);
    if (s.collisions.length && !turns) lines.push(`Recent collisions: ${s.collisions.join("; ")}`);
    if (s.errors.length) lines.push(`Errors in the scene: ${s.errors.join("; ")}`);
    if (heard[i].length) lines.push(`The others said:\n${heard[i].slice(-5).join("\n")}`);
    if (news[i]) lines.push(`What your last move did: ${news[i]}`);
    heard[i] = [];
    news[i] = "";
    return lines.join("\n\n");
  };

  /** ask one player what to do; null when its model can't be reached */
  const think = async (i: number, s: SceneState, note = ""): Promise<Reply | null> => {
    const p = players[i];
    const r = runs[i];
    r.status = "running";
    r.activity = "Thinking";
    r.startedAt ??= Date.now();
    soon();
    const content = `${await scene(i, s)}${note ? `\n\n${note}` : ""}`;
    const attachments: Attachment[] = [];
    if (p.model.vision && !turns) {
      const url = await ctx.picture().catch(() => null);
      if (url) attachments.push({ id: uid(), name: "view.jpg", kind: "image", mime: "image/jpeg", size: Math.round(url.length * 0.75), dataUrl: url });
    }
    const history = [...memory[i], { role: "user", content, attachments } as ChatMsg];
    const out = await completeOnce({ provider: p.model.provider, providerName: p.model.providerName, config: p.model.config, model: p.model.model, system: systemFor(p, players, turns), history, vision: p.model.vision, effort: turns ? p.model.effort : undefined, signal: ctx.signal });
    const cost = costOf(p.model.price, out.usage);
    ctx.onUsage(out.usage, cost, p.model.model);
    r.tokens = (r.tokens ?? 0) + out.usage.input + out.usage.cacheRead + out.usage.cacheWrite + out.usage.output;
    r.cost = r.cost === null || cost == null ? null : (r.cost ?? 0) + cost;
    // pictures aren't worth remembering
    memory[i] = [...memory[i], { role: "user", content: content.slice(0, 1500) } as ChatMsg, { role: "assistant", content: out.text.slice(0, 1200) || "…" } as ChatMsg].slice(-REMEMBER);
    return parseReply(out.text) ?? { say: "", ops: [], done: false };
  };

  const act = async (i: number, reply: Reply): Promise<unknown[]> => {
    const p = players[i];
    const ops = reply.ops
      .filter((o) => MAY.has(String(o.do)))
      .map((o) => (p.object && ["keys", "impulse", "animate"].includes(String(o.do)) ? { ...o, id: p.object } : o));
    const results = ops.length ? await ctx.control(ops) : [];
    news[i] = short(results, 700);
    const what = ops.map((o) => (o.do === "action" ? (typeof o.args === "object" && o.args && "move" in o.args ? String((o.args as { move: unknown }).move) : String(o.name)) : o.do === "keys" ? `${(Array.isArray(o.keys) ? o.keys : []).join("+")} for ${o.seconds ?? 0.5} s` : String(o.do))).join(", ");
    const bad = results.some((x) => x && typeof x === "object" && "error" in x);
    if (what || reply.say) log(i, [what, reply.say && `“${reply.say}”`].filter(Boolean).join("  "), bad ? "failed" : "done");
    if (!bad && what) did[i].push(what);
    if (reply.say && !bad) players.forEach((_, j) => j !== i && heard[j].push(`${p.name}: ${reply.say}`));
    runs[i].activity = reply.say || what || "Thinking";
    soon();
    return results;
  };
  const fail = (i: number, e: unknown) => {
    runs[i].status = ctx.signal.aborted ? "stopped" : "failed";
    runs[i].error = ((e as Error)?.message ?? "It stopped unexpectedly.").slice(0, 400);
    runs[i].activity = ctx.signal.aborted ? "Stopped" : runs[i].error!;
  };

  let result = "";
  if (turns) {
    const sideOf = new Map<string, number>();
    const whose = (turn: string): number => {
      const k = turn.toLowerCase();
      if (!sideOf.has(k)) {
        const taken = new Set(sideOf.values());
        let i = players.findIndex((p, j) => !taken.has(j) && same(p.side, turn));
        if (i < 0) i = players.findIndex((p, j) => !taken.has(j) && !p.side && p.name.toLowerCase().includes(k));
        if (i < 0) i = players.findIndex((p, j) => !taken.has(j) && !p.side);
        sideOf.set(k, i);
      }
      return sideOf.get(k)!;
    };
    let moves = 0;
    try {
      while (!ctx.signal.aborted && moves < ctx.limit) {
        const s = await ctx.inspect();
        if (s.over || !s.turn) {
          result = s.over ?? "The game ended.";
          break;
        }
        const i = whose(s.turn);
        runs.forEach((r, j) => {
          if (j !== i && r.status === "running") {
            r.status = "queued";
            r.activity = "Waiting";
          }
        });
        const moved = async () => {
          const n = await ctx.inspect();
          return n.turn !== s.turn || !!n.over || short(n.state, 4000) !== short(s.state, 4000);
        };
        if (i < 0 || players[i].human) {
          // the user's move
          if (i >= 0) {
            runs[i].status = "running";
            runs[i].activity = "Your move: click a piece, then a square";
          }
          soon();
          while (!ctx.signal.aborted && !(await moved())) await wait(400);
          moves++;
          continue;
        }
        let ok = false;
        let note = "";
        for (let tries = 0; tries < 3 && !ok && !ctx.signal.aborted; tries++) {
          const reply = await think(i, s, note);
          if (!reply) break;
          const results = await act(i, reply);
          ok = await moved();
          const err = results.find((x): x is { error: string } => !!x && typeof x === "object" && "error" in x);
          note = err ? `That didn't work: ${short(err.error, 900)}` : 'Nothing happened. Answer with JSON like {"say":"…","ops":[{"do":"action","name":"move","args":{"move":"e4"}}]}.';
        }
        if (!ok && !ctx.signal.aborted) {
          // three bad answers in a row: one at random, so the game goes on
          const [x] = s.actions.some((a) => a.name === "legal_moves") ? ((await ctx.control([{ do: "action", name: "legal_moves" }])) as [{ moves?: string[] }]) : [{} as { moves?: string[] }];
          const any = x?.moves?.length ? x.moves[Math.floor(Math.random() * x.moves.length)] : null;
          if (!any) throw Object.assign(new Error(`${players[i].name} couldn't find a move.`), { player: i });
          await ctx.control([{ do: "action", name: "move", args: { move: any } }]);
          log(i, `${any}  (picked for it: its own answers weren't legal moves)`);
          did[i].push(any);
        }
        moves++;
        // time to watch the piece land
        await wait(700);
      }
      if (!result) result = ctx.signal.aborted ? "Stopped." : `Stopped after ${ctx.limit} moves.`;
    } catch (e) {
      const i = runs.findIndex((r) => r.status === "running");
      fail(Math.max(0, i), e);
      result = ctx.signal.aborted ? "Stopped." : `The game stopped: ${(e as Error).message}`;
    }
    runs.forEach((r, i) => {
      if (r.status === "failed") return;
      r.status = ctx.signal.aborted ? "stopped" : "done";
      r.activity = result;
      if (did[i].length) r.report = `${result}\n\nMoves: ${did[i].join(", ")}`;
      r.endedAt = Date.now();
    });
  } else {
    await Promise.all(
      players.map(async (p, i) => {
        if (p.human) {
          runs[i].status = "done";
          runs[i].activity = "You";
          return;
        }
        try {
          let last = "";
          for (let n = 0; n < ctx.limit && !ctx.signal.aborted; n++) {
            const s = await ctx.inspect();
            if (s.over) {
              result = s.over;
              break;
            }
            const reply = await think(i, s, n === ctx.limit - 1 ? "This is your last turn: set done to true and sum up what you found." : "");
            if (!reply) break;
            await act(i, reply);
            last = reply.say || last;
            if (reply.done) break;
          }
          runs[i].status = ctx.signal.aborted ? "stopped" : "done";
          runs[i].activity = "Done";
          runs[i].report = [last, did[i].length ? `What it did: ${did[i].join(", ")}` : ""].filter(Boolean).join("\n\n");
        } catch (e) {
          fail(i, e);
        }
        runs[i].endedAt = Date.now();
        soon();
      })
    );
    result ||= ctx.signal.aborted ? "Stopped." : "Everyone is done.";
  }
  draw();
  return { runs, result };
}
