import { Module } from '@nestjs/common';
import { BILLING_REPOSITORY, BillingRepository } from '../billing/billing.repository';
import { BillingModule } from '../billing/billing.module';
import { ToolRegistry } from '../billing/tools/tool-registry';
import { TaskBudgetGuardService } from '../budget/task-budget-guard.service';
import { Database } from '../db/client';
import { DATABASE } from '../db/database.module';
import { LlmModule } from '../llm/llm.module';
import { LlmProviderRegistry } from '../llm/llm-provider.registry';
import { PolicyRouterService } from '../llm/policy-router.service';
import { ResilientLlmRunner } from '../llm/resilient-llm.runner';
import { PiiRedactorService } from '../pii/pii-redactor.service';
import { AgentOrchestratorService } from './agent-orchestrator.service';
import { ApprovalService } from './approval.service';
import {
  DrizzleApprovalRepository,
  DrizzleSessionRepository,
  DrizzleToolExecutionRepository,
} from './drizzle-orchestrator.repositories';
import {
  APPROVAL_REPOSITORY,
  ApprovalRepository,
  SESSION_REPOSITORY,
  SessionRepository,
  TOOL_EXECUTION_REPOSITORY,
  ToolExecutionRepository,
} from './orchestrator.repositories';
import { SessionReplayService } from './session-replay.service';
import { ToolExecutorService } from './tool-executor.service';

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

@Module({
  imports: [BillingModule, LlmModule],
  providers: [
    PiiRedactorService,
    { provide: SESSION_REPOSITORY, inject: [DATABASE], useFactory: (db: Database) => new DrizzleSessionRepository(db) },
    { provide: TOOL_EXECUTION_REPOSITORY, inject: [DATABASE], useFactory: (db: Database) => new DrizzleToolExecutionRepository(db) },
    { provide: APPROVAL_REPOSITORY, inject: [DATABASE], useFactory: (db: Database) => new DrizzleApprovalRepository(db) },
    {
      provide: ResilientLlmRunner,
      inject: [LlmProviderRegistry],
      useFactory: (registry: LlmProviderRegistry) => new ResilientLlmRunner(registry, { timeoutMs: num(process.env.LLM_TIMEOUT_MS, 30_000) }),
    },
    {
      provide: ToolExecutorService,
      inject: [ToolRegistry, TOOL_EXECUTION_REPOSITORY, APPROVAL_REPOSITORY, PiiRedactorService, BILLING_REPOSITORY],
      useFactory: (
        tools: ToolRegistry,
        repo: ToolExecutionRepository,
        approvals: ApprovalRepository,
        redactor: PiiRedactorService,
        billing: BillingRepository,
      ) =>
        new ToolExecutorService(
          tools,
          repo,
          approvals,
          redactor,
          async (t) => (await billing.getTenantPolicy(t))?.allowedTools ?? [],
          { pepper: process.env.IDEMPOTENCY_PEPPER },
        ),
    },
    {
      provide: AgentOrchestratorService,
      inject: [
        SESSION_REPOSITORY,
        PolicyRouterService,
        TaskBudgetGuardService,
        ResilientLlmRunner,
        ToolExecutorService,
        ToolRegistry,
        PiiRedactorService,
        BILLING_REPOSITORY,
      ],
      useFactory: (
        sessions: SessionRepository,
        router: PolicyRouterService,
        guard: TaskBudgetGuardService,
        runner: ResilientLlmRunner,
        executor: ToolExecutorService,
        tools: ToolRegistry,
        redactor: PiiRedactorService,
        billing: BillingRepository,
      ) =>
        new AgentOrchestratorService(
          {
            sessions,
            router,
            guard,
            runner,
            executor,
            tools,
            redactor,
            allowedTools: async (t) => (await billing.getTenantPolicy(t))?.allowedTools ?? [],
          },
          { maxSteps: num(process.env.AGENT_MAX_STEPS, 5) },
        ),
    },
    ApprovalService,
    SessionReplayService,
  ],
  exports: [
    AgentOrchestratorService,
    ApprovalService,
    SessionReplayService,
    SESSION_REPOSITORY,
    TOOL_EXECUTION_REPOSITORY,
    APPROVAL_REPOSITORY,
  ],
})
export class OrchestratorModule {}
