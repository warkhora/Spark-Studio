/* Model capability heuristics (used only when the provider catalog is silent). */

import type { ProviderConfig } from "./providers";

const VISION_FAMILIES =
  /claude-(fable|opus|sonnet|haiku-5|haiku-4)|gpt-(4o|4\.1|5|6)|gemini|kimi-k3|qwen(4|3\.8|-?vl)|glm-5\.3|minimax-m3|llama-4|pixtral|grok-4|coding-router/i;

const NO_VISION = /gpt-oss|deepseek-v4-pro-thinking|haiku-5$|kimi-k2|llama-3|mixtral|qwen3\.[5-7]/i;

/** best-effort vision capability: catalog truth first, then family heuristics */
export function supportsVision(modelId: string, cfg?: ProviderConfig): boolean {
  if (cfg?.visionModels?.length && cfg.models?.includes(modelId)) return cfg.visionModels.includes(modelId);
  if (NO_VISION.test(modelId)) return false;
  return VISION_FAMILIES.test(modelId);
}

/** models known to lack native function calling → default to text-tag mode */
const NO_NATIVE_TOOLS = /:free$|gemma|phi-|ernie|nemotron-nano|tinyllama|-instruct-v0/i;

export function prefersTextTools(modelId: string): boolean {
  return NO_NATIVE_TOOLS.test(modelId);
}
