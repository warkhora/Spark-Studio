/* What a model is called on screen: "nvidia/nemotron-3-ultra-550b-a55b:free" → "Nemotron 3 Ultra 550B Free". */

/** companies, not models: they say nothing the name doesn't */
const VENDORS = new Set(
  "anthropic openai moonshotai moonshot alibaba aliyun nvidia google meta mistralai xai zai thudm microsoft amazon aws cohere bytedance tencent baidu ibm perplexity minimaxai nousresearch huggingface arena groq us eu apac global".split(" ")
);

/** written their own way */
const SPELLING: Record<string, string> = Object.fromEntries(
  "GPT OSS GLM VL HD TTS AI AWQ GGUF GPTQ LFM QVQ QwQ MoE DeepSeek MiniMax MiMo OLMo ERNIE LLaVA SWE".split(" ").map((w) => [w.toLowerCase(), w])
);

function word(w: string): string {
  const low = w.toLowerCase();
  if (SPELLING[low]) return SPELLING[low];
  // sizes: 27B, 8x7B, E4B, FP8
  if (/^(\d+x)?\d+(\.\d+)?[bmk]$/.test(low) || /^e\d+b$/.test(low) || /^(fp|bf|int)\d+$/.test(low)) return low.toUpperCase().replace("X", "x");
  // OpenAI writes o4 and 4o in lower case
  if (/^o\d$/.test(low) || /^\d+o$/.test(low)) return low;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function formatModelDisplayName(rawId: string): string {
  const id = rawId.trim();
  if (id === "coding-router-preview") return "Max · Coding Router";
  const [slug, ...tags] = (id.split("/").pop() || id).split(":");
  const name = slug
    .replace(/[()]/g, " ")
    // a vendor in front of a dot, or meta-llama in front of llama (Bedrock, Hugging Face)
    .replace(/^((us|eu|apac|global)\.)?(anthropic|meta|amazon|mistral|cohere|ai21|deepseek)\.(?=[a-z])/i, "")
    .replace(/^(x|z)-ai(?=[-_ ])/i, "$1ai")
    .replace(/\bchatgpt\b/gi, "gpt")
    // k3p1 is k3.1
    .replace(/(\d)p(?=\d)/gi, "$1.")
    // active parameters: 550B-A55B is 550B
    .replace(/(^|[-_ ]|(?<=\db))a\d+(\.\d+)?b(?![a-z\d])/gi, "")
    // qwen3.8 is Qwen 3.8; K3 and V4 stay together
    .replace(/(^|[-_ ])([a-z]{3,})(?=\d)/gi, (m, gap: string, w: string) => (/^(int|exp)$/i.test(w) ? m : `${gap}${w} `))
    // a date keeps its dashes
    .replace(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, "$1\u0001$2\u0001$3")
    .replace(/[-_\s]+/g, " ")
    // 4 8 is 4.8
    .replace(/(^|[ ][a-z]?)(\d{1,2}) (\d{1,2})(?=$| )/gi, "$1$2.$3")
    .trim();

  let words = name.split(" ").filter(Boolean);
  // "deepseek-deepseek-v4"
  words = words.filter((w, i) => !i || w.toLowerCase() !== words[i - 1].toLowerCase());
  const kept = words.filter((w) => !VENDORS.has(w.toLowerCase()));
  if (kept.length) words = kept;

  for (const tag of tags.flatMap((t) => t.split(/[-_]+/))) {
    if (!tag || tag === "latest" || /^\d+$/.test(tag) || words.some((w) => w.toLowerCase() === tag.toLowerCase())) continue;
    words.push(tag);
  }
  return words.map(word).join(" ").replace(/\u0001/g, "-") || id;
}
