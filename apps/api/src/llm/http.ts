import { z } from 'zod';
import { Clock, FetchLike, LlmProviderError, ProviderName } from './llm.types';

/** POST JSON, measure wall-clock latency, validate the response shape with Zod. */
export async function postJson<T>(opts: {
  provider: ProviderName; fetchFn: FetchLike; clock: Clock; url: string;
  headers: Record<string, string>; body: unknown; schema: z.ZodType<T>; signal?: AbortSignal;
}): Promise<{ data: T; latencyMs: number }> {
  const start = opts.clock();
  let res: Response;
  try {
    res = await opts.fetchFn(opts.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...opts.headers },
      body: JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (e) {
    throw new LlmProviderError(opts.provider, `network error: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new LlmProviderError(opts.provider, `HTTP ${res.status} ${text.slice(0, 200)}`, res.status);
  }
  const parsed = opts.schema.safeParse(await res.json());
  const latencyMs = Math.max(0, Math.round(opts.clock() - start));
  if (!parsed.success) throw new LlmProviderError(opts.provider, `unexpected response shape: ${parsed.error.message}`);
  return { data: parsed.data, latencyMs };
}
