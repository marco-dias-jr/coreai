import { InvoiceStatus } from '@coreai/shared';

export const BILLING_REPOSITORY = Symbol('BILLING_REPOSITORY');

export interface InvoiceRecord {
  id: string;
  customerName: string;
  customerTaxId: string;
  amountBrl: number;
  status: InvoiceStatus;
  dueDate: string;
}

export interface InvoiceFilter {
  /** Digits only (already restored from PII tokens and normalized). */
  customerTaxIdDigits?: string;
  status?: InvoiceStatus;
  limit: number;
}

export interface TenantRecord {
  id: string;
  name: string;
  maxTaskBudgetUsd: number;
  autoApproveLimitBrl: number;
  allowedTools: string[];
}

export interface TenantPolicy { autoApproveLimitBrl: number; allowedTools: string[] }
export interface LedgerEntry { id: string; invoiceId: string; type: 'credit' | 'refund' | 'charge' | 'payment'; amountBrl: number; createdAt: Date }

/** Every method is scoped by tenantId: a row of another tenant is indistinguishable from a missing one. */
export interface BillingRepository {
  listTenants(): Promise<TenantRecord[]>;
  getTenant(tenantId: string): Promise<TenantRecord | null>;
  listInvoices(tenantId: string, filter: InvoiceFilter): Promise<InvoiceRecord[]>;
  findInvoice(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null>;
  getTenantPolicy(tenantId: string): Promise<TenantPolicy | null>;
  /** Append-only ledger insert, deduplicated by idempotencyKey. Returns the existing entry when the key was already used. */
  recordCredit(input: {
    tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string;
  }): Promise<{ entry: LedgerEntry; created: boolean }>;
  recordRefund(input: {
    tenantId: string; invoiceId: string; amountBrl: number; idempotencyKey: string;
  }): Promise<{ entry: LedgerEntry; created: boolean }>;
}
