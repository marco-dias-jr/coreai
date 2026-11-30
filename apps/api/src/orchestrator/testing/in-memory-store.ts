import { ApprovalStatus, SessionStatus } from '@coreai/shared';
import { SessionBudgetRepository, SessionBudgetSnapshot } from '../../budget/task-budget-guard.service';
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
} from '../orchestrator.repositories';

/** One in-memory store implementing session, span, budget, tool-execution and approval ports for e2e tests. */
export class InMemoryStore implements SessionRepository, SessionBudgetRepository, ToolExecutionRepository, ApprovalRepository {
  readonly sessions = new Map<string, SessionRecord>();
  readonly spans: SpanRecord[] = [];
  readonly toolRows = new Map<string, ToolExecutionRecord>();
  readonly approvals = new Map<string, ApprovalRequestRecord>();
  private seq = 0;

  constructor(private readonly maxBudgetUsd = 0.5) {}

  seedSession(tenantId: string, patch: Partial<SessionRecord> = {}): SessionRecord {
    const s: SessionRecord = {
      id: `session-${++this.seq}`,
      tenantId,
      status: 'running',
      totalCostUsd: 0,
      totalTokens: 0,
      createdAt: new Date('2026-11-30T12:00:00Z'),
      ...patch,
    };
    this.sessions.set(s.id, s);
    return s;
  }

  async createSession(tenantId: string): Promise<SessionRecord> {
    return this.seedSession(tenantId);
  }

  async findSession(tenantId: string, sessionId: string): Promise<SessionRecord | null> {
    const s = this.sessions.get(sessionId);
    return s && s.tenantId === tenantId ? { ...s } : null;
  }

  async listSessions(tenantId: string, limit = 50): Promise<SessionRecord[]> {
    return [...this.sessions.values()]
      .filter((s) => s.tenantId === tenantId)
      .slice(0, limit);
  }

  async setStatus(tenantId: string, sessionId: string, status: SessionStatus): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s && s.tenantId === tenantId) s.status = status;
  }

  async nextStepIndex(_tenantId: string, sessionId: string): Promise<number> {
    return this.spans.filter((x) => x.sessionId === sessionId).length;
  }

  async recordSpan(tenantId: string, span: SpanInput): Promise<void> {
    const s = this.sessions.get(span.sessionId);
    if (!s || s.tenantId !== tenantId) throw new Error('Session does not belong to tenant');
    s.totalCostUsd += span.costUsd;
    s.totalTokens += span.inputTokens + span.outputTokens;
    this.spans.push({
      id: `span-${++this.seq}`,
      ...span,
      createdAt: new Date(),
    });
  }

  async listSpans(tenantId: string, sessionId: string): Promise<SpanRecord[]> {
    const s = this.sessions.get(sessionId);
    if (!s || s.tenantId !== tenantId) return [];
    return this.spans.filter((x) => x.sessionId === sessionId).sort((a, b) => a.stepIndex - b.stepIndex);
  }

  // budget port
  async getSnapshot(tenantId: string, sessionId: string): Promise<SessionBudgetSnapshot | null> {
    const s = this.sessions.get(sessionId);
    return s && s.tenantId === tenantId ? { totalCostUsd: s.totalCostUsd, maxTaskBudgetUsd: this.maxBudgetUsd } : null;
  }

  async markBudgetExceeded(tenantId: string, sessionId: string): Promise<void> {
    await this.setStatus(tenantId, sessionId, 'budget_exceeded');
  }

  // tool execution port
  async begin(input: { tenantId: string; sessionId: string; toolName: string; idempotencyKey: string; argsHash: string }): Promise<{ record: ToolExecutionRecord; created: boolean }> {
    const existing = this.toolRows.get(input.idempotencyKey);
    if (existing) return { record: existing, created: false };
    const record: ToolExecutionRecord = {
      id: `tool-${++this.seq}`,
      ...input,
      status: 'pending',
      resultPayload: null,
      createdAt: new Date(),
    };
    this.toolRows.set(input.idempotencyKey, record);
    return { record, created: true };
  }

  async finish(_tenantId: string, id: string, status: FinishedToolStatus, resultPayload: unknown): Promise<void> {
    for (const r of this.toolRows.values()) if (r.id === id) { r.status = status; r.resultPayload = resultPayload; }
  }

  async findToolExecution(tenantId: string, id: string): Promise<ToolExecutionRecord | null> {
    for (const t of this.toolRows.values()) {
      if (t.id === id && t.tenantId === tenantId) return t;
    }
    return null;
  }

  async listBySession(tenantId: string, sessionId: string): Promise<ToolExecutionRecord[]> {
    return [...this.toolRows.values()].filter((t) => t.sessionId === sessionId && t.tenantId === tenantId);
  }

  // approval port
  async createApproval(input: { tenantId: string; sessionId: string; toolExecutionId: string; reason: string }): Promise<ApprovalRequestRecord> {
    const record: ApprovalRequestRecord = {
      id: `approval-${++this.seq}`,
      ...input,
      status: 'pending',
      resolvedBy: null,
      resolvedAt: null,
    };
    this.approvals.set(record.id, record);
    return record;
  }

  async findApproval(tenantId: string, approvalId: string): Promise<ApprovalRequestRecord | null> {
    const a = this.approvals.get(approvalId);
    return a && a.tenantId === tenantId ? { ...a } : null;
  }

  async listApprovals(tenantId: string, status?: ApprovalStatus): Promise<ApprovalRequestRecord[]> {
    return [...this.approvals.values()]
      .filter((a) => a.tenantId === tenantId && (!status || a.status === status));
  }

  async resolveApproval(input: { tenantId: string; approvalId: string; status: 'approved' | 'rejected'; resolvedBy: string }): Promise<ApprovalRequestRecord> {
    const a = this.approvals.get(input.approvalId);
    if (!a || a.tenantId !== input.tenantId) throw new Error('Approval request not found');
    a.status = input.status;
    a.resolvedBy = input.resolvedBy;
    a.resolvedAt = new Date();
    return { ...a };
  }
}
