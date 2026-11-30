import { ApprovalStatus, SessionStatus, SpanType, ToolExecutionStatus } from '@coreai/shared';

export const SESSION_REPOSITORY = Symbol('SESSION_REPOSITORY');
export const TOOL_EXECUTION_REPOSITORY = Symbol('TOOL_EXECUTION_REPOSITORY');
export const APPROVAL_REPOSITORY = Symbol('APPROVAL_REPOSITORY');

export interface SessionRecord {
  id: string;
  tenantId: string;
  status: SessionStatus;
  totalCostUsd: number;
  totalTokens: number;
  createdAt: Date;
}

export interface SpanRecord {
  id: string;
  sessionId: string;
  stepIndex: number;
  spanType: SpanType;
  provider: string | null;
  model: string | null;
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  sanitizedPayload: unknown;
  createdAt: Date;
}

export interface SpanInput {
  sessionId: string;
  stepIndex: number;
  spanType: SpanType;
  provider: string | null;
  model: string | null;
  stopReason: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  /** Must already be PII-redacted. */
  sanitizedPayload: unknown;
}

export interface SessionRepository {
  createSession(tenantId: string): Promise<SessionRecord>;
  findSession(tenantId: string, sessionId: string): Promise<SessionRecord | null>;
  listSessions(tenantId: string, limit?: number): Promise<SessionRecord[]>;
  setStatus(tenantId: string, sessionId: string, status: SessionStatus): Promise<void>;
  nextStepIndex(tenantId: string, sessionId: string): Promise<number>;
  recordSpan(tenantId: string, span: SpanInput): Promise<void>;
  listSpans(tenantId: string, sessionId: string): Promise<SpanRecord[]>;
}

export type FinishedToolStatus = Extract<ToolExecutionStatus, 'completed' | 'failed' | 'blocked' | 'rejected' | 'pending_approval'>;

export interface ToolExecutionRecord {
  id: string;
  sessionId: string;
  tenantId: string;
  toolName: string;
  idempotencyKey: string;
  argsHash: string;
  status: ToolExecutionStatus;
  resultPayload: unknown;
  createdAt: Date;
}

export interface ToolExecutionRepository {
  begin(input: {
    tenantId: string; sessionId: string; toolName: string; idempotencyKey: string; argsHash: string;
  }): Promise<{ record: ToolExecutionRecord; created: boolean }>;
  finish(tenantId: string, id: string, status: FinishedToolStatus, resultPayload: unknown): Promise<void>;
  findToolExecution(tenantId: string, id: string): Promise<ToolExecutionRecord | null>;
  listBySession(tenantId: string, sessionId: string): Promise<ToolExecutionRecord[]>;
}

export interface ApprovalRequestRecord {
  id: string;
  sessionId: string;
  tenantId: string;
  toolExecutionId: string;
  reason: string;
  status: ApprovalStatus;
  resolvedBy: string | null;
  resolvedAt: Date | null;
}

export interface ApprovalRepository {
  createApproval(input: {
    tenantId: string; sessionId: string; toolExecutionId: string; reason: string;
  }): Promise<ApprovalRequestRecord>;
  findApproval(tenantId: string, approvalId: string): Promise<ApprovalRequestRecord | null>;
  listApprovals(tenantId: string, status?: ApprovalStatus): Promise<ApprovalRequestRecord[]>;
  resolveApproval(input: {
    tenantId: string; approvalId: string; status: 'approved' | 'rejected'; resolvedBy: string;
  }): Promise<ApprovalRequestRecord>;
}
