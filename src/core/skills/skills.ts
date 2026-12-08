/* ============================================================
   Claude-compatible Skills.
   • SKILL.md = YAML frontmatter (name, description, triggers) + Markdown
     instructions — the same format Claude Code uses, so skills move both ways.
   • Project skills are discovered in the session's workspace (and therefore
     in any connected local folder): .claude/skills/** /SKILL.md,
     .spark/skills/** /SKILL.md, plus CLAUDE.md / SPARK.md project rules.
   • Global skills live in Settings → Skills.
   • A macro is a prompt of the user's own with a name (.claude/commands/*.md, .spark/commands/*.md,
     or a skill marked as one). /name sends it. The model is never told that macros exist, so they
     cost nothing until they're used.
   The system prompt lists every enabled skill (name + description); full
   instructions are injected when the user invokes /skill-name or a trigger
   matches, and the model can pull any other one with load_skill.
   ============================================================ */

import type { Files } from "../workspace/vfs";

export interface Skill {
  id: string;
  name: string;
  description: string;
  triggers: string[];
  body: string;
  enabled: boolean;
  source: "global" | "project";
  /** only sent when the user types its /name, as their own message */
  macro?: boolean;
  /** project skills: where it was found */
  path?: string;
  updatedAt?: number;
}

export interface ProjectRules {
  path: string;
  content: string;
}

const MAX_BODY = 12_000;
const MAX_RULES = 10_000;

export const skillSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "skill";

const unquote = (v: string) => v.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");

/** parse SKILL.md (frontmatter optional) */
export function parseSkillMd(text: string, fallbackName = "skill"): { name: string; description: string; triggers: string[]; body: string; macro?: boolean } {
  const src = text.replace(/^﻿/, "");
  const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta: Record<string, string | string[]> = {};
  let body = src;
  if (m) {
    body = m[2];
    let listKey: string | null = null;
    for (const line of m[1].split(/\r?\n/)) {
      const item = line.match(/^\s+-\s+(.*)$/);
      if (item && listKey) {
        (meta[listKey] as string[]).push(unquote(item[1]));
        continue;
      }
      const kv = line.match(/^([\w-]+)\s*:\s*(.*)$/);
      if (!kv) continue;
      const [, k, v] = kv;
      const key = k.toLowerCase();
      if (!v.trim()) {
        meta[key] = [];
        listKey = key;
      } else if (/^\[.*\]$/.test(v.trim())) {
        meta[key] = v.trim().slice(1, -1).split(",").map(unquote).filter(Boolean);
        listKey = null;
      } else {
        meta[key] = unquote(v);
        listKey = null;
      }
    }
  }
  const str = (k: string) => (typeof meta[k] === "string" ? (meta[k] as string) : "");
  const triggersRaw = meta.triggers ?? meta.trigger ?? meta.keywords;
  const triggers = (Array.isArray(triggersRaw) ? triggersRaw : typeof triggersRaw === "string" ? triggersRaw.split(",") : []).map((t) => t.trim()).filter(Boolean);
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const description = str("description") || body.replace(/^#.*$/gm, "").trim().split(/\n\s*\n/)[0]?.replace(/\s+/g, " ").slice(0, 200) || "";
  return { name: skillSlug(str("name") || heading || fallbackName), description, triggers: triggers.slice(0, 12), body: body.trim().slice(0, MAX_BODY), ...(str("macro") === "true" && { macro: true }) };
}

const yamlStr = (v: string) => (/[:#\-[\]{}'"\n]|^\s|\s$/.test(v) ? JSON.stringify(v) : v);

export function toSkillMd(s: Pick<Skill, "name" | "description" | "triggers" | "body" | "macro">): string {
  const fm = [`name: ${yamlStr(s.name)}`, `description: ${yamlStr(s.description)}`];
  if (s.triggers.length) fm.push("triggers:", ...s.triggers.map((t) => `  - ${yamlStr(t)}`));
  if (s.macro) fm.push("macro: true");
  return `---\n${fm.join("\n")}\n---\n\n${s.body.trim()}\n`;
}

const SKILL_PATH = /(^|\/)\.(claude|spark)\/skills\/(.+\/)?SKILL\.md$/i;
const MACRO_PATH = /^\.(claude|spark)\/commands\/(.+)\.md$/i;
const RULE_PATH = /^(\.claude\/)?(CLAUDE|SPARK)\.md$/i;
/** a `name:` key inside the leading frontmatter block */
const FRONTMATTER_NAME = /^---\r?\n(?:(?!---)[^\n]*\n)*?name\s*:/;

/** a file in a commands folder; its name is the command's */
export const macroOf = (name: string, content: string, path: string): Skill => ({ id: `macro:${path}`, ...parseSkillMd(content, name), name: skillSlug(name), triggers: [], enabled: true, source: "project", path, macro: true });

/** the message a macro stands for */
export function expandMacro(s: Skill, rest: string): string {
  const args = [...rest.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  let used = false;
  const out = s.body.replace(/\$(ARGUMENTS\b|[1-9](?!\d))/g, (_, k: string) => {
    used = true;
    return k === "ARGUMENTS" ? rest : (args[Number(k) - 1] ?? "");
  });
  return rest && !used ? `${out}\n\n${rest}` : out;
}

/** project skills + rules found in a session workspace (mirrors a connected folder) */
export function discoverProject(files: Files): { skills: Skill[]; rules: ProjectRules[] } {
  const skills: Skill[] = [];
  const rules: ProjectRules[] = [];
  for (const [path, f] of Object.entries(files)) {
    if (SKILL_PATH.test(path)) {
      const dir = path.split("/").slice(-2, -1)[0] ?? "skill";
      const p = parseSkillMd(f.content, dir);
      // like Claude Code: without a frontmatter name, the skill is named after its folder
      if (!FRONTMATTER_NAME.test(f.content.replace(/^﻿/, ""))) p.name = skillSlug(dir);
      skills.push({ id: `project:${path}`, ...p, enabled: true, source: "project", path });
    } else if (MACRO_PATH.test(path)) {
      skills.push(macroOf(MACRO_PATH.exec(path)![2], f.content, path));
    } else if (RULE_PATH.test(path)) {
      rules.push({ path, content: f.content.slice(0, MAX_RULES) });
    }
  }
  rules.sort((a, b) => a.path.localeCompare(b.path));
  return { skills: skills.sort((a, b) => a.name.localeCompare(b.name)), rules };
}

/** skills whose name or triggers appear in the user's message */
export function matchSkills(skills: Skill[], text: string, max = 2): Skill[] {
  const t = ` ${text.toLowerCase()} `;
  const hits: { s: Skill; score: number }[] = [];
  for (const s of skills) {
    if (!s.enabled || s.macro) continue;
    let score = 0;
    if (t.includes(s.name.replace(/-/g, " ")) || t.includes(s.name)) score += 2;
    for (const trig of s.triggers) if (trig.length >= 3 && t.includes(trig.toLowerCase())) score += 1;
    if (score) hits.push({ s, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, max).map((h) => h.s);
}

/** `/skill-name rest…` → the skill and the remaining text */
export function slashSkill(skills: Skill[], text: string): { skill: Skill; rest: string } | null {
  const m = text.match(/^\/([\w-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const skill = skills.find((s) => s.enabled && s.name === m[1].toLowerCase());
  return skill ? { skill, rest: (m[2] ?? "").trim() } : null;
}

/** system-prompt section: rules, skill index, and the instructions of active skills */
export function skillsPrompt(skills: Skill[], rules: ProjectRules[], active: Skill[]): string {
  const parts: string[] = [];
  for (const r of rules) parts.push(`Project rules from ${r.path} (follow these):\n${r.content}`);
  const enabled = skills.filter((s) => s.enabled && !s.macro);
  if (enabled.length) {
    parts.push(
      `Skills available (reusable workflows; call load_skill with the exact name before doing a task one covers):\n${enabled
        .map((s) => `- ${s.name}: ${s.description || "(no description)"}${s.source === "project" ? " [project]" : ""}`)
        .join("\n")}`
    );
  }
  for (const s of active) parts.push(`ACTIVE SKILL “${s.name}” — follow these instructions for this request:\n${s.body}`);
  return parts.join("\n\n");
}
