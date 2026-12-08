/* Agent Teams: who is on the team, and in which order they work. */

import { useState } from "react";
import { kindOf, labelOf, modelListFor, formatModelDisplayName } from "@/core/providers";
import { BUDDY_LOGO_ICON, type TeamConfig, type TeamMember } from "@/core/types";
import { useStore } from "@/state/store";
import { BuddyAvatar } from "../BrandLogo";
import { connectedProviders } from "../ComposerExtras";
import { IconChevron, IconPlus, IconTrash } from "../icons";
import { Select } from "../pickers";
import { Button, cx, DraftInput, DraftTextarea, Field, inputCls, Segmented } from "../primitives";

export const newMember = (p: Partial<TeamMember> = {}): TeamMember => ({ id: Math.random().toString(36).slice(2, 10), name: "New agent", icon: "🤖", role: "", ...p });

const member = (icon: string, name: string, role: string) => newMember({ icon, name, role });

export const TEAM_TEMPLATES: { icon: string; name: string; mission: string; line: string; team: () => TeamConfig }[] = [
  {
    icon: "🏗️",
    name: "Build crew",
    mission: "Build working software from a short description: sound structure, complete code, checked before it's handed over.",
    line: "An architect designs it, a builder writes it, and a reviewer sends it back until it's right.",
    team: () => ({
      flow: "sequence",
      rounds: 2,
      members: [
        member("📐", "Architect", "You design. Look at what exists, decide the structure, files, data and interfaces, and write them down in docs/design.md so the Builder can work from it. Don't write the code itself."),
        member("🔨", "Builder", "You build. Follow the Architect's design and write complete, working code. Run the checks and the preview, and fix what breaks before you report."),
        member("🔍", "QA Reviewer", "You review. Read the code and run the checks and the preview. Look for bugs, missing parts and rough edges a user would notice. Fix small things yourself; report the rest precisely."),
      ],
    }),
  },
  {
    icon: "🔭",
    name: "Research desk",
    mission: "Research a question from several sides at once and write one clear, sourced answer.",
    line: "Three researchers look at different sides at the same time, and their findings become one report.",
    team: () => ({
      flow: "parallel",
      rounds: 1,
      members: [
        member("📊", "Facts", "Find the numbers, dates and primary sources. Give a link for every claim."),
        member("⚖️", "Other side", "Look for the strongest evidence against the obvious answer: criticism, failures, alternatives. Give links."),
        member("🧭", "Practice", "Find out how people actually do this: experience reports, costs, pitfalls, what they'd do differently. Give links."),
      ],
    }),
  },
  {
    icon: "✍️",
    name: "Writers' room",
    mission: "Write texts that are clear, correct and pleasant to read.",
    line: "One drafts, one checks the facts, one edits.",
    team: () => ({
      flow: "sequence",
      rounds: 1,
      members: [
        member("✏️", "Drafter", "Write a complete first draft and save it as a file. Say the important thing first."),
        member("🔎", "Fact checker", "Check every claim in the draft on the web. Correct what's wrong in the file, and list what you couldn't confirm."),
        member("✂️", "Editor", "Edit the file: cut what isn't needed, fix the rhythm, keep the writer's voice. Report what you changed."),
      ],
    }),
  },
];

export function TeamTab({ sid, team }: { sid: string; team: TeamConfig }) {
  const update = useStore((s) => s.updateBuddy);
  const others = useStore((s) => s.sessions);
  const [open, setOpen] = useState<string | null>(null);
  const set = (p: Partial<TeamConfig>) => update(sid, { team: { ...team, ...p } });
  const setMember = (id: string, p: Partial<TeamMember>) => set({ members: team.members.map((m) => (m.id === id ? { ...m, ...p } : m)) });
  const move = (i: number, d: number) => {
    const next = [...team.members];
    const [m] = next.splice(i, 1);
    next.splice(i + d, 0, m);
    set({ members: next });
  };
  const full = team.members.length >= 8;
  const buddies = others.filter((s) => s.buddy && !s.buddy.team && s.id !== sid);

  return (
    <div className="space-y-4">
      <Field label="How they work" hint={team.flow === "sequence" ? "Each one sees what the ones before it did." : "Everyone starts at once on the same task, then the results are put together."}>
        <Segmented
          value={team.flow}
          onChange={(flow) => set({ flow })}
          options={[
            { value: "sequence", label: "One after another" },
            { value: "parallel", label: "At the same time" },
          ]}
        />
      </Field>
      {team.flow === "sequence" && team.members.length > 1 && (
        <Field label="Review" hint="The last agent can send the work back to the others.">
          <Select
            ariaLabel="Review rounds"
            value={String(team.rounds)}
            onChange={(v) => set({ rounds: Number(v) })}
            options={[
              { value: "1", label: "No, go through once" },
              { value: "2", label: "Once" },
              { value: "3", label: "Up to twice" },
            ]}
          />
        </Field>
      )}
      <div>
        <div className="mb-1.5 text-[12.5px] font-medium">Agents</div>
        <ol className="overflow-hidden rounded-xl border border-line">
          {team.members.map((m, i) => (
            <li key={m.id} className={cx(i > 0 && "border-t border-line")}>
              <button onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-hover">
                <BuddyAvatar icon={m.icon} size={17} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{m.name}</span>
                  <span className="block truncate text-[11px] text-faint">{m.role || "No instructions yet"}</span>
                </span>
                <IconChevron size={12} className={cx("flex-none text-dim transition-transform", open === m.id && "rotate-90")} />
              </button>
              {open === m.id && (
                <div className="space-y-3 border-t border-line bg-bg/40 px-3 py-3">
                  <div className="flex gap-2">
                    <DraftInput className={inputCls} style={{ width: 52, textAlign: "center" }} value={m.icon === BUDDY_LOGO_ICON ? "⚡" : m.icon} aria-label="Icon" onCommit={(v) => setMember(m.id, { icon: v.trim().slice(0, 8) || "🤖" })} />
                    <DraftInput className={inputCls} value={m.name} aria-label="Name" onCommit={(v) => setMember(m.id, { name: v.trim().slice(0, 40) || "Agent" })} />
                  </div>
                  <DraftTextarea
                    className="min-h-[96px] w-full resize-y rounded-lg border border-line-strong bg-bg px-3 py-2 text-[12.5px] leading-relaxed text-fg outline-none focus:border-tint/30"
                    value={m.role}
                    aria-label="Instructions"
                    onCommit={(v) => setMember(m.id, { role: v })}
                    placeholder="What this agent is good at and how it should work."
                  />
                  <MemberModel m={m} onChange={(p) => setMember(m.id, p)} />
                  <div className="flex gap-1.5">
                    <Button size="sm" disabled={i === 0} onClick={() => move(i, -1)}>
                      Move up
                    </Button>
                    <Button size="sm" disabled={i === team.members.length - 1} onClick={() => move(i, 1)}>
                      Move down
                    </Button>
                    <Button size="sm" className="ml-auto" disabled={team.members.length < 2} onClick={() => set({ members: team.members.filter((x) => x.id !== m.id) })}>
                      <IconTrash size={12} /> Remove
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button
            size="sm"
            disabled={full}
            onClick={() => {
              const m = newMember();
              set({ members: [...team.members, m] });
              setOpen(m.id);
            }}
          >
            <IconPlus size={12} /> Add agent
          </Button>
          {buddies.length > 0 && !full && (
            <Select
              size="sm"
              ariaLabel="Add one of your SparkBuddies"
              width={240}
              placeholder="Add a SparkBuddy"
              value=""
              onChange={(id) => {
                const b = buddies.find((x) => x.id === id)?.buddy;
                if (b) set({ members: [...team.members, newMember({ name: b.name, icon: b.icon, role: b.mission, provider: b.provider, model: b.model })] });
              }}
              options={buddies.map((x) => ({ value: x.id, label: x.buddy!.name }))}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function MemberModel({ m, onChange }: { m: TeamMember; onChange: (p: Partial<TeamMember>) => void }) {
  const providers = useStore((s) => s.settings.providers);
  const SAME = "__team__";
  const options = connectedProviders(providers).flatMap((k) => modelListFor(kindOf(k), providers[k]).slice(0, 150).map((x) => ({ value: `${k}|${x.id}`, label: x.label, text: `${x.label} ${x.id}`, hint: labelOf(k, providers[k]) })));
  return (
    <Select
      size="sm"
      ariaLabel="Model"
      searchable
      value={m.provider && m.model ? `${m.provider}|${m.model}` : SAME}
      placeholder={m.model ? formatModelDisplayName(m.model) : "The team's model"}
      onChange={(v) => {
        const [provider, ...rest] = v.split("|");
        onChange(v === SAME ? { provider: undefined, model: undefined } : { provider, model: rest.join("|") });
      }}
      options={[{ value: SAME, label: "The team's model" }, ...options]}
    />
  );
}
