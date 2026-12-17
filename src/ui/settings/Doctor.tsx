/* Token Doctor: one line per skill or mod on what it costs, and a summary on top. */

import { HISTORY_LEVELS, type HistoryLevel } from "@/core/agent/context";
import { formatUsd } from "@/core/pricing";
import type { ModManifest } from "@/core/mods/mod";
import type { Skill } from "@/core/skills/skills";
import { busyMod, heavySkill, resetDoctor, tokensOf, useDoctor } from "@/state/doctor";
import { dataKey } from "@/state/mods";
import { useStore } from "@/state/store";
import { IconPulse } from "../icons";
import { cx, formatTokens } from "../primitives";

const ago = (t: number) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

/** under a skill in Settings → Skills */
export function SkillDoctor({ skill }: { skill: Skill }) {
  const s = useDoctor((d) => d.skills[skill.id]);
  const listing = tokensOf(`- ${skill.name}: ${skill.description}\n`);
  const full = tokensOf(skill.body) + 20;
  const heavy = heavySkill(s) || full > 3000;
  return (
    <div className={cx("mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[11px] tabular-nums", heavy ? "text-warn" : "text-dim")}>
      <IconPulse size={11} />
      <span title="What it adds to every run while it's on (its line in the skills list)">{skill.macro ? "only when typed" : skill.enabled ? `~${listing} tokens a run` : "off: 0 tokens"}</span>
      <span title="What a run that uses it sends">~{formatTokens(full)} when used</span>
      {s && (
        <>
          <span>
            used {s.uses}× in {s.sessions.length} conversation{s.sessions.length === 1 ? "" : "s"}
          </span>
          <span title="Everything it added, in all">~{formatTokens(s.tokens)} in all{s.cost > 0 ? ` · ${formatUsd(s.cost)}` : ""}</span>
          <span>last used {ago(s.uses ? s.last : 0)}</span>
        </>
      )}
      {heavy && <span className="font-medium">heavy: shorten its instructions</span>}
    </div>
  );
}

const LEVEL: Record<HistoryLevel, string> = { full: "the whole conversation", standard: "the usual amount of history", low: "only recent history" };

/** under a mod in Settings → Mods */
export function ModDoctor({ manifest, enabled, stopped, safeMode }: { manifest: ModManifest; enabled: boolean; stopped: boolean; safeMode: boolean }) {
  const m = useDoctor((d) => d.mods[manifest.id]);
  const mine = useStore((s) => s.settings.historyLevel);
  const pace = manifest.pacing.history as HistoryLevel | undefined;
  let bytes = 0;
  try {
    bytes = (localStorage.getItem(dataKey(manifest.id)) ?? "").length;
  } catch {
    /* none */
  }
  const live = enabled && !stopped && !safeMode;
  const minute = m && Date.now() - m.minuteAt < 60_000 ? m.minute : 0;
  const more = pace && HISTORY_LEVELS.indexOf(pace) < HISTORY_LEVELS.indexOf(mine);
  return (
    <div className={cx("mt-1 flex flex-wrap items-center gap-x-2.5 text-[11px] tabular-nums", busyMod(m) || more ? "text-warn" : "text-dim")}>
      <IconPulse size={11} />
      <span>{live ? (minute ? `running · ${minute} calls this minute` : "running · idle") : stopped ? "stopped: no load" : safeMode ? "safe mode: no load" : "off: no load"}</span>
      <span title="Mods run in their own sandbox and add nothing to what's sent to the model">
        {pace && pace !== mine ? `tokens: sends ${LEVEL[pace]}${more ? " (more than your setting)" : " (less than your setting)"}` : "tokens: adds none"}
      </span>
      {m && (
        <span>
          {m.calls.toLocaleString()} calls{m.refused ? ` · ${m.refused} refused` : ""} · last {ago(m.last)}
        </span>
      )}
      {bytes > 0 && <span>stores {bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`}</span>}
      {busyMod(m) && <span className="font-medium">busy: it calls Spark a lot</span>}
    </div>
  );
}

/** the summary above the list */
export function DoctorSummary({ kind }: { kind: "skills" | "mods" }) {
  const d = useDoctor();
  const since = new Date(d.since).toLocaleDateString();
  if (kind === "skills") {
    const list = Object.values(d.skills);
    const tokens = list.reduce((n, s) => n + s.tokens, 0);
    const cost = list.reduce((n, s) => n + s.cost, 0);
    const uses = list.reduce((n, s) => n + s.uses, 0);
    return (
      <Box onReset={list.length ? resetDoctor : undefined}>
        Skills added ~{formatTokens(tokens)} tokens{cost > 0 ? ` (${formatUsd(cost)})` : ""} and were used {uses}× since {since}. A skill that's on costs its one-line description on every run; its instructions are sent only when it's used.
      </Box>
    );
  }
  const list = Object.values(d.mods);
  const calls = list.reduce((n, m) => n + m.calls, 0);
  return (
    <Box onReset={list.length ? resetDoctor : undefined}>
      Mods send nothing to the model: they run in their own sandbox. What they cost is work on this computer ({calls.toLocaleString()} calls to Spark since {since}), and a mod that changes pacing changes how much of each conversation is sent.
    </Box>
  );
}

function Box({ children, onReset }: { children: React.ReactNode; onReset?: () => void }) {
  return (
    <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line bg-raised px-4 py-3 text-[12px] leading-relaxed text-muted">
      <IconPulse size={14} className="mt-0.5 flex-none text-spark" />
      <div className="min-w-0 flex-1">
        <span className="font-medium text-fg">Token Doctor · </span>
        {children}
      </div>
      {onReset && (
        <button onClick={onReset} className="flex-none text-[11.5px] text-faint underline underline-offset-2 hover:text-fg">
          Reset
        </button>
      )}
    </div>
  );
}
