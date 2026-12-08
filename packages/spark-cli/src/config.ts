/* Where the CLI gets its settings:
   1. the file Spark Studio writes when you install the CLI from its Settings (providers, keys,
      models, permissions, skills), or the file named in SPARK_CONFIG
   2. API keys in environment variables, for providers Spark Studio has no key for
   3. ~/.spark/cli.json: what you chose with /model, /mode and /effort */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CliConfig } from "@/core/cliConfig";
import type { Effort } from "@/core/effort";
import { defOf, isValidKey, kindOf, labelOf, modelListFor, type ProviderConfig } from "@/core/providers";
import { macroOf, type Skill } from "@/core/skills/skills";
import type { Mode } from "@/core/types";
import type { Checkpoint } from "@/core/workspace/checkpoints";

export interface Choices {
  provider?: string;
  model?: string;
  mode?: Mode;
  subagents?: boolean;
  worktrees?: boolean;
  effort?: Effort;
}

const EMPTY: CliConfig = {
  app: "spark-studio",
  provider: "",
  providers: {},
  models: { arena: "coding-router-preview", anthropic: "claude-opus-5-5", openrouter: "anthropic/claude-sonnet-5.5" },
  subagentModel: "",
  effort: "auto",
  toolMode: "auto",
  historyLevel: "standard",
  web: true,
  permissions: { web: "allow" },
  autoApproveEdits: true,
  autoVerify: true,
  skills: [],
  memory: [],
};

const ENV_KEYS: [vars: string[], provider: string, model: string][] = [
  [["ANTHROPIC_API_KEY"], "anthropic", "claude-opus-5-5"],
  [["OPENROUTER_API_KEY"], "openrouter", "anthropic/claude-sonnet-5.5"],
  [["GEMINI_API_KEY", "GOOGLE_API_KEY"], "gemini", "gemini-4-neon"],
  [["GROQ_API_KEY"], "groq", "openai/gpt-oss-120b"],
  [["ARENA_API_KEY"], "arena", "coding-router-preview"],
];

export const HOME = path.join(os.homedir(), ".spark");
const CHOICES = path.join(HOME, "cli.json");
const HISTORY = path.join(HOME, "history");

function candidates(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const base = process.platform === "win32" ? process.env.APPDATA : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Application Support") : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return [path.join(here, "config.json"), ...(base ? ["spark-studio", "Spark Studio"].map((n) => path.join(base, n, "cli", "config.json")) : [])];
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export class Config {
  source: string | null = null;
  shared: CliConfig = EMPTY;
  choices: Choices = readJson<Choices>(CHOICES) ?? {};

  constructor() {
    this.load();
  }

  /** read again what Spark Studio shares (it may have changed) */
  load(): void {
    const explicit = process.env.SPARK_CONFIG;
    if (explicit && !fs.existsSync(explicit)) throw new Error(`SPARK_CONFIG points at a file that isn't there: ${explicit}`);
    this.source = explicit || candidates().find((f) => fs.existsSync(f)) || null;
    const file = this.source ? readJson<Partial<CliConfig>>(this.source) : null;
    if (this.source && !file) throw new Error(`Can't read the settings in ${this.source}`);
    const c: CliConfig = { ...EMPTY, ...file, models: { ...EMPTY.models, ...file?.models }, permissions: { ...EMPTY.permissions, ...file?.permissions }, providers: { ...file?.providers } };
    for (const [vars, provider, model] of ENV_KEYS) {
      const key = vars.map((v) => process.env[v]?.trim()).find(Boolean);
      if (!key || c.providers[provider]?.apiKey?.trim()) continue;
      c.providers[provider] = { ...c.providers[provider], apiKey: key };
      c.models[provider] ||= model;
    }
    const openai = process.env.OPENAI_API_KEY?.trim();
    if (openai || process.env.OPENAI_BASE_URL) {
      c.providers["custom:openai"] ??= { name: "OpenAI", apiKey: openai ?? "", baseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1" };
      c.models["custom:openai"] ||= process.env.OPENAI_MODEL || "gpt-6.2-sol";
    }
    this.shared = c;
  }

  usable(key: string): boolean {
    const p = this.shared.providers[key];
    return isValidKey(key) && !!p && (kindOf(key) === "custom" ? !!p.baseUrl?.trim() : !!p.apiKey?.trim());
  }
  get ready(): string[] {
    return Object.keys(this.shared.providers).filter((k) => this.usable(k));
  }

  get provider(): string {
    const { choices: c, shared: s } = this;
    if (c.provider && this.usable(c.provider)) return c.provider;
    return this.usable(s.provider) ? s.provider : (this.ready[0] ?? "");
  }
  get model(): string {
    const p = this.provider;
    if (this.choices.model && this.choices.provider === p) return this.choices.model;
    return this.shared.models[p] || (p ? (modelListFor(kindOf(p), this.cfg)[0]?.id ?? "") : "");
  }
  get cfg(): ProviderConfig {
    return this.shared.providers[this.provider] ?? { apiKey: "" };
  }
  get label(): string {
    return this.provider ? labelOf(this.provider, this.cfg) : "";
  }

  /** every model that can be used right now */
  models(): { provider: string; id: string; label: string }[] {
    return this.ready.flatMap((p) => {
      const list = modelListFor(kindOf(p), this.shared.providers[p]).map((m) => m.id);
      const own = this.shared.models[p];
      return [...(own && !list.includes(own) ? [own] : []), ...list].map((id) => ({ provider: p, id, label: labelOf(p, this.shared.providers[p]) }));
    });
  }

  /** "opus", "claude-opus-5-5", "anthropic:claude-opus-5-5" → a model; a string is why not */
  find(text: string): { provider: string; id: string } | string {
    const t = text.trim();
    const all = this.models();
    // anthropic:… (also custom:abc:…)
    const named = this.ready.find((p) => t.toLowerCase().startsWith(`${p.toLowerCase()}:`));
    if (named) return { provider: named, id: t.slice(named.length + 1) };
    const exact = all.find((m) => m.id === t && m.provider === this.provider) ?? all.find((m) => m.id === t);
    if (exact) return exact;
    const words = t.toLowerCase().split(/[\s-]+/);
    const hits = all.filter((m) => words.every((w) => m.id.toLowerCase().includes(w)));
    const near = hits.filter((m) => m.provider === this.provider);
    if (near.length === 1) return near[0];
    if (hits.length === 1) return hits[0];
    // newest first in every catalog, so the first match of the current provider is a good guess
    if (near.length) return near[0];
    if (hits.length) return `Several models match: ${hits.slice(0, 6).map((m) => `${m.provider}:${m.id}`).join(", ")}`;
    return this.provider && /[/\-\d]/.test(t) ? { provider: this.provider, id: t } : `No model called "${t}". Use /model to see them all.`;
  }

  choose(patch: Choices, keep = true): void {
    this.choices = { ...this.choices, ...patch };
    if (!keep) return;
    try {
      fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
      fs.writeFileSync(CHOICES, JSON.stringify(this.choices, null, 2));
    } catch {
      /* it still applies to this run */
    }
  }

  get where(): string {
    return this.source ? (process.env.SPARK_CONFIG ? this.source : "Spark Studio") : this.ready.length ? "environment variables" : "none";
  }
}

/** the user's own commands: ~/.spark/commands/*.md */
export function ownMacros(): Skill[] {
  const dir = path.join(HOME, "commands");
  try {
    return fs
      .readdirSync(dir)
      .filter((n) => /\.md$/i.test(n))
      .slice(0, 100)
      .map((n) => macroOf(n.replace(/\.md$/i, ""), fs.readFileSync(path.join(dir, n), "utf8"), `~/.spark/commands/${n}`));
  } catch {
    return [];
  }
}

/* ---------------- what files were before Spark changed them ---------------- */

const CHECKPOINTS = path.join(HOME, "checkpoints");
const cpFile = (id: string) => path.join(CHECKPOINTS, `${id.replace(/[^\w-]/g, "")}.json`);

export const loadCheckpoints = (id: string): Checkpoint[] => readJson<Checkpoint[]>(cpFile(id)) ?? [];

export function saveCheckpoints(id: string, list: Checkpoint[]): void {
  try {
    fs.mkdirSync(CHECKPOINTS, { recursive: true, mode: 0o700 });
    fs.writeFileSync(cpFile(id), JSON.stringify(list), { mode: 0o600 });
    // those of the last conversations are enough
    const old = fs
      .readdirSync(CHECKPOINTS)
      .map((n) => ({ f: path.join(CHECKPOINTS, n), at: fs.statSync(path.join(CHECKPOINTS, n)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .slice(30);
    for (const o of old) fs.rmSync(o.f, { force: true });
  } catch {
    /* undo still works until spark ends */
  }
}

/** what to do when no provider is set up */
export const NO_PROVIDER = `No AI provider is set up yet. Either:

  1. Set an API key in this terminal, then start spark again:

       ${process.platform === "win32" ? '$env:ANTHROPIC_API_KEY = "your key"' : 'export ANTHROPIC_API_KEY="your key"'}

     Also: OPENROUTER_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, ARENA_API_KEY, OPENAI_API_KEY.
     Free keys: https://aistudio.google.com/app/apikey and https://console.groq.com/keys
  2. Or use the Spark Studio app: add a provider in Settings, then choose Settings, Desktop app,
     "Install 'spark' CLI to PATH". The terminal then uses the same providers and models.`;

export const providerName = (key: string, cfg?: ProviderConfig) => cfg?.name || defOf(key).name;

/* ---------------- what was typed before ---------------- */

/** newest first */
export function loadHistory(): string[] {
  try {
    return fs.readFileSync(HISTORY, "utf8").split("\n").filter(Boolean).slice(-200).reverse();
  } catch {
    return [];
  }
}

export function saveHistory(newestFirst: string[]): void {
  try {
    fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
    fs.writeFileSync(HISTORY, `${newestFirst.slice(0, 200).reverse().join("\n")}\n`, { mode: 0o600 });
  } catch {
    /* only a convenience */
  }
}
