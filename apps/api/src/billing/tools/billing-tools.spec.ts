import { describe, expect, it } from 'vitest';
import { ToolExecutorService } from '../../orchestrator/tool-executor.service';
import { InMemoryStore } from '../../orchestrator/testing/in-memory-store';
import { PiiRedactorService } from '../../pii/pii-redactor.service';
import { InMemoryBillingRepository } from '../testing/in-memory-billing.repository';
import { ToolError } from './billing-tool';
import { createApplyPromotionalCreditTool } from './apply-promotional-credit.tool';
import { createIssuePaymentLinkTool } from './issue-payment-link.tool';
import { createListTenantInvoicesTool } from './list-tenant-invoices.tool';
import { createRefundInvoiceTool } from './refund-invoice.tool';
import { createBillingToolRegistry } from './tool-registry';

const A = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e'; // acme, open, 89.90
const B = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'; // globex, open, 45
const PAID = 'cafe0000-aaaa-4bbb-8ccc-dddddddddddd'; // acme, paid
const BIG = 'beef0000-aaaa-4bbb-8ccc-eeeeeeeeeeee'; // acme, open, 250

function repo() {
  return new InMemoryBillingRepository(
    [
      { id: A, tenantId: 't1', customerName: 'Padaria Estrela', customerTaxId: '11.222.333/0001-81', amountBrl: 89.9, status: 'open', dueDate: '2026-12-05' },
      { id: B, tenantId: 't2', customerName: 'Maria', customerTaxId: '111.444.777-35', amountBrl: 45, status: 'open', dueDate: '2026-12-10' },
      { id: PAID, tenantId: 't1', customerName: 'Tech Sul', customerTaxId: '45.723.174/0001-10', amountBrl: 1200, status: 'paid', dueDate: '2026-11-01' },
      { id: BIG, tenantId: 't1', customerName: 'Mercado', customerTaxId: '11.444.777/0001-61', amountBrl: 250, status: 'overdue', dueDate: '2026-10-20' },
    ],
    { t1: { autoApproveLimitBrl: 100, allowedTools: [] }, t2: { autoApproveLimitBrl: 50, allowedTools: [] } },
  );
}
const ctx = (tenantId = 't1', idempotencyKey = 'key-1') => ({ tenantId, sessionId: 's1', idempotencyKey });

describe('apply_promotional_credit', () => {
  it('is idempotent: same key twice => one ledger entry and identical result', async () => {
    const r = repo();
    const tool = createApplyPromotionalCreditTool(r);
    const args = { invoiceId: A, amountBrl: 10 };
    const first = await tool.execute(ctx(), args);
    const second = await tool.execute(ctx(), args);
    expect(r.ledger).toHaveLength(1);
    expect(r.ledger[0]).toMatchObject({ type: 'credit', amountBrl: 10, tenantId: 't1', invoiceId: A, idempotencyKey: 'key-1' });
    expect(second).toEqual(first);
  });

  it('a different key is a different (new) credit', async () => {
    const r = repo();
    const tool = createApplyPromotionalCreditTool(r);
    await tool.execute(ctx('t1', 'k1'), { invoiceId: A, amountBrl: 10 });
    await tool.execute(ctx('t1', 'k2'), { invoiceId: A, amountBrl: 10 });
    expect(r.ledger).toHaveLength(2);
  });

  it('blocks credits above the tenant auto-approve limit and writes nothing', async () => {
    const r = repo();
    const tool = createApplyPromotionalCreditTool(r);
    await expect(tool.execute(ctx(), { invoiceId: BIG, amountBrl: 150 })).rejects.toMatchObject({
      name: 'ToolError', code: 'REQUIRES_APPROVAL', kind: 'blocked',
    });
    expect(r.ledger).toHaveLength(0);
  });

  it('enforces tenant isolation, invoice state and amount ceiling', async () => {
    const r = repo();
    const tool = createApplyPromotionalCreditTool(r);
    await expect(tool.execute(ctx('t2'), { invoiceId: A, amountBrl: 5 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(tool.execute(ctx(), { invoiceId: PAID, amountBrl: 5 })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(tool.execute(ctx(), { invoiceId: A, amountBrl: 90 })).rejects.toBeInstanceOf(ToolError);
    expect(r.ledger).toHaveLength(0);
  });

  it('validates input with Zod (positive, 2 decimals, uuid)', () => {
    const tool = createApplyPromotionalCreditTool(repo());
    expect(tool.inputSchema.safeParse({ invoiceId: A, amountBrl: 10.5 }).success).toBe(true);
    expect(tool.inputSchema.safeParse({ invoiceId: A, amountBrl: -1 }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ invoiceId: A, amountBrl: 1.234 }).success).toBe(false);
    expect(tool.inputSchema.safeParse({ invoiceId: 'x', amountBrl: 1 }).success).toBe(false);
  });
});

describe('refund_invoice', () => {
  it('requires human approval for any refund on paid invoice and rejects open invoice', async () => {
    const r = repo();
    const tool = createRefundInvoiceTool(r);
    await expect(tool.execute(ctx(), { invoiceId: PAID, reason: 'Cobrança duplicada' })).rejects.toMatchObject({
      code: 'REQUIRES_APPROVAL',
      kind: 'blocked',
    });
    await expect(tool.execute(ctx(), { invoiceId: A, reason: 'Tentando estornar fatura aberta' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
  });
});

describe('list_tenant_invoices', () => {
  it('filters by tenant, document digits and status, and masks the document', async () => {
    const tool = createListTenantInvoicesTool(repo());
    const args = tool.inputSchema.parse({ customerTaxId: '11.222.333/0001-81' });
    const out = (await tool.execute(ctx(), args)) as { count: number; invoices: { invoiceId: string; customerTaxIdMasked: string }[] };
    expect(out.count).toBe(1);
    expect(out.invoices[0]!.invoiceId).toBe(A);
    expect(JSON.stringify(out)).not.toMatch(/11\.?222\.?333|11222333000181/);

    const other = (await tool.execute(ctx('t2'), tool.inputSchema.parse({}))) as { invoices: { invoiceId: string }[] };
    expect(other.invoices.map((i) => i.invoiceId)).toEqual([B]);

    const overdue = (await tool.execute(ctx(), tool.inputSchema.parse({ status: 'overdue' }))) as { count: number };
    expect(overdue.count).toBe(1);
  });
});

describe('issue_payment_link', () => {
  const now = () => new Date('2026-11-30T12:00:00Z');

  it('is deterministic per idempotency key and only for open/overdue invoices', async () => {
    const tool = createIssuePaymentLinkTool(repo(), { baseUrl: 'https://pay.test/', now });
    const a = (await tool.execute(ctx('t1', 'k1'), { invoiceId: A })) as { url: string };
    const b = (await tool.execute(ctx('t1', 'k1'), { invoiceId: A })) as { url: string };
    const c = (await tool.execute(ctx('t1', 'k2'), { invoiceId: A })) as { url: string };
    expect(a.url).toBe(b.url);
    expect(a.url).not.toBe(c.url);
    expect(a.url).toMatch(new RegExp(`^https://pay.test/pay/${A}\\?k=[0-9a-f]{24}$`));
    await expect(tool.execute(ctx(), { invoiceId: PAID })).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(tool.execute(ctx('t2'), { invoiceId: A })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('ToolExecutorService idempotency engine', () => {
  function executor() {
    const r = repo();
    const store = new InMemoryStore();
    const registry = createBillingToolRegistry(r, { baseUrl: 'https://pay.test', now: () => new Date('2026-11-30T12:00:00Z') });
    const ex = new ToolExecutorService(registry, store, store, new PiiRedactorService(), async () => registry.names());
    return { r, store, ex };
  }
  const call = (ex: ToolExecutorService, rawArgs: unknown, toolName = 'apply_promotional_credit', tenantId = 't1') =>
    ex.execute({ tenantId, sessionId: 's1', toolName, rawArgs, map: new Map() });

  it('replays the completed result for logically equal args (key order independent) without re-executing', async () => {
    const { r, store, ex } = executor();
    const first = await call(ex, { invoiceId: A, amountBrl: 10 });
    const second = await call(ex, { amountBrl: 10, invoiceId: A });
    expect(first).toMatchObject({ status: 'completed', cached: false });
    expect(second).toMatchObject({ status: 'completed', cached: true });
    expect(second.sanitizedResult).toEqual(first.sanitizedResult);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(r.ledger).toHaveLength(1);
    expect(store.toolRows.size).toBe(1);
  });

  it('different args produce a different key and a new execution', async () => {
    const { r, ex } = executor();
    await call(ex, { invoiceId: A, amountBrl: 10 });
    await call(ex, { invoiceId: A, amountBrl: 11 });
    expect(r.ledger).toHaveLength(2);
  });

  it('records pending_approval when approval is needed and creates approval request', async () => {
    const { store, ex } = executor();
    const outcome = await call(ex, { invoiceId: BIG, amountBrl: 150 });
    expect(outcome).toMatchObject({ status: 'pending_approval' });
    expect(outcome.approvalId).toBeDefined();
    expect(store.approvals.size).toBe(1);
  });

  it('records failed outcomes and rejects unknown tools / invalid args', async () => {
    const { store, ex } = executor();
    expect(await call(ex, { invoiceId: B, amountBrl: 5 })).toMatchObject({ status: 'failed' });
    expect(await call(ex, { invoiceId: 'nope', amountBrl: 5 })).toMatchObject({ status: 'rejected' });
    expect(await call(ex, {}, 'drop_database')).toMatchObject({ status: 'rejected' });
  });

  it('refuses tools the tenant is not allowed to use', async () => {
    const r = repo();
    const registry = createBillingToolRegistry(r, { baseUrl: 'https://pay.test' });
    const store = new InMemoryStore();
    const ex = new ToolExecutorService(registry, store, store, new PiiRedactorService(), async () => ['list_tenant_invoices']);
    const denied = await call(ex, { invoiceId: A, amountBrl: 10 });
    expect(denied).toMatchObject({ status: 'blocked' });
    expect(denied.sanitizedResult).toMatchObject({ error: { code: 'POLICY_DENIED' } });
    expect(r.ledger).toHaveLength(0);
    expect(await call(ex, {}, 'list_tenant_invoices')).toMatchObject({ status: 'completed' });
  });
});
