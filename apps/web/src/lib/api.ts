import type {
  SessionStatus,
  SpanType,
  ToolExecutionStatus,
  ApprovalStatus,
} from '@coreai/shared';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

export type SpanStatus = 'success' | 'failed' | 'blocked' | 'pending';
export type LlmTier = 'FAST' | 'SMART' | 'FALLBACK';

export interface Tenant {
  id: string;
  name: string;
  monthlyBudgetUsd: number;
  perTaskBudgetUsd: number;
  autoApproveLimitBrl: number;
  allowedTools: string[];
}

export interface Invoice {
  id: string;
  tenantId: string;
  customerName: string;
  customerTaxId: string;
  amountCents: number;
  status: 'open' | 'overdue' | 'paid' | 'refunded';
  dueDate: string;
}

export interface AgentSession {
  id: string;
  tenantId: string;
  status: SessionStatus;
  totalCostUsd: number;
  totalTokens: number;
  createdAt: string;
}

export interface ExecutionSpan {
  id: string;
  sessionId: string;
  tenantId: string;
  stepIndex: number;
  spanType: SpanType;
  provider: string;
  model: string;
  tier?: LlmTier | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  status: SpanStatus;
  rawInput?: string | null;
  rawOutput?: string | null;
  metadata?: Record<string, unknown> | null;
  startedAt: string;
  completedAt?: string | null;
}

export interface ApprovalRequest {
  id: string;
  tenantId: string;
  sessionId: string;
  toolExecutionId: string;
  actionType: string;
  payload: Record<string, unknown>;
  amountBrl: number;
  status: ApprovalStatus;
  requestedAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  decisionReason?: string | null;
}

export interface TurnResponse {
  sessionId: string;
  response: string;
  sessionStatus: SessionStatus;
  approvalId?: string;
  metrics: {
    latencyMs: number;
    tokensUsed: number;
    costUsd: number;
    turnsCount: number;
    activeTier: string;
  };
}

export interface SessionDetail extends AgentSession {
  spans: ExecutionSpan[];
}

export interface ReplayAuditResult {
  mode: 'audit';
  sessionId: string;
  valid: boolean;
  totalTurns: number;
  totalSpans: number;
  totalCostUsd: number;
  totalTokens: number;
  timeline: Array<{
    turnIndex: number;
    userPrompt: string;
    modelResponse: string;
    toolCalls: Array<{
      toolName: string;
      status: string;
      costUsd: number;
    }>;
  }>;
}

export interface ReplayDryRunResult {
  mode: 'dry_run';
  sessionId: string;
  evaluatedTurns: number;
  comparisons: Array<{
    turnIndex: number;
    promptPreview: string;
    historical: {
      provider: string;
      model: string;
      tier: string;
      costUsd: number;
    };
    dryRun: {
      suggestedTier: string;
      confidence: number;
      reasons: string[];
    };
    match: boolean;
  }>;
}

export async function fetchApi<T>(
  endpoint: string,
  options: RequestInit = {},
  tenantId?: string
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('Content-Type', 'application/json');
  if (tenantId) {
    headers.set('x-tenant-id', tenantId);
  }

  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const errorBody = await res.text();
    let parsedMessage = errorBody;
    try {
      const json = JSON.parse(errorBody);
      parsedMessage = json.message || errorBody;
    } catch {
      // ignore
    }
    throw new Error(parsedMessage || `API Error: ${res.status}`);
  }

  return res.json();
}
