import { Inject, Injectable } from '@nestjs/common';
import { BILLING_REPOSITORY, BillingRepository } from '../billing/billing.repository';
import {
  APPROVAL_REPOSITORY,
  ApprovalRepository,
  ApprovalRequestRecord,
  SESSION_REPOSITORY,
  SessionRepository,
  TOOL_EXECUTION_REPOSITORY,
  ToolExecutionRepository,
} from '../orchestrator/orchestrator.repositories';

export interface ResolveApprovalInput {
  tenantId: string;
  approvalId: string;
  decision: 'approved' | 'rejected';
  resolvedBy: string;
  notes?: string;
}

export interface ResolveApprovalResult {
  approval: ApprovalRequestRecord;
  sessionStatus: string;
  message: string;
  ledgerEntryId?: string;
}

export class ApprovalError extends Error {
  constructor(message: string, readonly code: 'NOT_FOUND' | 'INVALID_STATE' | 'UNAUTHORIZED' = 'INVALID_STATE') {
    super(message);
    this.name = 'ApprovalError';
  }
}

@Injectable()
export class ApprovalService {
  constructor(
    @Inject(APPROVAL_REPOSITORY) private readonly approvals: ApprovalRepository,
    @Inject(TOOL_EXECUTION_REPOSITORY) private readonly toolExecutions: ToolExecutionRepository,
    @Inject(SESSION_REPOSITORY) private readonly sessions: SessionRepository,
    @Inject(BILLING_REPOSITORY) private readonly billing: BillingRepository,
  ) {}

  async listPending(tenantId: string): Promise<ApprovalRequestRecord[]> {
    return this.approvals.listApprovals(tenantId, 'pending');
  }

  async listAll(tenantId: string): Promise<ApprovalRequestRecord[]> {
    return this.approvals.listApprovals(tenantId);
  }

  async getApproval(tenantId: string, approvalId: string): Promise<ApprovalRequestRecord | null> {
    return this.approvals.findApproval(tenantId, approvalId);
  }

  async resolveApproval(input: ResolveApprovalInput): Promise<ResolveApprovalResult> {
    const { tenantId, approvalId, decision, resolvedBy, notes } = input;

    const approval = await this.approvals.findApproval(tenantId, approvalId);
    if (!approval) {
      throw new ApprovalError('Solicitação de aprovação não encontrada para este tenant.', 'NOT_FOUND');
    }
    if (approval.status !== 'pending') {
      throw new ApprovalError(`Esta solicitação já foi resolvida como "${approval.status}".`, 'INVALID_STATE');
    }

    const toolExec = await this.toolExecutions.findToolExecution(tenantId, approval.toolExecutionId);
    if (!toolExec) {
      throw new ApprovalError('Execução de ferramenta vinculada não encontrada.', 'NOT_FOUND');
    }

    const stepIndex = await this.sessions.nextStepIndex(tenantId, approval.sessionId);

    if (decision === 'rejected') {
      const resolved = await this.approvals.resolveApproval({
        tenantId,
        approvalId,
        status: 'rejected',
        resolvedBy,
      });

      await this.toolExecutions.finish(tenantId, toolExec.id, 'rejected', {
        rejected: true,
        resolvedBy,
        notes: notes ?? null,
        resolvedAt: new Date().toISOString(),
      });

      await this.sessions.recordSpan(tenantId, {
        sessionId: approval.sessionId,
        stepIndex,
        spanType: 'approval',
        provider: null,
        model: null,
        stopReason: null,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        latencyMs: 0,
        sanitizedPayload: {
          approvalId,
          decision: 'rejected',
          resolvedBy,
          notes: notes ?? null,
          reason: approval.reason,
        },
      });

      await this.sessions.setStatus(tenantId, approval.sessionId, 'completed');

      return {
        approval: resolved,
        sessionStatus: 'completed',
        message: `Solicitação rejeitada por ${resolvedBy}.${notes ? ` Motivo: ${notes}` : ''}`,
      };
    }

    // DECISION: APPROVED
    const payload = (toolExec.resultPayload ?? {}) as Record<string, unknown>;
    const rawArgs = (payload.args ?? {}) as Record<string, unknown>;

    let ledgerEntryId: string | undefined;

    if (toolExec.toolName === 'apply_promotional_credit') {
      const invoiceId = String(rawArgs.invoiceId);
      const amountBrl = Number(rawArgs.amountBrl);
      const { entry } = await this.billing.recordCredit({
        tenantId,
        invoiceId,
        amountBrl,
        idempotencyKey: toolExec.idempotencyKey,
      });
      ledgerEntryId = entry.id;
    } else if (toolExec.toolName === 'refund_invoice') {
      const invoiceId = String(rawArgs.invoiceId);
      const invoice = await this.billing.findInvoice(tenantId, invoiceId);
      const amountBrl = rawArgs.amountBrl ? Number(rawArgs.amountBrl) : (invoice ? invoice.amountBrl : 0);
      const { entry } = await this.billing.recordRefund({
        tenantId,
        invoiceId,
        amountBrl,
        idempotencyKey: toolExec.idempotencyKey,
      });
      ledgerEntryId = entry.id;
    }

    const resolved = await this.approvals.resolveApproval({
      tenantId,
      approvalId,
      status: 'approved',
      resolvedBy,
    });

    await this.toolExecutions.finish(tenantId, toolExec.id, 'completed', {
      approved: true,
      resolvedBy,
      notes: notes ?? null,
      ledgerEntryId,
      resolvedAt: new Date().toISOString(),
    });

    await this.sessions.recordSpan(tenantId, {
      sessionId: approval.sessionId,
      stepIndex,
      spanType: 'approval',
      provider: null,
      model: null,
      stopReason: null,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      sanitizedPayload: {
        approvalId,
        decision: 'approved',
        resolvedBy,
        ledgerEntryId,
        toolName: toolExec.toolName,
        args: rawArgs,
      },
    });

    await this.sessions.setStatus(tenantId, approval.sessionId, 'completed');

    return {
      approval: resolved,
      sessionStatus: 'completed',
      message: `Aprovação confirmada por ${resolvedBy}. Operação financeira efetivada no ledger com sucesso.`,
      ledgerEntryId,
    };
  }
}
