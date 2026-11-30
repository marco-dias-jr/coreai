import { calculateCostUsd } from '@coreai/shared';
import { TaskBudgetGuardService } from '../budget/task-budget-guard.service';
import { ToolRegistry } from '../billing/tools/tool-registry';
import { LlmAttempt, ResilientLlmRunner } from '../llm/resilient-llm.runner';
import { LlmMessage } from '../llm/llm.types';
import { PolicyRouterService } from '../llm/policy-router.service';
import { PiiRedactorService, RestorationMap } from '../pii/pii-redactor.service';
import { agentOutputSchema, buildSystemPrompt } from './agent-output';
import { SessionRepository, SpanRecord } from './orchestrator.repositories';
import { ToolExecutorService } from './tool-executor.service';

export interface OrchestratorConfig {
  /** Hard cap on LLM steps per turn, to prevent runaway loops. */
  maxSteps: number;
  maxOutputTokens: number;
  /** Restore PII tokens in the final answer returned to the end user (never persisted or logged). */
  restoreFinalAnswer: boolean;
}

export type TurnStatus = 'completed' | 'awaiting_approval' | 'budget_exceeded' | 'max_steps_exceeded' | 'failed';

export interface TurnResult {
  sessionId: string;
  status: TurnStatus;
  code?: string;
  /** Sanitized text (PII tokens) unless restoreFinalAnswer is enabled. */
  answer: string;
  humanEscalation: boolean;
  approvalId?: string;
  steps: number;
  turnCostUsd: number;
}

export interface OrchestratorDeps {
  sessions: SessionRepository;
  router: PolicyRouterService;
  guard: TaskBudgetGuardService;
  runner: ResilientLlmRunner;
  executor: ToolExecutorService;
  tools: ToolRegistry;
  redactor: PiiRedactorService;
  allowedTools: (tenantId: string) => Promise<readonly string[]>;
}

const DEFAULTS: OrchestratorConfig = { maxSteps: 5, maxOutputTokens: 1024, restoreFinalAnswer: false };
const HANDOFF = 'Encaminhei sua solicitação para um atendente humano.';

export class AgentOrchestratorService {
  private readonly config: OrchestratorConfig;

  constructor(private readonly deps: OrchestratorDeps, config: Partial<OrchestratorConfig> = {}) {
    this.config = { ...DEFAULTS, ...config };
  }

  async handleTurn(input: { tenantId: string; sessionId?: string; userMessage: string }): Promise<TurnResult> {
    const { sessions, router, guard, runner, executor, tools, redactor } = this.deps;
    const { tenantId } = input;

    const session = input.sessionId ? await sessions.findSession(tenantId, input.sessionId) : await sessions.createSession(tenantId);
    if (!session) {
      return this.result('', 'failed', 'SESSION_NOT_FOUND', 'Sessão não encontrada. ' + HANDOFF, 0, 0);
    }
    const sessionId = session.id;
    if (session.status === 'budget_exceeded') {
      return this.result(sessionId, 'budget_exceeded', 'BUDGET_EXCEEDED',
        'O limite de custo desta tarefa já foi atingido. ' + HANDOFF, 0, 0);
    }

    // Reconstruct conversation history from existing execution spans (multi-turn memory)
    const priorSpans = input.sessionId ? await sessions.listSpans(tenantId, sessionId) : [];
    const priorMessages = this.reconstructHistory(priorSpans);

    if (session.status !== 'running') await sessions.setStatus(tenantId, sessionId, 'running');

    // PII never leaves this process: redact first, route/log/call on the sanitized text only.
    const redacted = redactor.redact(input.userMessage);
    let map: RestorationMap = redacted.map;
    const routing = router.route(redacted.text);
    const allowed = await this.deps.allowedTools(tenantId);
    const system = buildSystemPrompt(tools.describe(allowed));
    const messages: LlmMessage[] = [...priorMessages, { role: 'user', content: redacted.text }];

    let spanIndex = await sessions.nextStepIndex(tenantId, sessionId);
    let turnCostUsd = 0;
    const scrub = (v: unknown) => this.scrub(v);

    for (let step = 1; step <= this.config.maxSteps; step++) {
      const request = { system, messages: [...messages], maxOutputTokens: this.config.maxOutputTokens, temperature: 0 };

      const budget = await guard.check({ tenantId, sessionId, model: runner.primaryModel(routing.tier), request });
      if (!budget.allowed) {
        if (budget.code === 'BUDGET_EXCEEDED') {
          await sessions.recordSpan(tenantId, this.span(sessionId, spanIndex++, 'guardrail', {
            payload: scrub({ code: budget.code, accumulatedCostUsd: budget.accumulatedCostUsd, estimatedCostUsd: budget.estimatedCostUsd, maxBudgetUsd: budget.maxBudgetUsd, routing: routing.routingReason }),
          }));
          return this.result(sessionId, 'budget_exceeded', 'BUDGET_EXCEEDED', budget.message, step - 1, turnCostUsd);
        }
        return this.result(sessionId, 'failed', budget.code, budget.message, step - 1, turnCostUsd);
      }

      const run = await runner.run({ routing, budget, request, outputSchema: agentOutputSchema });
      for (const attempt of run.attempts) {
        const cost = calculateCostUsd(attempt.model, attempt.usage.inputTokens, attempt.usage.outputTokens);
        turnCostUsd += cost;
        await sessions.recordSpan(tenantId, this.attemptSpan(sessionId, spanIndex++, attempt, cost, messages, routing.routingReason));
      }

      if (!run.ok) {
        await sessions.setStatus(tenantId, sessionId, 'failed');
        return this.result(sessionId, 'failed', run.code,
          'Não foi possível obter uma resposta confiável dos provedores de IA. ' + HANDOFF, step, turnCostUsd);
      }

      const output = run.output;
      if (output.type === 'final_answer') {
        await sessions.setStatus(tenantId, sessionId, 'completed');
        const answer = this.config.restoreFinalAnswer ? redactor.restore(output.answer, map) : this.scrubText(output.answer);
        return this.result(sessionId, 'completed', undefined, answer, step, turnCostUsd);
      }

      const outcome = await executor.execute({ tenantId, sessionId, toolName: output.tool, rawArgs: output.args, map });
      map = outcome.map;

      await sessions.recordSpan(tenantId, this.span(sessionId, spanIndex++, 'tool_call', {
        payload: {
          tool: output.tool, status: outcome.status, cached: outcome.cached, args: outcome.sanitizedArgs,
          result: outcome.sanitizedResult, toolExecutionId: outcome.toolExecutionId, approvalId: outcome.approvalId,
        },
      }));

      // If tool outcome requires human approval, pause agent execution loop immediately
      if (outcome.status === 'pending_approval' && outcome.approvalId) {
        await sessions.setStatus(tenantId, sessionId, 'awaiting_approval');
        const answer = `A operação com a ferramenta "${output.tool}" excede a alçada permitida e foi encaminhada para aprovação humana (Protocolo: ${outcome.approvalId}).`;
        return {
          sessionId,
          status: 'awaiting_approval',
          code: 'AWAITING_APPROVAL',
          answer,
          humanEscalation: true,
          approvalId: outcome.approvalId,
          steps: step,
          turnCostUsd,
        };
      }

      messages.push(
        { role: 'assistant', content: JSON.stringify({ type: 'tool_call', tool: output.tool, args: outcome.sanitizedArgs }) },
        { role: 'user', content: `OBSERVATION ${JSON.stringify({ tool: output.tool, status: outcome.status, cached: outcome.cached, result: outcome.sanitizedResult })}` },
      );
    }

    await sessions.setStatus(tenantId, sessionId, 'failed');
    return this.result(sessionId, 'max_steps_exceeded', 'MAX_STEPS_EXCEEDED',
      `Limite de ${this.config.maxSteps} passos atingido sem resposta final. ${HANDOFF}`, this.config.maxSteps, turnCostUsd);
  }

  private reconstructHistory(spans: SpanRecord[]): LlmMessage[] {
    const messages: LlmMessage[] = [];
    for (const span of spans) {
      if (span.spanType === 'llm_call') {
        const payload = span.sanitizedPayload as Record<string, unknown> | null;
        if (payload?.outcome === 'success') {
          if (typeof payload.input === 'string') {
            // Push original user message if not already present as last user message
            const lastMsg = messages[messages.length - 1];
            if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== payload.input) {
              // Only push if it's a real user prompt, not an OBSERVATION
              if (!payload.input.startsWith('OBSERVATION ')) {
                messages.push({ role: 'user', content: payload.input });
              }
            }
          }
          if (typeof payload.output === 'string') {
            try {
              const parsed = JSON.parse(payload.output) as Record<string, unknown>;
              if (parsed.type === 'final_answer' && typeof parsed.answer === 'string') {
                messages.push({ role: 'assistant', content: parsed.answer });
              } else if (parsed.type === 'tool_call') {
                messages.push({ role: 'assistant', content: payload.output });
              }
            } catch {
              // ignore non-json
            }
          }
        }
      } else if (span.spanType === 'tool_call') {
        const p = span.sanitizedPayload as Record<string, unknown> | null;
        if (p) {
          messages.push({
            role: 'user',
            content: `OBSERVATION ${JSON.stringify({ tool: p.tool, status: p.status, cached: p.cached, result: p.result })}`,
          });
        }
      }
    }
    return messages;
  }

  private result(sessionId: string, status: TurnStatus, code: string | undefined, answer: string, steps: number, turnCostUsd: number): TurnResult {
    return { sessionId, status, code, answer, humanEscalation: status !== 'completed', steps, turnCostUsd };
  }

  private span(sessionId: string, stepIndex: number, spanType: 'guardrail' | 'tool_call' | 'approval', p: { payload: unknown }) {
    return {
      sessionId, stepIndex, spanType, provider: null, model: null, stopReason: null,
      inputTokens: 0, outputTokens: 0, costUsd: 0, latencyMs: 0, sanitizedPayload: p.payload,
    };
  }

  private attemptSpan(sessionId: string, stepIndex: number, a: LlmAttempt, costUsd: number, messages: LlmMessage[], routingReason: string) {
    const last = messages[messages.length - 1];
    return {
      sessionId, stepIndex, spanType: 'llm_call' as const, provider: a.provider, model: a.model,
      stopReason: a.stopReason ?? null, inputTokens: a.usage.inputTokens, outputTokens: a.usage.outputTokens,
      costUsd, latencyMs: a.latencyMs,
      sanitizedPayload: this.scrub({
        tier: a.tier, kind: a.kind, outcome: a.outcome, routingReason,
        failureReason: a.failureReason, errorMessage: a.errorMessage, httpStatus: a.httpStatus,
        input: last?.content, output: a.content,
      }),
    };
  }

  private scrubText(text: string): string {
    return this.deps.redactor.redact(text, { skip: ['PIX'] }).text;
  }

  private scrub(value: unknown): unknown {
    const text = this.scrubText(JSON.stringify(value ?? null));
    try { return JSON.parse(text) as unknown; } catch { return { redacted: text }; }
  }
}
