import { InvoiceStatus } from '@coreai/shared';
import { and, eq, sql } from 'drizzle-orm';
import { Database } from '../db/client';
import { invoices, ledgerEntries, tenants } from '../db/schema';
import { BillingRepository, LedgerEntry, InvoiceFilter, InvoiceRecord, TenantPolicy, TenantRecord } from './billing.repository';

type InvoiceRow = typeof invoices.$inferSelect;
type TenantRow = typeof tenants.$inferSelect;

const toInvoice = (r: InvoiceRow): InvoiceRecord => ({
  id: r.id, customerName: r.customerName, customerTaxId: r.customerTaxId,
  amountBrl: Number(r.amountBrl), status: r.status as InvoiceStatus, dueDate: r.dueDate,
});

const toTenant = (r: TenantRow): TenantRecord => ({
  id: r.id,
  name: r.name,
  maxTaskBudgetUsd: Number(r.maxTaskBudgetUsd),
  autoApproveLimitBrl: Number(r.autoApproveLimitBrl),
  allowedTools: r.allowedTools,
});

export class DrizzleBillingRepository implements BillingRepository {
  constructor(private readonly db: Database) {}

  async listTenants(): Promise<TenantRecord[]> {
    const rows = await this.db.select().from(tenants).orderBy(tenants.name);
    return rows.map(toTenant);
  }

  async getTenant(tenantId: string): Promise<TenantRecord | null> {
    const [row] = await this.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return row ? toTenant(row) : null;
  }

  async listInvoices(tenantId: string, filter: InvoiceFilter): Promise<InvoiceRecord[]> {
    const conds = [eq(invoices.tenantId, tenantId)];
    if (filter.status) conds.push(eq(invoices.status, filter.status));
    if (filter.customerTaxIdDigits) {
      conds.push(sql`regexp_replace(${invoices.customerTaxId}, '[^0-9]', '', 'g') = ${filter.customerTaxIdDigits}`);
    }
    const rows = await this.db.select().from(invoices).where(and(...conds)).orderBy(invoices.dueDate).limit(filter.limit);
    return rows.map(toInvoice);
  }

  async findInvoice(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null> {
    const [row] = await this.db.select().from(invoices)
      .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId))).limit(1);
    return row ? toInvoice(row) : null;
  }

  async getTenantPolicy(tenantId: string): Promise<TenantPolicy | null> {
    const [row] = await this.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    return row ? { autoApproveLimitBrl: Number(row.autoApproveLimitBrl), allowedTools: row.allowedTools } : null;
  }

  async recordCredit(input: { tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string }) {
    return this.recordLedgerEntry({ ...input, type: 'credit' });
  }

  async recordRefund(input: { tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string }) {
    return this.recordLedgerEntry({ ...input, type: 'refund' });
  }

  private async recordLedgerEntry(input: { tenantId: string; invoiceId: string; type: 'credit' | 'refund'; amountBrl: number; idempotencyKey: string }) {
    const toEntry = (r: typeof ledgerEntries.$inferSelect): LedgerEntry => ({
      id: r.id, invoiceId: r.invoiceId, type: r.type as 'credit' | 'refund', amountBrl: Number(r.amountBrl), createdAt: r.createdAt,
    });
    const [inserted] = await this.db.insert(ledgerEntries).values({
      tenantId: input.tenantId, invoiceId: input.invoiceId, type: input.type,
      amountBrl: input.amountBrl.toFixed(2), idempotencyKey: input.idempotencyKey,
    }).onConflictDoNothing().returning();
    if (inserted) return { entry: toEntry(inserted), created: true };

    const [existing] = await this.db.select().from(ledgerEntries)
      .where(and(eq(ledgerEntries.idempotencyKey, input.idempotencyKey), eq(ledgerEntries.tenantId, input.tenantId))).limit(1);
    if (!existing) throw new Error('Idempotency key conflict with an entry outside this tenant');
    return { entry: toEntry(existing), created: false };
  }
}
