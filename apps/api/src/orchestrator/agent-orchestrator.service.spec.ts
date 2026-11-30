import { describe, expect, it } from 'vitest';
import { createBillingToolRegistry } from '../billing/tools/tool-registry';
import { InMemoryBillingRepository } from '../billing/testing/in-memory-billing.repository';
import { TaskBudgetGuardService } from '../budget/task-budget-guard.service';
import { LlmProviderError } from '../llm/llm.types';
import { PolicyRouterService } from '../llm/policy-router.service';
import { ProviderLookup, ResilientLlmRunner } from '../llm/resilient-llm.runner';
import { Scripted, ScriptedPort } from '../llm/testing/scripted-port';
import { PiiRedactorService } from '../pii/pii-redactor.service';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { InMemoryStore } from './testing/in-memory-store';
import { ToolExecutorService } from './tool-executor.service';

const CNPJ = '11.222.333/0001-81';
const A = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e'; // t1 open 89.90
const BIG = 'beef0000-aaaa-4bbb-8ccc-eeeeeeeeeeee'; // t1 overdue 250 (limit 100)

const tool = (name: string, args: unknown) => JSON.stringify({ type: 'tool_call', tool: name, args });
const answer = (text: string) => JSON.stringify({ type: 'final_answer', answer: text });

function setup(opts: {
  queue?: Scripted[];
  smart?: Scripted[];
  fallback?: Scripted[];
  maxBudget?: number;
  maxSteps?: number;
  restore?: boolean;
  usage?: { inputTokens: number; outputTokens: number };
  store?: InMemoryStore;
} = {}) {
  const store = opts.store ?? new InMemoryStore(opts.maxBudget ?? 0.5);
  const billing = new InMemoryBillingRepository(
    [
      { id: A, tenantId: 't1', customerName: 'Padaria Estrela', customerTaxId: CNPJ, amountBrl: 89.9, status: 'open', dueDate: '2026-12-05' },
      { id: BIG, tenantId: 't1', customerName: 'Mercado', customerTaxId: '11.444.777/0001-61', amountBrl: 250, status: 'overdue', dueDate: '2026-10-20' },
    ],
    { t1: { autoApproveLimitBrl: 100, allowedTools: [] } },
  );
  const redactor = new PiiRedactorService();
  const tools = createBillingToolRegistry(billing, { baseUrl: 'https://pay.test' });
  const allowed = async () => tools.names();

  // FAST and SMART draw from one shared queue unless `smart` is given (needed for fallback scenarios).
  const shared = opts.queue ?? [];
  const fast = new ScriptedPort('ollama', 'qwen2.5:3b', shared);
  const smart = new ScriptedPort('gemini', 'gemini-2.5-flash', opts.smart ?? shared, opts.usage);
  const fallback = new ScriptedPort('groq', 'llama-3.3-70b-versatile', opts.fallback ?? []);
  const registry = { has: (t) => (t === 'FALLBACK' ? !!opts.fallback : true), get: (t) => ({ FAST: fast, SMART: smart, FALLBACK: fallback })[t] } as ProviderLookup;

  const orchestrator = new AgentOrchestratorService(
    {
      sessions: store,
      router: new PolicyRouterService(),
      guard: new TaskBudgetGuardService(store),
      runner: new ResilientLlmRunner(registry, { timeoutMs: 1000 }),
      executor: new ToolExecutorService(tools, store, store, redactor, allowed),
      tools,
      redactor,
      allowedTools: allowed,
    },
    { maxSteps: opts.maxSteps ?? 5, restoreFinalAnswer: opts.restore ?? false },
  );
  return { orchestrator, store, billing, fast, smart, fallback, shared };
}

describe('AgentOrchestratorService', () => {
  it('runs tool_call -> tool_call -> cached tool_call -> final_answer, keeping PII out of the model and the traces', async () => {
    const t = setup({
      queue: [
        tool('list_tenant_invoices', { customerTaxId: '[CNPJ_1]' }),
        tool('apply_promotional_credit', { invoiceId: A, amountBrl: 10 }),
        tool('apply_promotional_credit', { amountBrl: 10, invoiceId: A }), // same call, different key order
        answer('Crédito de R$ 10,00 aplicado.'),
      ],
    });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: `Aplique um crédito de R$ 10 na fatura do cliente ${CNPJ}` });

    expect(r).toMatchObject({ status: 'completed', steps: 4, humanEscalation: false, answer: 'Crédito de R$ 10,00 aplicado.' });

    // tool saw the restored document, the model only the token
    expect(t.billing.listCalls[0]!.filter.customerTaxIdDigits).toBe('11222333000181');
    const firstRequest = t.fast.requests[0] ?? t.smart.requests[0]!;
    expect(firstRequest.messages[0]!.content).toContain('[CNPJ_1]');

    // idempotency: the repeated mutation hit the ledger once and was replayed from cache
    expect(t.billing.ledger).toHaveLength(1);
    const toolSpans = t.store.spans.filter((s) => s.spanType === 'tool_call');
    expect(toolSpans.map((s) => (s.sanitizedPayload as { cached: boolean }).cached)).toEqual([false, false, true]);
    expect([...t.store.toolRows.values()]).toHaveLength(2); // list + credit

    // no PII anywhere the model or the database could see it
    const allRequests = JSON.stringify([...t.fast.requests, ...t.smart.requests]);
    const allSpans = JSON.stringify(t.store.spans.map((s) => s.sanitizedPayload));
    const allToolRows = JSON.stringify([...t.store.toolRows.values()]);
    for (const blob of [allRequests, allSpans, allToolRows]) expect(blob).not.toMatch(/11\.?222\.?333\/?0001-?81/);

    // spans are sequential and session totals equal the sum of the spans
    expect(t.store.spans.map((s) => s.stepIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const session = [...t.store.sessions.values()][0]!;
    expect(session.status).toBe('completed');
    expect(session.totalTokens).toBe(t.store.spans.reduce((n, s) => n + s.inputTokens + s.outputTokens, 0));
    expect(session.totalCostUsd).toBeCloseTo(t.store.spans.reduce((n, s) => n + s.costUsd, 0), 10);
    expect(r.turnCostUsd).toBeCloseTo(session.totalCostUsd, 10);
  });

  it('pauses and returns awaiting_approval when tool requires human approval', async () => {
    const t = setup({
      queue: [tool('apply_promotional_credit', { invoiceId: BIG, amountBrl: 150 })],
    });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Aplique crédito de R$ 150 na fatura grande' });

    expect(r.status).toBe('awaiting_approval');
    expect(r.humanEscalation).toBe(true);
    expect(r.approvalId).toBeDefined();
    expect(t.billing.ledger).toHaveLength(0); // ledger not modified yet

    const session = await t.store.findSession('t1', r.sessionId);
    expect(session?.status).toBe('awaiting_approval');
  });

  it('maintains multi-turn context between sequential turns on the same session', async () => {
    const store = new InMemoryStore();
    const t1 = setup({ store, queue: [answer('Olá, como posso ajudar?')] });

    const turn1 = await t1.orchestrator.handleTurn({
      tenantId: 't1',
      userMessage: 'Olá!',
    });
    expect(turn1.status).toBe('completed');

    const t2 = setup({ store, queue: [answer('O seu saldo é zero.')] });
    const turn2 = await t2.orchestrator.handleTurn({
      tenantId: 't1',
      sessionId: turn1.sessionId,
      userMessage: 'Qual o meu saldo?',
    });
    expect(turn2.status).toBe('completed');

    // The second LLM request contains the history reconstructed from spans
    const secondReq = t2.fast.requests[0] ?? t2.smart.requests[0]!;
    expect(secondReq.messages).toHaveLength(3); // prior user, prior assistant, current user
    expect(secondReq.messages[0]!.content).toBe('Olá!');
    expect(secondReq.messages[1]!.content).toBe('Olá, como posso ajudar?');
    expect(secondReq.messages[2]!.content).toBe('Qual o meu saldo?');
  });

  it('blocks with BUDGET_EXCEEDED before any LLM call and ends the session safely', async () => {
    const t = setup({ queue: [answer('nunca')], maxBudget: 0.0001 });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Preciso de um estorno da fatura 55' });
    expect(r).toMatchObject({ status: 'budget_exceeded', code: 'BUDGET_EXCEEDED', humanEscalation: true, steps: 0 });
    expect(r.answer).toMatch(/humano/);
    expect(t.shared).toHaveLength(1); // untouched queue: no provider was called
    expect([...t.store.sessions.values()][0]!.status).toBe('budget_exceeded');
    expect(t.store.spans.map((s) => s.spanType)).toEqual(['guardrail']);

    // a session already over budget is refused immediately on the next turn
    const again = await t.orchestrator.handleTurn({ tenantId: 't1', sessionId: r.sessionId, userMessage: 'oi' });
    expect(again).toMatchObject({ status: 'budget_exceeded', humanEscalation: true });
  });

  it('stops mid-loop when the accumulated cost reaches the cap', async () => {
    const t = setup({ queue: [tool('list_tenant_invoices', {}), answer('x')], maxBudget: 0.004, usage: { inputTokens: 0, outputTokens: 1000 } });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Preciso do estorno da fatura' });
    expect(r.status).toBe('budget_exceeded');
    expect(t.store.spans.filter((s) => s.spanType === 'llm_call')).toHaveLength(1);
  });

  it('records the fallback trail (providerError) in execution_spans', async () => {
    const t = setup({
      smart: [new LlmProviderError('gemini', 'HTTP 503', 503)],
      fallback: [answer('Resposta via fallback')],
    });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Quero o estorno da fatura 10' });
    expect(r).toMatchObject({ status: 'completed', answer: 'Resposta via fallback' });
    const llm = t.store.spans.filter((s) => s.spanType === 'llm_call');
    expect(llm.map((s) => [s.provider, (s.sanitizedPayload as Record<string, unknown>).kind, (s.sanitizedPayload as Record<string, unknown>).failureReason])).toEqual([
      ['gemini', 'primary', 'providerError'],
      ['groq', 'fallback', undefined],
    ]);
    expect(llm[1]!.inputTokens).toBe(100);
  });

  it('enforces maxSteps to prevent loops', async () => {
    const t = setup({ queue: Array.from({ length: 10 }, () => tool('list_tenant_invoices', {})), maxSteps: 3 });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Liste tudo, por favor' });
    expect(r).toMatchObject({ status: 'max_steps_exceeded', steps: 3, humanEscalation: true });
    expect([...t.store.sessions.values()][0]!.status).toBe('failed');
    expect(t.shared).toHaveLength(7);
  });

  it('fails safely, with all attempts recorded, when every provider fails', async () => {
    const err = () => new LlmProviderError('gemini', 'HTTP 500', 500);
    const t = setup({ smart: [err(), err()], fallback: [err()] });
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', userMessage: 'Quero o estorno da fatura 10' });
    expect(r).toMatchObject({ status: 'failed', code: 'ALL_PROVIDERS_FAILED', humanEscalation: true });
    expect(t.store.spans.filter((s) => s.spanType === 'llm_call').length).toBeGreaterThanOrEqual(2);
    expect([...t.store.sessions.values()][0]!.status).toBe('failed');
  });

  it('rejects sessions that belong to another tenant', async () => {
    const t = setup({ queue: [answer('x')] });
    const foreign = t.store.seedSession('t2');
    const r = await t.orchestrator.handleTurn({ tenantId: 't1', sessionId: foreign.id, userMessage: 'oi' });
    expect(r).toMatchObject({ status: 'failed', code: 'SESSION_NOT_FOUND', humanEscalation: true });
    expect(t.store.spans).toHaveLength(0);
  });

  it('restores tokens in the final answer only when explicitly enabled', async () => {
    const msg = `Qual o status da fatura do cliente ${CNPJ}?`;
    const off = setup({ queue: [answer('Cliente [CNPJ_1] está em dia.')] });
    expect((await off.orchestrator.handleTurn({ tenantId: 't1', userMessage: msg })).answer).toBe('Cliente [CNPJ_1] está em dia.');

    const on = setup({ queue: [answer('Cliente [CNPJ_1] está em dia.')], restore: true });
    expect((await on.orchestrator.handleTurn({ tenantId: 't1', userMessage: msg })).answer).toBe(`Cliente ${CNPJ} está em dia.`);
    // persisted traces stay tokenized either way
    expect(JSON.stringify(on.store.spans)).not.toContain(CNPJ);
  });
});
