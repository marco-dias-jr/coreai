import { Inject, Injectable } from '@nestjs/common';
import { calculateCostUsd } from '@coreai/shared';
import { DEFAULT_MAX_OUTPUT_TOKENS, LlmRequest } from '../llm/llm.types';

export const SESSION_BUDGET_REPOSITORY = Symbol('SESSION_BUDGET_REPOSITORY');

export interface SessionBudgetSnapshot { totalCostUsd: number; maxTaskBudgetUsd: number }

export interface SessionBudgetRepository {
  /** Must be scoped by tenant: returns null when the session does not belong to the tenant. */
  getSnapshot(tenantId: string, sessionId: string): Promise<SessionBudgetSnapshot | null>;
  markBudgetExceeded(tenantId: string, sessionId: string): Promise<void>;
}

interface Amounts { accumulatedCostUsd: number; estimatedCostUsd: number; projectedCostUsd: number; maxBudgetUsd: number }

export type BudgetDecision =
  | ({ allowed: true } & Amounts)
  | ({ allowed: false; code: 'BUDGET_EXCEEDED'; sessionStatus: 'budget_exceeded'; humanEscalation: true; message: string } & Amounts)
  | { allowed: false; code: 'SESSION_NOT_FOUND'; humanEscalation: true; message: string };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** ~4 characters per token: a cheap, slightly pessimistic estimate for mixed pt-BR text and JSON. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

@Injectable()
export class TaskBudgetGuardService {
  constructor(@Inject(SESSION_BUDGET_REPOSITORY) private readonly repo: SessionBudgetRepository) {}

  /** Never throws for budget reasons: returns a predictable decision the orchestrator can surface. */
  async check(params: { tenantId: string; sessionId: string; model: string; request: LlmRequest }): Promise<BudgetDecision> {
    const { tenantId, sessionId, model, request } = params;
    const snap = await this.repo.getSnapshot(tenantId, sessionId);
    if (!snap) {
      return { allowed: false, code: 'SESSION_NOT_FOUND', humanEscalation: true,
        message: 'Sessão não encontrada para este tenant. Encaminhando para atendimento humano.' };
    }

    const inputText = [request.system, ...request.messages.map((m) => m.content)].filter(Boolean).join('\n');
    const estimatedCostUsd = round6(
      calculateCostUsd(model, estimateTokens(inputText), request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS),
    );
    const accumulatedCostUsd = round6(snap.totalCostUsd);
    const projectedCostUsd = round6(accumulatedCostUsd + estimatedCostUsd);
    const amounts: Amounts = { accumulatedCostUsd, estimatedCostUsd, projectedCostUsd, maxBudgetUsd: snap.maxTaskBudgetUsd };

    if (projectedCostUsd <= snap.maxTaskBudgetUsd) return { allowed: true, ...amounts };

    await this.repo.markBudgetExceeded(tenantId, sessionId);
    return {
      allowed: false, code: 'BUDGET_EXCEEDED', sessionStatus: 'budget_exceeded', humanEscalation: true, ...amounts,
      message:
        `O limite de custo desta tarefa (US$ ${snap.maxTaskBudgetUsd.toFixed(4)}) seria excedido ` +
        `(acumulado US$ ${accumulatedCostUsd.toFixed(4)} + próxima chamada estimada US$ ${estimatedCostUsd.toFixed(4)}). ` +
        'A sessão foi encerrada com segurança e encaminhada para um atendente humano.',
    };
  }
}

