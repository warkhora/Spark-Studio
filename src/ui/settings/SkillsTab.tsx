/* Settings → Skills: a global library of Claude-compatible SKILL.md workflows,
   plus a read-only view of the skills discovered in the current workspace. */

import { DoctorSummary, SkillDoctor } from "./Doctor";
import { memo, useMemo, useRef, useState } from "react";
import { discoverProject, parseSkillMd, skillSlug, toSkillMd, type Skill } from "@/core/skills/skills";
import { useMarket } from "@/state/market";
import { useActiveSession, useStore } from "@/state/store";
import { IconDownload, IconPlus, IconTrash, IconUpload } from "../icons";
import { Button, cx, Field, inputCls, Toggle } from "../primitives";

const uid = () => Math.random().toString(36).slice(2, 12);

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export const SkillsTab = memo(function SkillsTab() {
  const skills = useStore((s) => s.settings.skills);
  const upsert = useStore((s) => s.upsertSkill);
  const remove = useStore((s) => s.deleteSkill);
  const toast = useStore((s) => s.toast);
  const saveWorkflow = useStore((s) => s.saveWorkflowAsSkill);
  const setModal = useStore((s) => s.setModal);
  const publish = useMarket((s) => s.publish);
  const files = useStore((s) => s.files);
  const session = useActiveSession();
  const project = useMemo(() => (session.mode === "code" || session.mode === "cowork" ? discoverProject(files) : { skills: [], rules: [] }), [files, session.mode]);
  const [editing, setEditing] = useState<Skill | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const importFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    let n = 0;
    for (const f of Array.from(list)) {
      if (f.size > 200_000) continue;
      const parsed = parseSkillMd(await f.text(), f.name.replace(/\.md$/i, "").replace(/^SKILL$/i, "imported-skill"));
      const existing = useStore.getState().settings.skills.find((s) => s.name === parsed.name);
      upsert({ id: existing?.id ?? uid(), ...parsed, enabled: true, source: "global" });
      n++;
    }
    toast(n ? `Imported ${n} skill${n > 1 ? "s" : ""}.` : "No SKILL.md files imported.", n ? "success" : "error");
  };

  if (editing) return <SkillEditor skill={editing} onDone={() => setEditing(null)} />;

  return (
    <div className="p-6">
      <p className="mb-4 text-[12.5px] text-faint">
        Skills are reusable workflows in Claude's <span className="font-mono text-muted">SKILL.md</span> format (frontmatter with name, description and triggers, then Markdown
        instructions). Run one with <span className="font-mono text-muted">/skill-name</span>; Spark also activates a skill when its name or a trigger phrase appears in your message,
        and the agent can load any listed skill on its own.
      </p>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => setEditing({ id: uid(), name: "", description: "", triggers: [], body: "", enabled: true, source: "global" })}>
          <IconPlus size={13} /> New skill
        </Button>
        <Button size="sm" onClick={() => setEditing({ id: uid(), name: "", description: "", triggers: [], body: "", enabled: true, source: "global", macro: true })}>
          <IconPlus size={13} /> New macro
        </Button>
        <Button size="sm" onClick={() => fileInput.current?.click()}>
          Import SKILL.md
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setModal(null);
            saveWorkflow();
          }}
          disabled={session.history.length < 2}
          title={session.history.length < 2 ? "Do some work in this session first" : "Ask the agent to turn this session's workflow into a skill"}
        >
          Save this session's workflow as a skill
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept=".md,text/markdown"
          multiple
          className="hidden"
          onChange={(e) => {
            void importFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {skills.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line py-8 text-center text-[12.5px] text-faint">
          No skills yet. Write one, or{" "}
          <button
            className="text-muted underline underline-offset-2 hover:text-fg"
            onClick={() => {
              setModal(null);
              useMarket.getState().show(null);
              useStore.getState().setView("market");
            }}
          >
            find one in the Marketplace
          </button>
          .
        </div>
      ) : (
        <>
        <DoctorSummary kind="skills" />
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {skills.map((s) => (
            <li key={s.id} className="flex items-center gap-3 px-4 py-3">
              <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(s)}>
                <div className="font-mono text-[13px] text-fg">
                  /{s.name}
                  {s.macro && <span className="ml-2 rounded border border-line px-1 font-sans text-[10.5px] text-faint">macro</span>}
                </div>
                <div className="truncate text-[12px] text-faint">{s.description || "(no description)"}</div>
                {s.triggers.length > 0 && <div className="truncate text-[11px] text-dim">triggers: {s.triggers.join(", ")}</div>}
                <SkillDoctor skill={s} />
              </button>
              <button onClick={() => download(`${s.name}.SKILL.md`, toSkillMd(s))} className="text-dim hover:text-fg" aria-label={`Export ${s.name}`} title="Export SKILL.md">
                <IconDownload size={14} />
              </button>
              <button
                onClick={() => {
                  setModal(null);
                  publish({ type: "skill", skillId: s.id });
                }}
                className="text-dim hover:text-fg"
                aria-label={`Publish ${s.name}`}
                title="Publish to the Marketplace"
              >
                <IconUpload size={14} />
              </button>
              <Toggle checked={s.enabled} onChange={(v) => upsert({ ...s, enabled: v })} label={`Enable ${s.name}`} />
              <button onClick={() => remove(s.id)} className="text-dim hover:text-bad" aria-label={`Delete ${s.name}`}>
                <IconTrash size={13} />
              </button>
            </li>
          ))}
        </ul>
        </>
      )}

      <div className="mt-6">
        <div className="text-[13.5px] font-medium">In this workspace</div>
        <p className="mb-3 mt-0.5 text-[12px] text-faint">
          Discovered automatically in Code and Cowork from <span className="font-mono">.claude/skills/**/SKILL.md</span>, <span className="font-mono">.spark/skills/**/SKILL.md</span>, <span className="font-mono">.spark/commands/*.md</span> (macros),{" "}
          <span className="font-mono">CLAUDE.md</span> and <span className="font-mono">SPARK.md</span>. Edit them in the files themselves.
        </p>
        {project.skills.length + project.rules.length === 0 ? (
          <div className="text-[12px] text-dim">Nothing found in the current session's workspace.</div>
        ) : (
          <ul className="space-y-1.5">
            {project.rules.map((r) => (
              <li key={r.path} className="flex items-center gap-2 text-[12.5px]">
                <span className="rounded border border-line px-1.5 text-[10.5px] text-faint">rules</span>
                <span className="font-mono text-muted">{r.path}</span>
                <span className="text-dim">{r.content.length.toLocaleString()} chars</span>
              </li>
            ))}
            {project.skills.map((s) => (
              <li key={s.id} className="flex items-center gap-2 text-[12.5px]">
                <span className="rounded border border-line px-1.5 text-[10.5px] text-faint">{s.macro ? "macro" : "skill"}</span>
                <span className="font-mono text-fg">/{s.name}</span>
                <span className="truncate text-faint">{s.description}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
});

function SkillEditor({ skill, onDone }: { skill: Skill; onDone: () => void }) {
  const upsert = useStore((s) => s.upsertSkill);
  // select the stable array and derive here: a selector that builds a new array
  // every call makes useSyncExternalStore re-render forever (React error #185)
  const allSkills = useStore((s) => s.settings.skills);
  const others = useMemo(() => allSkills.filter((x) => x.id !== skill.id).map((x) => x.name), [allSkills, skill.id]);
  const [name, setName] = useState(skill.name);
  const [description, setDescription] = useState(skill.description);
  const [triggers, setTriggers] = useState(skill.triggers.join(", "));
  const [body, setBody] = useState(skill.body);
  const [macro, setMacro] = useState(!!skill.macro);
  const slug = skillSlug(name || "skill");
  const clash = others.includes(slug);
  const reserved = ["diff", "undo", "redo", "rewind", "btw", "browser", "compact", "clear", "compare", "preview", "help", "new", "memory", "usage", "skills"].includes(slug);
  const valid = name.trim() && body.trim() && !clash && !reserved;
  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between">
        <div className="text-[14px] font-medium">{skill.name ? `Edit /${skill.name}` : macro ? "New macro" : "New skill"}</div>
        <button onClick={onDone} className="text-[12.5px] text-muted hover:text-fg">
          ← Back
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" hint={clash ? <span className="text-bad">Another skill is already called /{slug}.</span> : reserved ? <span className="text-bad">/{slug} is a built-in command.</span> : `Invoked as /${slug}`}>
          <input className={cx(inputCls, "font-mono text-[12.5px]")} value={name} onChange={(e) => setName(e.target.value)} placeholder="release-notes" autoFocus />
        </Field>
        {!macro && (
          <Field label="Triggers" hint="Comma-separated phrases that activate it automatically.">
            <input className={inputCls} value={triggers} onChange={(e) => setTriggers(e.target.value)} placeholder="release notes, changelog" />
          </Field>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Toggle checked={macro} onChange={setMacro} label="Macro" />
        <div>
          <div className="text-[13px]">Macro</div>
          <div className="text-[12px] text-faint">Only sent when you type its name, as a message of your own. Costs no tokens until then.</div>
        </div>
      </div>
      <Field label="Description" hint={macro ? "What you see in the / menu." : "One sentence on WHEN to use it — the agent reads this to decide."}>
        <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Write release notes from the recent changes in the workspace." />
      </Field>
      <Field label={macro ? "Message" : "Instructions (Markdown)"} hint={macro ? "$ARGUMENTS is what you type after the name; $1, $2… are its words. @file works too." : undefined}>
        <textarea
          className="min-h-[220px] w-full resize-y rounded-lg border border-line-strong bg-bg px-3 py-2 font-mono text-[12.5px] leading-relaxed text-fg outline-none focus:border-tint/30"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={macro ? "Review $ARGUMENTS for bugs. List them, worst first." : "1. Read CHANGELOG.md …\n2. …"}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          variant="primary"
          disabled={!valid}
          onClick={() => {
            upsert({
              ...skill,
              name: slug,
              description: description.trim(),
              triggers: triggers.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 12),
              body: body.trim(),
              macro: macro || undefined,
            });
            onDone();
          }}
        >
          Save {macro ? "macro" : "skill"}
        </Button>
      </div>
    </div>
  );
}
