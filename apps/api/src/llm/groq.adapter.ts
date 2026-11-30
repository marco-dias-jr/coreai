import { z } from 'zod';
import { postJson } from './http';
import {
  Clock, DEFAULT_MAX_OUTPUT_TOKENS, FetchLike, LlmProviderPort, LlmRequest, LlmResponse, StopReason,
} from './llm.types';

export interface GroqConfig { apiKey: string; model: string; baseUrl?: string }

const schema = z.object({
  choices: z.array(z.object({
    message: z.object({ content: z.string().nullable().optional() }).optional(),
    finish_reason: z.string().nullable().optional(),
  })).optional(),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional(),
});

export function mapOpenAiStop(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'stop': return 'end_turn';
    case 'length': return 'max_tokens';
    case 'content_filter': return 'content_filter';
    case 'tool_calls': case 'function_call': return 'tool_use';
    default: return 'other';
  }
}

/** OpenAI-compatible chat completions (Groq by default; baseUrl is overridable). */
export class GroqAdapter implements LlmProviderPort {
  readonly provider = 'groq' as const;
  readonly model: string;
  constructor(
    private readonly cfg: GroqConfig,
    private readonly fetchFn: FetchLike = fetch,
    private readonly clock: Clock = () => performance.now(),
  ) { this.model = cfg.model; }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    const base = this.cfg.baseUrl ?? 'https://api.groq.com/openai/v1';
    const { data, latencyMs } = await postJson({
      provider: this.provider, fetchFn: this.fetchFn, clock: this.clock,
      url: `${base}/chat/completions`,
      headers: { authorization: `Bearer ${this.cfg.apiKey}` },
      body: {
        model: this.model,
        messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages],
        max_tokens: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        temperature: req.temperature ?? 0,
      },
      schema, signal: req.signal,
    });
    const choice = data.choices?.[0];
    return {
      content: choice?.message?.content ?? '',
      usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
      stopReason: mapOpenAiStop(choice?.finish_reason),
      latencyMs, provider: this.provider, model: this.model,
    };
  }
}
