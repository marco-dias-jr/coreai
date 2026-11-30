import { Module } from '@nestjs/common';
import { DrizzleSessionBudgetRepository } from '../budget/drizzle-session-budget.repository';
import { SESSION_BUDGET_REPOSITORY, TaskBudgetGuardService } from '../budget/task-budget-guard.service';
import { Database } from '../db/client';
import { DATABASE } from '../db/database.module';
import { LlmProviderRegistry, loadLlmConfig } from './llm-provider.registry';
import { PolicyRouterService } from './policy-router.service';

@Module({
  providers: [
    { provide: LlmProviderRegistry, useFactory: () => new LlmProviderRegistry(loadLlmConfig(process.env)) },
    { provide: PolicyRouterService, useFactory: () => new PolicyRouterService() },
    { provide: SESSION_BUDGET_REPOSITORY, inject: [DATABASE], useFactory: (db: Database) => new DrizzleSessionBudgetRepository(db) },
    TaskBudgetGuardService,
  ],
  exports: [LlmProviderRegistry, PolicyRouterService, TaskBudgetGuardService],
})
export class LlmModule {}
