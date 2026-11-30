import { z } from 'zod';
import { postJson } from './http';
import {
  Clock, DEFAULT_MAX_OUTPUT_TOKENS, FetchLike, LlmProviderPort, LlmRequest, LlmResponse, StopReason,
} from './llm.types';

export interface OllamaConfig { baseUrl: string; model: string }

const schema = z.object({
  message: z.object({ content: z.string().optional() }).optional(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

export function mapOllamaStop(reason: string | undefined): StopReason {
  if (reason === 'stop') return 'end_turn';
  if (reason === 'length') return 'max_tokens';
  return 'other';
}

export class OllamaAdapter implements LlmProviderPort {
  readonly provider = 'ollama' as const;
  readonly model: string;
  constructor(
    private readonly cfg: OllamaConfig,
    private readonly fetchFn: FetchLike = fetch,
    private readonly clock: Clock = () => performance.now(),
  ) { this.model = cfg.model; }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    const { data, latencyMs } = await postJson({
      provider: this.provider, fetchFn: this.fetchFn, clock: this.clock,
      url: `${this.cfg.baseUrl.replace(/\/+$/, '')}/api/chat`,
      headers: {},
      body: {
        model: this.model, stream: false,
        messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages],
        options: { num_predict: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, temperature: req.temperature ?? 0 },
      },
      schema, signal: req.signal,
    });
    return {
      content: data.message?.content ?? '',
      usage: { inputTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 },
      stopReason: mapOllamaStop(data.done_reason),
      latencyMs, provider: this.provider, model: this.model,
    };
  }
}
