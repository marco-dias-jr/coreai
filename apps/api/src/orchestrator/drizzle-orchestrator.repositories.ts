import { ApprovalStatus, SessionStatus } from '@coreai/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { Database } from '../db/client';
import { agentSessions, approvalRequests, executionSpans, toolExecutions } from '../db/schema';
import {
  ApprovalRepository,
  ApprovalRequestRecord,
  FinishedToolStatus,
  SessionRecord,
  SessionRepository,
  SpanInput,
  SpanRecord,
  ToolExecutionRecord,
  ToolExecutionRepository,
} from './orchestrator.repositories';

const toSession = (r: typeof agentSessions.$inferSelect): SessionRecord => ({
  id: r.id, tenantId: r.tenantId, status: r.status as SessionStatus,
  totalCostUsd: Number(r.totalCostUsd), totalTokens: r.totalTokens, createdAt: r.createdAt,
});

const toSpan = (r: typeof executionSpans.$inferSelect): SpanRecord => ({
  id: r.id, sessionId: r.sessionId, stepIndex: r.stepIndex, spanType: r.spanType,
  provider: r.provider, model: r.model, stopReason: r.stopReason,
  inputTokens: r.inputTokens, outputTokens: r.outputTokens,
  costUsd: Number(r.costUsd), latencyMs: r.latencyMs, sanitizedPayload: r.sanitizedPayload,
  createdAt: r.createdAt,
});

const toTool = (r: typeof toolExecutions.$inferSelect): ToolExecutionRecord => ({
  id: r.id, sessionId: r.sessionId, tenantId: r.tenantId, toolName: r.toolName,
  idempotencyKey: r.idempotencyKey, argsHash: r.argsHash, status: r.status, resultPayload: r.resultPayload,
  createdAt: r.createdAt,
});

const toApproval = (r: typeof approvalRequests.$inferSelect): ApprovalRequestRecord => ({
  id: r.id, sessionId: r.sessionId, tenantId: r.tenantId, toolExecutionId: r.toolExecutionId,
  reason: r.reason, status: r.status, resolvedBy: r.resolvedBy, resolvedAt: r.resolvedAt,
});

export class DrizzleSessionRepository implements SessionRepository {
  constructor(private readonly db: Database) {}

  async createSession(tenantId: string): Promise<SessionRecord> {
    const [row] = await this.db.insert(agentSessions).values({ tenantId }).returning();
    if (!row) throw new Error('Failed to create agent session');
    return toSession(row);
  }

  async findSession(tenantId: string, sessionId: string): Promise<SessionRecord | null> {
    const [row] = await this.db.select().from(agentSessions)
      .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.tenantId, tenantId))).limit(1);
    return row ? toSession(row) : null;
  }

  async listSessions(tenantId: string, limit = 50): Promise<SessionRecord[]> {
    const rows = await this.db.select().from(agentSessions)
      .where(eq(agentSessions.tenantId, tenantId))
      .orderBy(desc(agentSessions.createdAt))
      .limit(limit);
    return rows.map(toSession);
  }

  async setStatus(tenantId: string, sessionId: string, status: SessionStatus): Promise<void> {
    await this.db.update(agentSessions).set({ status })
      .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.tenantId, tenantId)));
  }

  async nextStepIndex(tenantId: string, sessionId: string): Promise<number> {
    const [row] = await this.db
      .select({ max: sql<number>`coalesce(max(${executionSpans.stepIndex}), -1)` })
      .from(executionSpans)
      .innerJoin(agentSessions, eq(agentSessions.id, executionSpans.sessionId))
      .where(and(eq(executionSpans.sessionId, sessionId), eq(agentSessions.tenantId, tenantId)));
    return Number(row?.max ?? -1) + 1;
  }

  async recordSpan(tenantId: string, span: SpanInput): Promise<void> {
    await this.db.transaction(async (tx) => {
      const updated = await tx.update(agentSessions).set({
        totalCostUsd: sql`${agentSessions.totalCostUsd} + ${span.costUsd.toFixed(6)}::numeric`,
        totalTokens: sql`${agentSessions.totalTokens} + ${span.inputTokens + span.outputTokens}`,
      }).where(and(eq(agentSessions.id, span.sessionId), eq(agentSessions.tenantId, tenantId)))
        .returning({ id: agentSessions.id });
      if (updated.length === 0) throw new Error('Session does not belong to tenant');
      await tx.insert(executionSpans).values({
        sessionId: span.sessionId, stepIndex: span.stepIndex, spanType: span.spanType,
        provider: span.provider, model: span.model, stopReason: span.stopReason,
        inputTokens: span.inputTokens, outputTokens: span.outputTokens,
        costUsd: span.costUsd.toFixed(6), latencyMs: span.latencyMs, sanitizedPayload: span.sanitizedPayload,
      });
    });
  }

  async listSpans(tenantId: string, sessionId: string): Promise<SpanRecord[]> {
    const rows = await this.db.select().from(executionSpans)
      .innerJoin(agentSessions, eq(agentSessions.id, executionSpans.sessionId))
      .where(and(eq(executionSpans.sessionId, sessionId), eq(agentSessions.tenantId, tenantId)))
      .orderBy(executionSpans.stepIndex);
    return rows.map((r) => toSpan(r.execution_spans));
  }
}

export class DrizzleToolExecutionRepository implements ToolExecutionRepository {
  constructor(private readonly db: Database) {}

  async begin(input: { tenantId: string; sessionId: string; toolName: string; idempotencyKey: string; argsHash: string }) {
    const [inserted] = await this.db.insert(toolExecutions).values({ ...input, status: 'pending' })
      .onConflictDoNothing().returning();
    if (inserted) return { record: toTool(inserted), created: true };
    const [existing] = await this.db.select().from(toolExecutions)
      .where(and(eq(toolExecutions.idempotencyKey, input.idempotencyKey), eq(toolExecutions.tenantId, input.tenantId))).limit(1);
    if (!existing) throw new Error('Idempotency key conflict with a record outside this tenant');
    return { record: toTool(existing), created: false };
  }

  async finish(tenantId: string, id: string, status: FinishedToolStatus, resultPayload: unknown): Promise<void> {
    await this.db.update(toolExecutions).set({ status, resultPayload })
      .where(and(eq(toolExecutions.id, id), eq(toolExecutions.tenantId, tenantId)));
  }

  async findToolExecution(tenantId: string, id: string): Promise<ToolExecutionRecord | null> {
    const [row] = await this.db.select().from(toolExecutions)
      .where(and(eq(toolExecutions.id, id), eq(toolExecutions.tenantId, tenantId))).limit(1);
    return row ? toTool(row) : null;
  }

  async listBySession(tenantId: string, sessionId: string): Promise<ToolExecutionRecord[]> {
    const rows = await this.db.select().from(toolExecutions)
      .where(and(eq(toolExecutions.sessionId, sessionId), eq(toolExecutions.tenantId, tenantId)))
      .orderBy(toolExecutions.createdAt);
    return rows.map(toTool);
  }
}

export class DrizzleApprovalRepository implements ApprovalRepository {
  constructor(private readonly db: Database) {}

  async createApproval(input: { tenantId: string; sessionId: string; toolExecutionId: string; reason: string }): Promise<ApprovalRequestRecord> {
    const [row] = await this.db.insert(approvalRequests).values({
      tenantId: input.tenantId,
      sessionId: input.sessionId,
      toolExecutionId: input.toolExecutionId,
      reason: input.reason,
      status: 'pending',
    }).returning();
    if (!row) throw new Error('Failed to create approval request');
    return toApproval(row);
  }

  async findApproval(tenantId: string, approvalId: string): Promise<ApprovalRequestRecord | null> {
    const [row] = await this.db.select().from(approvalRequests)
      .where(and(eq(approvalRequests.id, approvalId), eq(approvalRequests.tenantId, tenantId))).limit(1);
    return row ? toApproval(row) : null;
  }

  async listApprovals(tenantId: string, status?: ApprovalStatus): Promise<ApprovalRequestRecord[]> {
    const conds = [eq(approvalRequests.tenantId, tenantId)];
    if (status) conds.push(eq(approvalRequests.status, status));
    const rows = await this.db.select().from(approvalRequests)
      .where(and(...conds))
      .orderBy(desc(approvalRequests.status), desc(approvalRequests.resolvedAt));
    return rows.map(toApproval);
  }

  async resolveApproval(input: { tenantId: string; approvalId: string; status: 'approved' | 'rejected'; resolvedBy: string }): Promise<ApprovalRequestRecord> {
    const [row] = await this.db.update(approvalRequests).set({
      status: input.status,
      resolvedBy: input.resolvedBy,
      resolvedAt: new Date(),
    }).where(and(eq(approvalRequests.id, input.approvalId), eq(approvalRequests.tenantId, input.tenantId)))
      .returning();
    if (!row) throw new Error('Approval request not found for tenant');
    return toApproval(row);
  }
}
