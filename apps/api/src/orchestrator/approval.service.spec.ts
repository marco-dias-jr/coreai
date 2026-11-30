import { describe, expect, it } from 'vitest';
import { InMemoryBillingRepository } from '../billing/testing/in-memory-billing.repository';
import { ApprovalError, ApprovalService } from './approval.service';
import { InMemoryStore } from './testing/in-memory-store';

const INV_A = '11111111-1111-4111-8111-111111111111';
const INV_B = '22222222-2222-4222-8222-222222222222';

function setup() {
  const store = new InMemoryStore();
  const billing = new InMemoryBillingRepository(
    [
      { id: INV_A, tenantId: 't1', customerName: 'Padaria Estrela', customerTaxId: '11.222.333/0001-81', amountBrl: 100, status: 'open', dueDate: '2026-12-05' },
      { id: INV_B, tenantId: 't1', customerName: 'Tech Sul', customerTaxId: '45.723.174/0001-10', amountBrl: 200, status: 'paid', dueDate: '2026-11-01' },
    ],
    { t1: { autoApproveLimitBrl: 50, allowedTools: ['apply_promotional_credit', 'refund_invoice'] } },
  );

  const approvalService = new ApprovalService(store, store, store, billing);
  return { store, billing, approvalService };
}

describe('ApprovalService (Human-in-the-Loop)', () => {
  it('approves a promotional credit above limit and creates an immutable ledger entry', async () => {
    const { store, billing, approvalService } = setup();

    const session = store.seedSession('t1', { status: 'awaiting_approval' });
    const { record: toolExec } = await store.begin({
      tenantId: 't1',
      sessionId: session.id,
      toolName: 'apply_promotional_credit',
      idempotencyKey: 'idem-cred-1',
      argsHash: 'hash-1',
    });

    await store.finish('t1', toolExec.id, 'pending_approval', {
      args: { invoiceId: INV_A, amountBrl: 80 },
    });

    const approval = await store.createApproval({
      tenantId: 't1',
      sessionId: session.id,
      toolExecutionId: toolExec.id,
      reason: 'Crédito de R$ 80,00 acima da alçada de R$ 50,00',
    });

    const res = await approvalService.resolveApproval({
      tenantId: 't1',
      approvalId: approval.id,
      decision: 'approved',
      resolvedBy: 'finance_manager@coreai.com',
      notes: 'Aprovado conforme negociação comercial.',
    });

    expect(res.sessionStatus).toBe('completed');
    expect(res.approval.status).toBe('approved');
    expect(res.ledgerEntryId).toBeDefined();

    // Ledger entry was created
    expect(billing.ledger).toHaveLength(1);
    expect(billing.ledger[0]).toMatchObject({
      tenantId: 't1',
      invoiceId: INV_A,
      amountBrl: 80,
      type: 'credit',
      idempotencyKey: 'idem-cred-1',
    });

    // Session is completed
    const updatedSession = await store.findSession('t1', session.id);
    expect(updatedSession?.status).toBe('completed');

    // Trying to resolve the same approval again throws INVALID_STATE
    await expect(
      approvalService.resolveApproval({
        tenantId: 't1',
        approvalId: approval.id,
        decision: 'approved',
        resolvedBy: 'other@coreai.com',
      }),
    ).rejects.toThrow(ApprovalError);
  });

  it('rejects an approval request and updates session without affecting ledger', async () => {
    const { store, billing, approvalService } = setup();

    const session = store.seedSession('t1', { status: 'awaiting_approval' });
    const { record: toolExec } = await store.begin({
      tenantId: 't1',
      sessionId: session.id,
      toolName: 'refund_invoice',
      idempotencyKey: 'idem-ref-1',
      argsHash: 'hash-2',
    });

    await store.finish('t1', toolExec.id, 'pending_approval', {
      args: { invoiceId: INV_B, amountBrl: 200 },
    });

    const approval = await store.createApproval({
      tenantId: 't1',
      sessionId: session.id,
      toolExecutionId: toolExec.id,
      reason: 'Estorno de fatura paga',
    });

    const res = await approvalService.resolveApproval({
      tenantId: 't1',
      approvalId: approval.id,
      decision: 'rejected',
      resolvedBy: 'director@coreai.com',
      notes: 'Cliente não comprovou pagamento em duplicidade.',
    });

    expect(res.sessionStatus).toBe('completed');
    expect(res.approval.status).toBe('rejected');
    expect(res.ledgerEntryId).toBeUndefined();

    // No ledger mutation
    expect(billing.ledger).toHaveLength(0);

    // Tool execution marked as rejected
    const updatedTool = await store.findToolExecution('t1', toolExec.id);
    expect(updatedTool?.status).toBe('rejected');
  });

  it('isolates approvals by tenantId', async () => {
    const { store, approvalService } = setup();

    const session = store.seedSession('t2');
    const { record: toolExec } = await store.begin({
      tenantId: 't2',
      sessionId: session.id,
      toolName: 'apply_promotional_credit',
      idempotencyKey: 'idem-t2',
      argsHash: 'hash-t2',
    });

    const approval = await store.createApproval({
      tenantId: 't2',
      sessionId: session.id,
      toolExecutionId: toolExec.id,
      reason: 'Tenant 2 approval',
    });

    // Attempting to resolve with tenant 't1' throws NOT_FOUND
    await expect(
      approvalService.resolveApproval({
        tenantId: 't1',
        approvalId: approval.id,
        decision: 'approved',
        resolvedBy: 'hacker@coreai.com',
      }),
    ).rejects.toThrow('Solicitação de aprovação não encontrada');
  });
});
