import { Inject, Injectable } from '@nestjs/common';
import { BILLING_REPOSITORY, BillingRepository } from '../billing/billing.repository';
import { PolicyRouterService, RoutingDecision } from '../llm/policy-router.service';
import { PiiRedactorService } from '../pii/pii-redactor.service';
import {
  APPROVAL_REPOSITORY,
  ApprovalRepository,
  ApprovalRequestRecord,
  SESSION_REPOSITORY,
  SessionRecord,
  SessionRepository,
  SpanRecord,
  TOOL_EXECUTION_REPOSITORY,
  ToolExecutionRecord,
  ToolExecutionRepository,
} from './orchestrator.repositories';

export type ReplayMode = 'audit' | 'dry_run';

export interface AuditTimelineEvent {
  stepIndex: number;
  type: string;
  timestamp: string;
  costUsd: number;
  tokens: { input: number; output: number };
  details: unknown;
  integrityVerified: boolean;
}

export interface DryRunStep {
  stepIndex: number;
  originalInput: string;
  simulatedRedaction: string;
  simulatedRouting: RoutingDecision;
  policyApproved: boolean;
  notes: string[];
}

export interface ReplayResult {
  sessionId: string;
  tenantId: string;
  mode: ReplayMode;
  session: SessionRecord;
  timeline?: AuditTimelineEvent[];
  dryRunSteps?: DryRunStep[];
  auditSummary?: {
    totalSpans: number;
    totalToolExecutions: number;
    totalApprovals: number;
    totalCostUsd: number;
    totalTokens: number;
    integrityValid: boolean;
  };
}

export class ReplayError extends Error {
  constructor(message: string, readonly code: 'NOT_FOUND' | 'INVALID_REQUEST' = 'NOT_FOUND') {
    super(message);
    this.name = 'ReplayError';
  }
}

@Injectable()
export class SessionReplayService {
  constructor(
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(TOOL_EXECUTION_REPOSITORY) private readonly toolExecutions: ToolExecutionRepository,
    @Inject(APPROVAL_REPOSITORY) private readonly approvals: ApprovalRepository,
    @Inject(BILLING_REPOSITORY) private readonly billing: BillingRepository,
    private readonly router: PolicyRouterService,
    private readonly redactor: PiiRedactorService,
  ) {}

  async replaySession(params: { tenantId: string; sessionId: string; mode?: ReplayMode }): Promise<ReplayResult> {
    const { tenantId, sessionId } = params;
    const mode = params.mode ?? 'audit';

    const session = await this.sessions.findSession(tenantId, sessionId);
    if (!session) {
      throw new ReplayError(`Sessão "${sessionId}" não encontrada para o tenant.`, 'NOT_FOUND');
    }

    const spans = await this.sessions.listSpans(tenantId, sessionId);
    const tools = await this.toolExecutions.listBySession(tenantId, sessionId);
    const tenantApprovals = await this.approvals.listApprovals(tenantId);
    const sessionApprovals = tenantApprovals.filter((a) => a.sessionId === sessionId);

    if (mode === 'audit') {
      return this.executeAuditReplay(session, spans, tools, sessionApprovals);
    } else {
      return this.executeDryRunReplay(session, spans, tools, sessionApprovals);
    }
  }

  private executeAuditReplay(
    session: SessionRecord,
    spans: SpanRecord[],
    tools: ToolExecutionRecord[],
    approvals: ApprovalRequestRecord[],
  ): ReplayResult {
    let integrityValid = true;
    const timeline: AuditTimelineEvent[] = [];

    const toolById = new Map(tools.map((t) => [t.id, t]));
    const approvalByToolId = new Map(approvals.map((a) => [a.toolExecutionId, a]));

    for (const span of spans) {
      let integrityVerified = true;
      const payload = span.sanitizedPayload as Record<string, unknown> | null;

      if (span.spanType === 'tool_call' && payload) {
        const toolExecId = payload.toolExecutionId as string | undefined;
        if (toolExecId) {
          const toolRecord = toolById.get(toolExecId);
          if (!toolRecord) {
            integrityVerified = false;
            integrityValid = false;
          }
        }
      }

      timeline.push({
        stepIndex: span.stepIndex,
        type: span.spanType,
        timestamp: span.createdAt.toISOString(),
        costUsd: span.costUsd,
        tokens: { input: span.inputTokens, output: span.outputTokens },
        details: span.sanitizedPayload,
        integrityVerified,
      });
    }

    return {
      sessionId: session.id,
      tenantId: session.tenantId,
      mode: 'audit',
      session,
      timeline,
      auditSummary: {
        totalSpans: spans.length,
        totalToolExecutions: tools.length,
        totalApprovals: approvals.length,
        totalCostUsd: session.totalCostUsd,
        totalTokens: session.totalTokens,
        integrityValid,
      },
    };
  }

  private async executeDryRunReplay(
    session: SessionRecord,
    spans: SpanRecord[],
    _tools: ToolExecutionRecord[],
    _approvals: ApprovalRequestRecord[],
  ): Promise<ReplayResult> {
    const policy = await this.billing.getTenantPolicy(session.tenantId);
    const allowedTools = policy?.allowedTools ?? [];

    const dryRunSteps: DryRunStep[] = [];

    for (const span of spans) {
      const payload = span.sanitizedPayload as Record<string, unknown> | null;
      if (span.spanType === 'llm_call' && payload?.input) {
        const rawInput = String(payload.input);
        const redacting = this.redactor.redact(rawInput);
        const routing = this.router.route(redacting.text);

        const notes: string[] = [];
        if (payload.tier && payload.tier !== routing.tier) {
          notes.push(`Nova regra alteraria o tier de ${payload.tier} para ${routing.tier}`);
        }

        dryRunSteps.push({
          stepIndex: span.stepIndex,
          originalInput: rawInput,
          simulatedRedaction: redacting.text,
          simulatedRouting: routing,
          policyApproved: true,
          notes,
        });
      } else if (span.spanType === 'tool_call' && payload?.tool) {
        const toolName = String(payload.tool);
        const isAllowed = allowedTools.includes(toolName);
        const notes: string[] = [];
        if (!isAllowed) {
          notes.push(`A ferramenta "${toolName}" agora seria BLOQUEADA pela política atual do tenant.`);
        }

        dryRunSteps.push({
          stepIndex: span.stepIndex,
          originalInput: `Tool Call: ${toolName}`,
          simulatedRedaction: JSON.stringify(payload.args ?? {}),
          simulatedRouting: {
            complexity: 'STANDARD_OPERATION',
            tier: 'SMART',
            routingReason: 'Tool execution span replay',
            matchedRules: [],
            source: 'keyword_rules',
          },
          policyApproved: isAllowed,
          notes,
        });
      }
    }

    return {
      sessionId: session.id,
      tenantId: session.tenantId,
      mode: 'dry_run',
      session,
      dryRunSteps,
    };
  }
}
