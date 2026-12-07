/* The order of the model list: the newest model of every well-known line first (Opus before Sonnet
   before GPT…), then older ones, newest first; and what to warn about. Catalogs come A to Z, which
   puts Opus 4.6 above Opus 5.5. */

import { canonicalModel } from "./pricing";

/** model lines worth recommending, best first */
const LINES: RegExp[] = [
  /^claude-opus$/,
  /^claude-sonnet$/,
  /^gpt(-sol)?$/,
  /^gemini-(carbon|neon|ultra|pro)$/,
  /^gemini-(argon|hydrogen|flash)$/,
  /^qwen-(max|plus|coder)/,
  /^claude-fable$/,
  /^gpt-astra$/,
  /^kimi/,
  /^claude-haiku$/,
  /^gpt-(terra|luna|mini)$/,
  /^grok/,
  /^deepseek/,
  /^glm/,
  /^minimax/,
  /^mistral|^codestral|^devstral/,
  /^llama/,
  /^gpt-oss/,
  /^claude-mythos$/,
];

/** words that don't make it another line */
const NOISE = /^(preview|latest|exp|experimental|beta|thinking|instruct|chat|it|fast|turbo|versatile|instant|free|v)$/;
/** not for conversations */
const OTHER = /embed|tts|whisper|audio|realtime|image|imagen|veo|video|moderation|guard|rerank|transcrib|lyria|dall-e|sora/;

interface Parsed {
  /** "claude-opus", "gpt-sol" */
  line: string;
  family: string;
  version: number;
  /** a variant of the plain model (preview, fast, free…) */
  variant: number;
}

function parse(id: string): Parsed {
  const words = canonicalModel(id).replace(/:.*$/, "").replace(/([a-z])(\d)/g, "$1-$2").split(/[-_]+/).filter(Boolean);
  const name: string[] = [];
  const nums: number[] = [];
  let variant = /:free$/i.test(id) ? 2 : 0;
  for (const w of words) {
    const n = /^(\d{1,2})o?$/.exec(w);
    // a date, a snapshot or a size in billions isn't a version
    if (n && nums.length < 2) nums.push(Number(n[1]));
    else if (/^\d/.test(w)) variant += w.length >= 6 ? 0.5 : 0;
    else if (NOISE.test(w)) variant += w === "v" ? 0 : 1;
    else name.push(w);
  }
  return { line: name.slice(0, 2).join("-"), family: name[0] ?? id, version: (nums[0] ?? 0) + (nums[1] ?? 0) / 100, variant: variant + Math.max(0, name.length - 2) };
}

/** best first; `recommended` are the newest ones of well-known lines. Keeps the given order otherwise. */
export function rankModels(ids: string[]): { id: string; recommended: boolean }[] {
  const all = ids.map((id, at) => {
    const p = parse(id);
    const line = LINES.findIndex((r) => r.test(p.line));
    return { id, at, ...p, order: OTHER.test(id.toLowerCase()) ? 999 : line < 0 ? 500 : line };
  });
  const newest = new Map<string, number>(); // of a line
  const generation = new Map<string, number>(); // of a family
  for (const m of all)
    if (m.order < 500) {
      newest.set(m.line, Math.max(newest.get(m.line) ?? 0, m.version));
      generation.set(m.family, Math.max(generation.get(m.family) ?? 0, Math.floor(m.version)));
    }
  const best = new Map<string, number>(); // the plainest variant of a line's newest version
  const isNew = (m: (typeof all)[number]) => m.order < 500 && m.version === newest.get(m.line) && Math.floor(m.version) === generation.get(m.family);
  for (const m of all) if (isNew(m)) best.set(m.line, Math.min(best.get(m.line) ?? Infinity, m.variant));
  return all
    .map((m) => ({ ...m, recommended: isNew(m) && m.variant === best.get(m.line) }))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.order - b.order || (a.order < 500 ? b.version - a.version || a.variant - b.variant : 0) || a.at - b.at)
    .map(({ id, recommended }) => ({ id, recommended }));
}

/* ---------------- warnings ---------------- */

export interface ModelNote {
  label: string;
  tone: "warn" | "bad";
  text: string;
}

const COSTLY = /fable-5|gpt-6(-\d+)?-astra|mythos/;
const RESTRICTED = /mythos/;

export const isRestricted = (id: string): boolean => RESTRICTED.test(canonicalModel(id));

/** what to know before choosing this model; `price` as shown to the user */
export function modelNotes(id: string, price: string): ModelNote[] {
  const m = canonicalModel(id);
  const out: ModelNote[] = [];
  if (COSTLY.test(m)) out.push({ label: "High cost", tone: "warn", text: `Very expensive (${price}): reserve it for the hardest tasks.${/fable-5-2|mythos-5-2/.test(m) ? " Fast mode costs twice as much, $16 / $80 per 1M." : ""}` });
  if (RESTRICTED.test(m)) out.push({ label: "Restricted access", tone: "bad", text: "Enterprise preview: only a small set of organizations that Anthropic has verified can use Mythos. If it answers with an error, your account isn't one of them." });
  return out;
}
