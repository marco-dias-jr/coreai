import { z } from 'zod';
import { postJson } from './http';
import {
  Clock, DEFAULT_MAX_OUTPUT_TOKENS, FetchLike, LlmProviderPort, LlmRequest, LlmResponse, StopReason,
} from './llm.types';

export interface GeminiConfig { apiKey: string; model: string; baseUrl?: string }

const schema = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional() })).optional() }).optional(),
    finishReason: z.string().optional(),
  })).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().optional(),
    candidatesTokenCount: z.number().optional(),
    thoughtsTokenCount: z.number().optional(),
  }).optional(),
});

export function mapGeminiStop(reason: string | undefined): StopReason {
  switch (reason) {
    case 'STOP': return 'end_turn';
    case 'MAX_TOKENS': return 'max_tokens';
    case 'SAFETY': case 'RECITATION': case 'BLOCKLIST': case 'PROHIBITED_CONTENT': case 'SPII': return 'content_filter';
    default: return 'other';
  }
}

export class GeminiAdapter implements LlmProviderPort {
  readonly provider = 'gemini' as const;
  readonly model: string;
  constructor(
    private readonly cfg: GeminiConfig,
    private readonly fetchFn: FetchLike = fetch,
    private readonly clock: Clock = () => performance.now(),
  ) { this.model = cfg.model; }

  async generate(req: LlmRequest): Promise<LlmResponse> {
    const base = this.cfg.baseUrl ?? 'https://generativelanguage.googleapis.com';
    const { data, latencyMs } = await postJson({
      provider: this.provider, fetchFn: this.fetchFn, clock: this.clock,
      url: `${base}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      headers: { 'x-goog-api-key': this.cfg.apiKey },
      body: {
        ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
        contents: req.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig: { maxOutputTokens: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, temperature: req.temperature ?? 0 },
      },
      schema, signal: req.signal,
    });
    const cand = data.candidates?.[0];
    const u = data.usageMetadata;
    return {
      content: (cand?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
      // thinking tokens are billed as output
      usage: { inputTokens: u?.promptTokenCount ?? 0, outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0) },
      stopReason: mapGeminiStop(cand?.finishReason),
      latencyMs, provider: this.provider, model: this.model,
    };
  }
}
