import { InvoiceStatus } from '@coreai/shared';
import {
  BillingRepository, LedgerEntry, InvoiceFilter, InvoiceRecord, TenantPolicy, TenantRecord,
} from '../billing.repository';

export interface LedgerRow extends LedgerEntry { tenantId: string; idempotencyKey: string }

/** Test double mirroring the Drizzle repository's tenant scoping and idempotent ledger insert. */
export class InMemoryBillingRepository implements BillingRepository {
  readonly ledger: LedgerRow[] = [];
  readonly listCalls: { tenantId: string; filter: InvoiceFilter }[] = [];
  private seq = 0;

  constructor(
    private readonly invoices: (InvoiceRecord & { tenantId: string })[],
    private readonly policies: Record<string, TenantPolicy>,
    private readonly tenantsList: TenantRecord[] = [],
  ) {}

  async listTenants(): Promise<TenantRecord[]> {
    if (this.tenantsList.length > 0) return this.tenantsList;
    return Object.entries(this.policies).map(([id, p]) => ({
      id,
      name: `Tenant ${id}`,
      maxTaskBudgetUsd: 1.0,
      autoApproveLimitBrl: p.autoApproveLimitBrl,
      allowedTools: p.allowedTools,
    }));
  }

  async getTenant(tenantId: string): Promise<TenantRecord | null> {
    const list = await this.listTenants();
    return list.find((t) => t.id === tenantId) ?? null;
  }

  async listInvoices(tenantId: string, filter: InvoiceFilter): Promise<InvoiceRecord[]> {
    this.listCalls.push({ tenantId, filter });
    return this.invoices
      .filter((i) => i.tenantId === tenantId)
      .filter((i) => !filter.status || i.status === (filter.status as InvoiceStatus))
      .filter((i) => !filter.customerTaxIdDigits || i.customerTaxId.replace(/\D/g, '') === filter.customerTaxIdDigits)
      .slice(0, filter.limit);
  }

  async findInvoice(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null> {
    return this.invoices.find((i) => i.id === invoiceId && i.tenantId === tenantId) ?? null;
  }

  async getTenantPolicy(tenantId: string): Promise<TenantPolicy | null> {
    return this.policies[tenantId] ?? null;
  }

  async recordCredit(input: { tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string }) {
    return this.record(input, 'credit');
  }

  async recordRefund(input: { tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string }) {
    return this.record(input, 'refund');
  }

  private async record(input: { tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string }, type: 'credit' | 'refund') {
    const existing = this.ledger.find((l) => l.idempotencyKey === input.idempotencyKey);
    if (existing) {
      if (existing.tenantId !== input.tenantId) throw new Error('Idempotency key conflict');
      return { entry: existing, created: false };
    }
    const row: LedgerRow = {
      id: `ledger-${++this.seq}`, tenantId: input.tenantId, invoiceId: input.invoiceId, type,
      amountBrl: input.amountBrl, createdAt: new Date('2026-11-30T12:00:00Z'), idempotencyKey: input.idempotencyKey,
    };
    this.ledger.push(row);
    return { entry: row, created: true };
  }
}
