/* Several agents in one scene: who they are, what they want, and off they go. */

import { useMemo } from "react";
import type { SceneDoc } from "@/sandbox3d/types";
import { useSandbox, useSceneUi, type PlaySetup, type Player } from "@/state/sandbox";
import { useStore } from "@/state/store";
import { IconPlus, IconStop, IconX } from "../icons";
import { Select } from "../pickers";
import { Button, cx, DraftInput, DraftTextarea, IconButton, inputCls } from "../primitives";
import { NumberBox } from "./SceneDock";

const uid = () => Math.random().toString(36).slice(2, 8);

const chess = (you: boolean): PlaySetup => ({
  limit: 160,
  players: [
    you ? { id: "white", name: "You", goal: "Win", side: "White", human: true } : { id: "white", name: "Agent White", goal: "Win with White. Develop fast, control the centre and attack the king.", side: "White" },
    { id: "black", name: "Agent Black", goal: "Win with Black. Defend well and wait for a mistake.", side: "Black" },
  ],
});
const testers = (scene: SceneDoc): PlaySetup => {
  const steered = scene.objects.filter((o) => o.control).map((o) => o.id);
  return {
    limit: 14,
    players: [
      { id: "explorer", name: "Explorer", goal: "Go everywhere you can and find places that look wrong or where you get stuck.", object: steered[0] },
      { id: "breaker", name: "Breaker", goal: "Push, hit and knock over everything, and find what breaks or behaves oddly.", object: steered[1] ?? steered[0] },
    ],
  };
};

export function PlayersDock({ sid, scene }: { sid: string; scene: SceneDoc }) {
  const ui = useSceneUi(sid);
  const patch = useSandbox((s) => s.patch);
  const start = useStore((s) => s.startPlayers);
  const stop = useStore((s) => s.stop);
  const running = useStore((s) => s.running === sid);
  const sessions = useStore((s) => s.sessions);
  const buddies = useMemo(() => sessions.filter((s) => s.buddy && !s.buddy.team).map((s) => ({ value: s.id, label: s.buddy!.name })), [sessions]);
  const isChess = scene.game === "chess";
  const setup = ui.setup ?? (isChess ? chess(false) : testers(scene));
  const set = (s: PlaySetup) => patch(sid, { setup: s });
  const change = (id: string, p: Partial<Player>) => set({ ...setup, players: setup.players.map((x) => (x.id === id ? { ...x, ...p } : x)) });
  const steered = scene.objects.filter((o) => o.control).map((o) => o.id);
  const presets: [string, PlaySetup][] = isChess
    ? [
        ["Agent against agent", chess(false)],
        ["You against an agent", chess(true)],
      ]
    : [["Two testers", testers(scene)]];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <p className="px-3 pt-3 text-[12.5px] leading-relaxed text-faint">
          {isChess ? "Two agents play a full game, or you play one of the sides." : "Agents enter the scene together, each with a goal. They see what happens, act, and report what they found."}
        </p>
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-line px-3 pb-2.5 pt-2 text-[12.5px]">
          {presets.map(([label, s]) => (
            <button key={label} onClick={() => set(s)} className="text-muted underline decoration-line-strong underline-offset-4 hover:text-fg">
              {label}
            </button>
          ))}
        </div>
        <ul>
          {setup.players.map((p) => (
            <li key={p.id} className="grid gap-1.5 border-b border-line p-3">
              <div className="flex gap-1">
                <DraftInput value={p.name} onCommit={(name) => change(p.id, { name })} className={cx(inputCls, "h-8 text-[13px] font-medium")} aria-label="Name" />
                <IconButton onClick={() => set({ ...setup, players: setup.players.filter((x) => x.id !== p.id) })} aria-label={`Remove ${p.name}`} title="Remove">
                  <IconX size={13} />
                </IconButton>
              </div>
              {p.human ? (
                <p className="text-[12.5px] text-faint">You play {p.side ?? "along"}: click a piece, then a square.</p>
              ) : (
                <>
                  <DraftTextarea value={p.goal} onCommit={(goal) => change(p.id, { goal })} rows={3} className={cx(inputCls, "h-auto resize-none py-1.5 text-[12.5px] leading-snug")} aria-label={`What ${p.name} tries to do`} placeholder="What it tries to do" />
                  {buddies.length > 0 && <Select size="sm" ariaLabel="Who plays" value={p.buddy ?? "spark"} onChange={(v) => change(p.id, { buddy: v === "spark" ? undefined : v })} options={[{ value: "spark", label: "Spark" }, ...buddies]} />}
                  {!isChess && steered.length > 0 && <Select size="sm" ariaLabel="What it steers" value={p.object ?? "none"} onChange={(v) => change(p.id, { object: v === "none" ? undefined : v })} options={[{ value: "none", label: "Steers nothing" }, ...steered.map((id) => ({ value: id, label: `Steers ${id}` }))]} />}
                </>
              )}
            </li>
          ))}
        </ul>
        {setup.players.length < 6 && !isChess && (
          <button onClick={() => set({ ...setup, players: [...setup.players, { id: uid(), name: `Player ${setup.players.length + 1}`, goal: "" }] })} className="flex items-center gap-1.5 px-3 py-2.5 text-[12.5px] text-muted hover:text-fg">
            <IconPlus size={13} /> Add a player
          </button>
        )}
      </div>
      <div className="flex flex-none items-center gap-2 border-t border-line p-3 text-[12px] text-faint">
        Up to
        <span className="w-14">
          <NumberBox label={isChess ? "Most moves" : "Most steps"} step={1} min={1} value={setup.limit} onChange={(limit) => set({ ...setup, limit: Math.round(limit) })} />
        </span>
        <span className="flex-1">{isChess ? "moves" : "steps"}</span>
        {running ? (
          <Button size="sm" variant="danger" onClick={() => stop()}>
            <IconStop size={12} /> Stop
          </Button>
        ) : (
          <Button size="sm" variant="primary" disabled={!setup.players.some((p) => !p.human)} onClick={() => start(setup)}>
            Start
          </Button>
        )}
      </div>
    </div>
  );
}
