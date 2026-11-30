import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LlmProviderError, Tier } from './llm.types';
import { RoutingDecision } from './policy-router.service';
import { parseStructured, ProviderLookup, ResilientLlmRunner } from './resilient-llm.runner';
import { ScriptedPort } from './testing/scripted-port';
import { agentOutputSchema } from '../orchestrator/agent-output';
import { BudgetDecision } from '../budget/task-budget-guard.service';

const OK = JSON.stringify({ type: 'final_answer', answer: 'ok' });
const routing = (tier: Tier): RoutingDecision => ({
  complexity: 'SIMPLE_LOOKUP', tier, routingReason: 'test', matchedRules: [], source: 'keyword_rules',
});
const allowed: BudgetDecision = { allowed: true, accumulatedCostUsd: 0, estimatedCostUsd: 0, projectedCostUsd: 0, maxBudgetUsd: 1 };
const request = { messages: [{ role: 'user' as const, content: 'oi' }] };
const lookup = (ports: Partial<Record<Tier, { provider: string; model: string }>>) =>
  ({ has: (t) => !!ports[t], get: (t) => ports[t]! }) as ProviderLookup;
const run = (runner: ResilientLlmRunner, tier: Tier = 'FAST', budget: BudgetDecision = allowed) =>
  runner.run({ routing: routing(tier), budget, request, outputSchema: agentOutputSchema });

function setup(q: { fast?: (string | Error)[]; smart?: (string | Error)[]; fb?: (string | Error)[] }, timeoutMs = 1000) {
  const fast = new ScriptedPort('ollama', 'small', q.fast ?? []);
  const smart = new ScriptedPort('gemini', 'big', q.smart ?? []);
  const fb = new ScriptedPort('groq', 'fallback-model', q.fb ?? []);
  const runner = new ResilientLlmRunner(lookup({ FAST: fast, SMART: smart, FALLBACK: fb }), { timeoutMs });
  return { fast, smart, fb, runner };
}

describe('parseStructured', () => {
  it('accepts fenced JSON and prose around it', () => {
    expect(parseStructured('```json\n' + OK + '\n```', agentOutputSchema)).toMatchObject({ ok: true });
    expect(parseStructured('Claro! ' + OK + ' fim', agentOutputSchema)).toMatchObject({ ok: true });
  });
  it('reports malformed and schema-invalid output', () => {
    expect(parseStructured('nada', z.object({}))).toMatchObject({ ok: false });
    expect(parseStructured('{"type":"x"}', agentOutputSchema)).toMatchObject({ ok: false });
    expect(parseStructured('{oops}', agentOutputSchema)).toMatchObject({ ok: false, message: 'JSON malformado' });
  });
});

describe('ResilientLlmRunner', () => {
  it('uses the routed tier and does not touch fallbacks on success', async () => {
    const { runner, fast, fb } = setup({ fast: [OK] });
    const r = await run(runner);
    expect(r).toMatchObject({ ok: true, output: { type: 'final_answer' } });
    expect(r.attempts).toHaveLength(1);
    expect(r.attempts[0]).toMatchObject({ kind: 'primary', outcome: 'success', provider: 'ollama' });
    expect(fast.calls).toBe(1);
    expect(fb.calls).toBe(0);
  });

  it('falls back on 5xx and records providerError', async () => {
    const { runner, fb } = setup({ fast: [new LlmProviderError('ollama', 'HTTP 503', 503)], fb: [OK] });
    const r = await run(runner);
    expect(r.ok).toBe(true);
    expect(r.attempts.map((a) => [a.provider, a.kind, a.outcome, a.failureReason])).toEqual([
      ['ollama', 'primary', 'failed', 'providerError'],
      ['groq', 'fallback', 'success', undefined],
    ]);
    expect(r.attempts[0]).toMatchObject({ httpStatus: 503 });
    expect(fb.calls).toBe(1);
  });

  it('records rateLimit for HTTP 429', async () => {
    const { runner } = setup({ fast: [new LlmProviderError('ollama', 'HTTP 429', 429)], fb: [OK] });
    const r = await run(runner);
    expect(r.attempts[0]).toMatchObject({ failureReason: 'rateLimit', httpStatus: 429 });
    expect(r.ok).toBe(true);
  });

  it('falls back on network errors', async () => {
    const { runner } = setup({ fast: [new Error('ECONNRESET')], fb: [OK] });
    const r = await run(runner);
    expect(r.attempts[0]).toMatchObject({ failureReason: 'providerError', errorMessage: 'ECONNRESET' });
    expect(r.ok).toBe(true);
  });

  it('retries once with a correction on invalid JSON before falling back', async () => {
    const { runner, fast, fb } = setup({ fast: ['isto não é json', OK] });
    const r = await run(runner);
    expect(r.ok).toBe(true);
    expect(r.attempts.map((a) => [a.kind, a.outcome, a.failureReason])).toEqual([
      ['primary', 'failed', 'schemaValidationError'],
      ['schema_retry', 'success', undefined],
    ]);
    expect(fb.calls).toBe(0);
    const retryMessages = fast.requests[1]!.messages;
    expect(retryMessages).toHaveLength(3);
    expect(retryMessages[2]!.content).toMatch(/inválida/);
    // tokens of the failed attempt are still reported so cost accounting stays honest
    expect(r.attempts[0]!.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
  });

  it('falls back after the correction also fails validation', async () => {
    const { runner, fb } = setup({ fast: ['ruim', '{"type":"outro"}'], fb: [OK] });
    const r = await run(runner);
    expect(r.ok).toBe(true);
    expect(r.attempts.map((a) => [a.provider, a.kind, a.failureReason])).toEqual([
      ['ollama', 'primary', 'schemaValidationError'],
      ['ollama', 'schema_retry', 'schemaValidationError'],
      ['groq', 'fallback', undefined],
    ]);
    expect(fb.calls).toBe(1);
  });

  it('falls back after a timeout', async () => {
    const hang = { provider: 'ollama' as const, model: 'slow', generate: () => new Promise<never>(() => undefined) };
    const fb = new ScriptedPort('groq', 'fb', [OK]);
    const runner = new ResilientLlmRunner(lookup({ FAST: hang, FALLBACK: fb }), { timeoutMs: 20 });
    const r = await run(runner);
    expect(r.ok).toBe(true);
    expect(r.attempts[0]).toMatchObject({ failureReason: 'providerError' });
    expect(r.attempts[0]!.errorMessage).toMatch(/timeout/);
  });

  it('tries FALLBACK and then the other main tier, then reports ALL_PROVIDERS_FAILED', async () => {
    const err = () => new LlmProviderError('x' as never, 'HTTP 500', 500);
    const { runner } = setup({ fast: [err()], fb: [err()], smart: [err()] });
    const r = await run(runner);
    expect(r).toMatchObject({ ok: false, code: 'ALL_PROVIDERS_FAILED', lastFailureReason: 'providerError' });
    expect(r.attempts.map((a) => a.tier)).toEqual(['FAST', 'FALLBACK', 'SMART']);
  });

  it('does not call any provider when the budget guard blocked the turn', async () => {
    const { runner, fast } = setup({ fast: [OK] });
    const blocked: BudgetDecision = {
      allowed: false, code: 'BUDGET_EXCEEDED', sessionStatus: 'budget_exceeded', humanEscalation: true, message: 'x',
      accumulatedCostUsd: 1, estimatedCostUsd: 1, projectedCostUsd: 2, maxBudgetUsd: 1,
    };
    const r = await run(runner, 'FAST', blocked);
    expect(r).toMatchObject({ ok: false, code: 'BUDGET_BLOCKED' });
    expect(fast.calls).toBe(0);
  });

  it('skips fallback entries that are the same provider+model as an earlier one', () => {
    const same = { provider: 'gemini', model: 'm' };
    const runner = new ResilientLlmRunner(lookup({ FAST: same, SMART: same, FALLBACK: same }));
    expect(runner.chain('FAST')).toEqual(['FAST']);
  });
});
