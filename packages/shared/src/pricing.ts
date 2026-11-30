export const MODEL_IDS = ['gemini-2.5-flash', 'llama-3.3-70b-versatile', 'qwen2.5:3b'] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export interface ModelPricing { provider: 'google' | 'groq' | 'ollama'; inputPer1M: number; outputPer1M: number }

/** USD per 1M tokens. Revise periodically against provider price pages. */
export const MODEL_PRICING: Record<ModelId, ModelPricing> = {
  'gemini-2.5-flash': { provider: 'google', inputPer1M: 0.3, outputPer1M: 2.5 },
  'llama-3.3-70b-versatile': { provider: 'groq', inputPer1M: 0.59, outputPer1M: 0.79 },
  'qwen2.5:3b': { provider: 'ollama', inputPer1M: 0, outputPer1M: 0 }, // local inference
};

const KNOWN = Object.values(MODEL_PRICING);
/** Models absent from the table are priced conservatively (the most expensive known rates), so budgets fail safe. */
const CONSERVATIVE_PRICING = {
  inputPer1M: Math.max(...KNOWN.map((p) => p.inputPer1M)),
  outputPer1M: Math.max(...KNOWN.map((p) => p.outputPer1M)),
};

export function isKnownModel(model: string): model is ModelId {
  return Object.prototype.hasOwnProperty.call(MODEL_PRICING, model);
}

export function calculateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = isKnownModel(model) ? MODEL_PRICING[model] : CONSERVATIVE_PRICING;
  return (inputTokens * p.inputPer1M + outputTokens * p.outputPer1M) / 1_000_000;
}
