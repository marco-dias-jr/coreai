import { describe, expect, it } from 'vitest';
import { InMemoryBillingRepository } from '../billing/testing/in-memory-billing.repository';
import { PolicyRouterService } from '../llm/policy-router.service';
import { PiiRedactorService } from '../pii/pii-redactor.service';
import { SessionReplayService } from './session-replay.service';
import { InMemoryStore } from './testing/in-memory-store';

function setup() {
  const store = new InMemoryStore();
  const billing = new InMemoryBillingRepository(
    [],
    { t1: { autoApproveLimitBrl: 100, allowedTools: ['list_tenant_invoices', 'apply_promotional_credit'] } },
  );
  const router = new PolicyRouterService();
  const redactor = new PiiRedactorService();

  const replayService = new SessionReplayService(store, store, store, billing, router, redactor);
  return { store, billing, replayService };
}

describe('SessionReplayService', () => {
  it('reconstructs full audit timeline and verifies integrity in audit mode', async () => {
    const { store, replayService } = setup();

    const session = store.seedSession('t1', { totalCostUsd: 0.005, totalTokens: 300 });

    const { record: toolExec } = await store.begin({
      tenantId: 't1',
      sessionId: session.id,
      toolName: 'list_tenant_invoices',
      idempotencyKey: 'idem-1',
      argsHash: 'hash-1',
    });

    await store.recordSpan('t1', {
      sessionId: session.id,
      stepIndex: 0,
      spanType: 'llm_call',
      provider: 'ollama',
      model: 'qwen2.5:3b',
      stopReason: 'end_turn',
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.001,
      latencyMs: 50,
      sanitizedPayload: { input: 'qual o status da fatura?', output: '{"type":"tool_call","tool":"list_tenant_invoices","args":{}}', tier: 'FAST' },
    });

    await store.recordSpan('t1', {
      sessionId: session.id,
      stepIndex: 1,
      spanType: 'tool_call',
      provider: null,
      model: null,
      stopReason: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      latencyMs: 10,
      sanitizedPayload: { tool: 'list_tenant_invoices', toolExecutionId: toolExec.id, status: 'completed' },
    });

    const result = await replayService.replaySession({
      tenantId: 't1',
      sessionId: session.id,
      mode: 'audit',
    });

    expect(result.mode).toBe('audit');
    expect(result.timeline).toHaveLength(2);
    expect(result.timeline![0]!.integrityVerified).toBe(true);
    expect(result.timeline![1]!.integrityVerified).toBe(true);
    expect(result.auditSummary?.integrityValid).toBe(true);
    expect(result.auditSummary?.totalSpans).toBe(2);
  });

  it('runs dry_run mode testing routing decisions and tool policies against historical inputs', async () => {
    const { store, replayService } = setup();

    const session = store.seedSession('t1');

    await store.recordSpan('t1', {
      sessionId: session.id,
      stepIndex: 0,
      spanType: 'llm_call',
      provider: 'ollama',
      model: 'qwen2.5:3b',
      stopReason: 'end_turn',
      inputTokens: 80,
      outputTokens: 40,
      costUsd: 0.001,
      latencyMs: 40,
      sanitizedPayload: {
        input: 'Preciso de um estorno urgente da fatura',
        tier: 'FAST', // historical ran as FAST
        output: '...',
      },
    });

    await store.recordSpan('t1', {
      sessionId: session.id,
      stepIndex: 1,
      spanType: 'tool_call',
      provider: null,
      model: null,
      stopReason: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      sanitizedPayload: {
        tool: 'refund_invoice', // not in allowedTools for t1!
        args: { invoiceId: '123' },
      },
    });

    const result = await replayService.replaySession({
      tenantId: 't1',
      sessionId: session.id,
      mode: 'dry_run',
    });

    expect(result.mode).toBe('dry_run');
    expect(result.dryRunSteps).toHaveLength(2);

    // Step 0: PolicyRouter reclassifies 'estorno' as SMART
    expect(result.dryRunSteps![0]!.simulatedRouting.tier).toBe('SMART');
    expect(result.dryRunSteps![0]!.notes[0]).toContain('alteraria o tier de FAST para SMART');

    // Step 1: refund_invoice is not allowed for t1
    expect(result.dryRunSteps![1]!.policyApproved).toBe(false);
    expect(result.dryRunSteps![1]!.notes[0]).toContain('BLOQUEADA pela política atual do tenant');
  });
});
