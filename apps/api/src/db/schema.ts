import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid, date } from 'drizzle-orm/pg-core';

export const invoiceStatus = pgEnum('invoice_status', ['open', 'paid', 'overdue', 'cancelled']);
export const ledgerType = pgEnum('ledger_entry_type', ['charge', 'payment', 'refund', 'adjustment', 'writeoff', 'credit']);
export const sessionStatus = pgEnum('session_status', ['running', 'awaiting_approval', 'completed', 'failed', 'budget_exceeded', 'rejected']);
export const spanType = pgEnum('span_type', ['llm_call', 'tool_call', 'guardrail', 'approval']);
export const toolStatus = pgEnum('tool_execution_status', ['pending', 'pending_approval', 'succeeded', 'completed', 'failed', 'blocked', 'rejected']);
export const approvalStatus = pgEnum('approval_status', ['pending', 'approved', 'rejected']);

const money = (name: string) => numeric(name, { precision: 14, scale: 2 });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const tenants = pgTable('tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  maxTaskBudgetUsd: numeric('max_task_budget_usd', { precision: 10, scale: 4 }).notNull(),
  autoApproveLimitBrl: money('auto_approve_limit_brl').notNull(),
  allowedTools: text('allowed_tools').array().notNull().default(sql`'{}'::text[]`),
});

export const invoices = pgTable('invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerName: text('customer_name').notNull(),
  customerTaxId: text('customer_tax_id').notNull(),
  amountBrl: money('amount_brl').notNull(),
  status: invoiceStatus('status').notNull().default('open'),
  dueDate: date('due_date').notNull(),
}, (t) => [index('invoices_tenant_status_idx').on(t.tenantId, t.status), check('invoices_amount_positive', sql`${t.amountBrl} > 0`)]);

// Append-only: corrections are new entries, never UPDATE/DELETE.
export const ledgerEntries = pgTable('ledger_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id),
  type: ledgerType('type').notNull(),
  amountBrl: money('amount_brl').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  createdAt: createdAt(),
}, (t) => [index('ledger_tenant_invoice_idx').on(t.tenantId, t.invoiceId)]);

export const agentSessions = pgTable('agent_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  status: sessionStatus('status').notNull().default('running'),
  totalCostUsd: numeric('total_cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
  totalTokens: integer('total_tokens').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index('sessions_tenant_idx').on(t.tenantId, t.createdAt)]);

export const executionSpans = pgTable('execution_spans', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => agentSessions.id),
  stepIndex: integer('step_index').notNull(),
  spanType: spanType('span_type').notNull(),
  provider: text('provider'),
  model: text('model'),
  stopReason: text('stop_reason'),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).notNull().default('0'),
  latencyMs: integer('latency_ms').notNull().default(0),
  sanitizedPayload: jsonb('sanitized_payload'), // PII already redacted
  createdAt: createdAt(),
}, (t) => [uniqueIndex('spans_session_step_uq').on(t.sessionId, t.stepIndex)]);

export const toolExecutions = pgTable('tool_executions', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => agentSessions.id),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  toolName: text('tool_name').notNull(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  argsHash: text('args_hash').notNull(),
  status: toolStatus('status').notNull().default('pending'),
  resultPayload: jsonb('result_payload'),
  createdAt: createdAt(),
}, (t) => [index('tool_exec_session_idx').on(t.sessionId)]);

export const approvalRequests = pgTable('approval_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => agentSessions.id),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  toolExecutionId: uuid('tool_execution_id').notNull().references(() => toolExecutions.id),
  reason: text('reason').notNull(),
  status: approvalStatus('status').notNull().default('pending'),
  resolvedBy: text('resolved_by'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, (t) => [index('approvals_tenant_status_idx').on(t.tenantId, t.status)]);
