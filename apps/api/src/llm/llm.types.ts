export type ProviderName = 'gemini' | 'groq' | 'ollama';
export type Tier = 'FAST' | 'SMART' | 'FALLBACK';
export type StopReason = 'end_turn' | 'max_tokens' | 'content_filter' | 'tool_use' | 'other';

export interface LlmMessage { role: 'user' | 'assistant'; content: string }
export interface LlmRequest {
  system?: string;
  messages: LlmMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  /** Aborts the HTTP call (used by the resilient runner for timeouts). */
  signal?: AbortSignal;
}
export interface LlmUsage { inputTokens: number; outputTokens: number }
export interface LlmResponse {
  content: string;
  usage: LlmUsage;
  stopReason: StopReason;
  latencyMs: number;
  provider: ProviderName;
  model: string;
}

/** Port: the domain depends only on this; vendors live in adapters. */
export interface LlmProviderPort {
  readonly provider: ProviderName;
  readonly model: string;
  generate(request: LlmRequest): Promise<LlmResponse>;
}

export class LlmProviderError extends Error {
  constructor(readonly provider: ProviderName, message: string, readonly status?: number) {
    super(`[${provider}] ${message}`);
    this.name = 'LlmProviderError';
  }
}

export type FetchLike = typeof fetch;
export type Clock = () => number;
export const DEFAULT_MAX_OUTPUT_TOKENS = 1024;
