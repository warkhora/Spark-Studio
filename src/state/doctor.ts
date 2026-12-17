/* Token Doctor: what each skill and mod costs.
   Skills: every run lists the enabled ones in the system prompt (a line each), and a skill that's
   used sends all its instructions. Mods: they run in their own sandbox and send nothing to the
   model, except that a mod's pacing changes how much of a conversation is sent.
   Estimates only (characters / 4), kept per account in localStorage. */

import { create } from "zustand";
import { load, save } from "./persist";

const KEY = "spark.doctor";

export interface SkillStat {
  /** runs it was listed in */
  runs: number;
  /** times its instructions were sent (/name or load_skill) */
  uses: number;
  /** estimated input tokens it added, in all */
  tokens: number;
  /** estimated USD at the price of the model each run used */
  cost: number;
  /** conversations it was used in (last few) */
  sessions: string[];
  last: number;
}

export interface ModStat {
  /** SparkModAPI calls */
  calls: number;
  /** calls Spark refused */
  refused: number;
  /** calls in the current minute, for the live load */
  minute: number;
  minuteAt: number;
  last: number;
}

interface Doctor {
  skills: Record<string, SkillStat>;
  mods: Record<string, ModStat>;
  since: number;
}

const blank = (): Doctor => ({ skills: {}, mods: {}, since: Date.now() });
const read = (): Doctor => {
  const d = load<Doctor | null>(KEY, null);
  return d && typeof d === "object" && d.skills && d.mods ? d : blank();
};

export const useDoctor = create<Doctor>(read);

let timer: ReturnType<typeof setTimeout> | null = null;
useDoctor.subscribe((s) => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => save(KEY, s, 200_000), 1500);
});

export const tokensOf = (text: string) => Math.ceil(text.length / 4);
const emptySkill = (): SkillStat => ({ runs: 0, uses: 0, tokens: 0, cost: 0, sessions: [], last: 0 });

/** one run: these skills were listed, these were used. pricePerM: the model's input price per million tokens */
export function noteSkillRun(sid: string, listed: { id: string; name: string; description: string }[], used: { id: string; body: string }[], pricePerM: number | null): void {
  if (!listed.length && !used.length) return;
  useDoctor.setState((d) => {
    const skills = { ...d.skills };
    const add = (id: string, tokens: number, use: boolean) => {
      const s = { ...(skills[id] ?? emptySkill()) };
      s.tokens += tokens;
      s.cost += pricePerM ? (tokens * pricePerM) / 1e6 : 0;
      if (use) {
        s.uses += 1;
        s.sessions = [sid, ...s.sessions.filter((x) => x !== sid)].slice(0, 8);
      } else s.runs += 1;
      s.last = Date.now();
      skills[id] = s;
    };
    for (const k of listed) add(k.id, tokensOf(`- ${k.name}: ${k.description}\n`), false);
    for (const k of used) add(k.id, tokensOf(k.body) + 20, true);
    return { skills };
  });
}

/** a skill the model loaded itself */
export function noteSkillLoad(sid: string, id: string, text: string, pricePerM: number | null): void {
  noteSkillRun(sid, [], [{ id, body: text }], pricePerM);
}

export function noteModCall(id: string, ok: boolean): void {
  useDoctor.setState((d) => {
    const now = Date.now();
    const m = d.mods[id] ?? { calls: 0, refused: 0, minute: 0, minuteAt: now, last: 0 };
    const fresh = now - m.minuteAt > 60_000;
    return { mods: { ...d.mods, [id]: { calls: m.calls + 1, refused: m.refused + (ok ? 0 : 1), minute: fresh ? 1 : m.minute + 1, minuteAt: fresh ? now : m.minuteAt, last: now } } };
  });
}

export function forgetStat(kind: "skills" | "mods", id: string): void {
  useDoctor.setState((d) => {
    const next = { ...d[kind] };
    delete next[id];
    return { [kind]: next } as Partial<Doctor>;
  });
}

export const resetDoctor = () => useDoctor.setState(blank());

/** "heavy": worth a look */
export const heavySkill = (s: SkillStat | undefined) => !!s && (s.tokens / Math.max(1, s.runs + s.uses) > 1500 || s.tokens > 200_000);
export const busyMod = (m: ModStat | undefined) => !!m && Date.now() - m.minuteAt < 60_000 && m.minute > 120;
