import { z } from 'zod';
import { GeminiAdapter } from './gemini.adapter';
import { GroqAdapter } from './groq.adapter';
import { Clock, FetchLike, LlmProviderPort, ProviderName, Tier } from './llm.types';
import { OllamaAdapter } from './ollama.adapter';

const tierCfg = z.object({ provider: z.enum(['gemini', 'groq', 'ollama']), model: z.string().trim().min(1) });
export type TierConfig = z.infer<typeof tierCfg>;

export interface LlmConfig {
  tiers: Partial<Record<Tier, TierConfig>>;
  geminiApiKey?: string; geminiBaseUrl?: string;
  groqApiKey?: string; groqBaseUrl?: string;
  ollamaBaseUrl: string;
}

type Env = Record<string, string | undefined>;
const blank = (v: string | undefined) => (v === undefined || v.trim() === '' ? undefined : v.trim());

/** Reads every model/provider choice from env. FAST and SMART are required; FALLBACK is optional but must be complete if present. */
export function loadLlmConfig(env: Env): LlmConfig {
  const tiers: Partial<Record<Tier, TierConfig>> = {};
  for (const tier of ['FAST', 'SMART', 'FALLBACK'] as const) {
    const provider = blank(env[`LLM_${tier}_PROVIDER`]);
    const model = blank(env[`LLM_${tier}_MODEL`]);
    if (!provider && !model && tier === 'FALLBACK') continue;
    const r = tierCfg.safeParse({ provider, model });
    if (!r.success) {
      throw new Error(`Invalid LLM_${tier}_PROVIDER / LLM_${tier}_MODEL: ${r.error.issues.map((i) => i.message).join('; ')}`);
    }
    tiers[tier] = r.data;
  }
  return {
    tiers,
    geminiApiKey: blank(env.GEMINI_API_KEY), geminiBaseUrl: blank(env.GEMINI_BASE_URL),
    groqApiKey: blank(env.GROQ_API_KEY), groqBaseUrl: blank(env.GROQ_BASE_URL),
    ollamaBaseUrl: blank(env.OLLAMA_BASE_URL) ?? 'http://localhost:11434',
  };
}

export class LlmProviderRegistry {
  private readonly adapters = new Map<Tier, LlmProviderPort>();

  constructor(
    private readonly config: LlmConfig,
    private readonly fetchFn: FetchLike = fetch,
    private readonly clock: Clock = () => performance.now(),
  ) {
    for (const [tier, cfg] of Object.entries(config.tiers) as [Tier, TierConfig][]) {
      this.adapters.set(tier, this.build(cfg.provider, cfg.model));
    }
  }

  has(tier: Tier): boolean { return this.adapters.has(tier); }

  get(tier: Tier): LlmProviderPort {
    const a = this.adapters.get(tier);
    if (!a) throw new Error(`No LLM configured for tier ${tier}`);
    return a;
  }

  private build(provider: ProviderName, model: string): LlmProviderPort {
    const c = this.config;
    switch (provider) {
      case 'gemini':
        if (!c.geminiApiKey) throw new Error('GEMINI_API_KEY is required for provider "gemini"');
        return new GeminiAdapter({ apiKey: c.geminiApiKey, model, baseUrl: c.geminiBaseUrl }, this.fetchFn, this.clock);
      case 'groq':
        if (!c.groqApiKey) throw new Error('GROQ_API_KEY is required for provider "groq"');
        return new GroqAdapter({ apiKey: c.groqApiKey, model, baseUrl: c.groqBaseUrl }, this.fetchFn, this.clock);
      case 'ollama':
        return new OllamaAdapter({ baseUrl: c.ollamaBaseUrl, model }, this.fetchFn, this.clock);
    }
  }
}
