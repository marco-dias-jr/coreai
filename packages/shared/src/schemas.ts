import { z } from 'zod';

export const invoiceStatusSchema = z.enum(['open', 'paid', 'overdue', 'cancelled']);
export const ledgerEntryTypeSchema = z.enum(['charge', 'payment', 'refund', 'adjustment', 'writeoff', 'credit']);
export const sessionStatusSchema = z.enum(['running', 'awaiting_approval', 'completed', 'failed', 'budget_exceeded', 'rejected']);
export const spanTypeSchema = z.enum(['llm_call', 'tool_call', 'guardrail', 'approval']);
export const toolExecutionStatusSchema = z.enum(['pending', 'pending_approval', 'succeeded', 'completed', 'failed', 'blocked', 'rejected']);
export const approvalStatusSchema = z.enum(['pending', 'approved', 'rejected']);
export const toolNameSchema = z.enum(['list_tenant_invoices', 'issue_payment_link', 'apply_promotional_credit', 'refund_invoice']);

export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>;
export type LedgerEntryType = z.infer<typeof ledgerEntryTypeSchema>;
export type SessionStatus = z.infer<typeof sessionStatusSchema>;
export type SpanType = z.infer<typeof spanTypeSchema>;
export type ToolExecutionStatus = z.infer<typeof toolExecutionStatusSchema>;
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;
export type ToolName = z.infer<typeof toolNameSchema>;

export const tenantSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  maxTaskBudgetUsd: z.number().nonnegative(),
  autoApproveLimitBrl: z.number().nonnegative(),
  allowedTools: z.array(toolNameSchema),
});
export type Tenant = z.infer<typeof tenantSchema>;
