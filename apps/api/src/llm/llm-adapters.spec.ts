import { describe, expect, it, vi } from 'vitest';
import { GeminiAdapter } from './gemini.adapter';
import { GroqAdapter } from './groq.adapter';
import { LlmProviderError } from './llm.types';
import { OllamaAdapter } from './ollama.adapter';
import { LlmProviderRegistry, loadLlmConfig } from './llm-provider.registry';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const mockFetch = (res: Response) => vi.fn(async (..._args: unknown[]) => res);
const asFetch = (f: ReturnType<typeof mockFetch>) => f as unknown as typeof fetch;
const clock = (...ticks: number[]) => { let i = 0; return () => ticks[i++] ?? ticks[ticks.length - 1]!; };
const req = { system: 'sys', messages: [{ role: 'user' as const, content: 'oi' }], maxOutputTokens: 50 };

describe('GeminiAdapter', () => {
  it('maps content, usage (incl. thinking tokens), stopReason and latency', async () => {
    const f = mockFetch(json({
      candidates: [{ content: { parts: [{ text: 'Olá' }, { text: '!' }] }, finishReason: 'MAX_TOKENS' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 },
    }));
    const a = new GeminiAdapter({ apiKey: 'k', model: 'm-x' }, asFetch(f), clock(100, 350));
    const r = await a.generate(req);
    expect(r).toEqual({
      content: 'Olá!', usage: { inputTokens: 10, outputTokens: 8 }, stopReason: 'max_tokens',
      latencyMs: 250, provider: 'gemini', model: 'm-x',
    });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/models/m-x:generateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    expect(JSON.parse(init.body as string).systemInstruction.parts[0].text).toBe('sys');
  });

  it('throws LlmProviderError on HTTP failure', async () => {
    const a = new GeminiAdapter({ apiKey: 'k', model: 'm' }, asFetch(mockFetch(json({ error: 'x' }, 429))));
    await expect(a.generate(req)).rejects.toMatchObject({ name: 'LlmProviderError', status: 429 });
  });
});

describe('GroqAdapter', () => {
  it('maps OpenAI-style response', async () => {
    const f = mockFetch(json({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 7 },
    }));
    const r = await new GroqAdapter({ apiKey: 'k', model: 'g-m' }, asFetch(f), clock(0, 120)).generate(req);
    expect(r).toEqual({
      content: 'ok', usage: { inputTokens: 20, outputTokens: 7 }, stopReason: 'end_turn',
      latencyMs: 120, provider: 'groq', model: 'g-m',
    });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer k');
    expect(JSON.parse(init.body as string).messages[0]).toEqual({ role: 'system', content: 'sys' });
  });

  it.each([['length', 'max_tokens'], ['tool_calls', 'tool_use'], ['content_filter', 'content_filter']])(
    'maps finish_reason %s', async (fr, expected) => {
      const f = mockFetch(json({ choices: [{ message: { content: '' }, finish_reason: fr }] }));
      expect((await new GroqAdapter({ apiKey: 'k', model: 'm' }, asFetch(f)).generate(req)).stopReason).toBe(expected);
    });
});

describe('OllamaAdapter', () => {
  it('uses the configurable base URL and maps eval counts', async () => {
    const f = mockFetch(json({ message: { content: 'resp' }, done_reason: 'length', prompt_eval_count: 12, eval_count: 4 }));
    const r = await new OllamaAdapter({ baseUrl: 'http://box:11434/', model: 'o-m' }, asFetch(f), clock(10, 60)).generate(req);
    expect(r).toEqual({
      content: 'resp', usage: { inputTokens: 12, outputTokens: 4 }, stopReason: 'max_tokens',
      latencyMs: 50, provider: 'ollama', model: 'o-m',
    });
    expect(f.mock.calls[0]![0]).toBe('http://box:11434/api/chat');
  });

  it('wraps network errors', async () => {
    const f = vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    await expect(new OllamaAdapter({ baseUrl: 'http://x', model: 'm' }, f).generate(req)).rejects.toBeInstanceOf(LlmProviderError);
  });
});

describe('LlmProviderRegistry', () => {
  const env = {
    LLM_FAST_PROVIDER: 'ollama', LLM_FAST_MODEL: 'small',
    LLM_SMART_PROVIDER: 'gemini', LLM_SMART_MODEL: 'big', GEMINI_API_KEY: 'k',
  };

  it('builds adapters per tier purely from env; fallback is optional', () => {
    const reg = new LlmProviderRegistry(loadLlmConfig(env));
    expect(reg.get('FAST')).toMatchObject({ provider: 'ollama', model: 'small' });
    expect(reg.get('SMART')).toMatchObject({ provider: 'gemini', model: 'big' });
    expect(reg.has('FALLBACK')).toBe(false);
    expect(() => reg.get('FALLBACK')).toThrow();
  });

  it('loads the fallback tier and defaults OLLAMA_BASE_URL', () => {
    const cfg = loadLlmConfig({ ...env, LLM_FALLBACK_PROVIDER: 'groq', LLM_FALLBACK_MODEL: 'fb', GROQ_API_KEY: 'g' });
    expect(cfg.ollamaBaseUrl).toBe('http://localhost:11434');
    expect(new LlmProviderRegistry(cfg).get('FALLBACK')).toMatchObject({ provider: 'groq', model: 'fb' });
  });

  it('fails fast on missing/invalid config', () => {
    expect(() => loadLlmConfig({ ...env, LLM_SMART_MODEL: '' })).toThrow(/LLM_SMART/);
    expect(() => loadLlmConfig({ ...env, LLM_FAST_PROVIDER: 'openai' })).toThrow(/LLM_FAST/);
    const { GEMINI_API_KEY: _omit, ...noKey } = env;
    expect(() => new LlmProviderRegistry(loadLlmConfig(noKey))).toThrow(/GEMINI_API_KEY/);
  });
});
