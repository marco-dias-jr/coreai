import { and, eq } from 'drizzle-orm';
import { Database } from '../db/client';
import { agentSessions, tenants } from '../db/schema';
import { SessionBudgetRepository, SessionBudgetSnapshot } from './task-budget-guard.service';

export class DrizzleSessionBudgetRepository implements SessionBudgetRepository {
  constructor(private readonly db: Database) {}

  async getSnapshot(tenantId: string, sessionId: string): Promise<SessionBudgetSnapshot | null> {
    const [row] = await this.db
      .select({ total: agentSessions.totalCostUsd, max: tenants.maxTaskBudgetUsd })
      .from(agentSessions)
      .innerJoin(tenants, eq(tenants.id, agentSessions.tenantId))
      .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.tenantId, tenantId)))
      .limit(1);
    return row ? { totalCostUsd: Number(row.total), maxTaskBudgetUsd: Number(row.max) } : null;
  }

  async markBudgetExceeded(tenantId: string, sessionId: string): Promise<void> {
    await this.db.update(agentSessions).set({ status: 'budget_exceeded' })
      .where(and(eq(agentSessions.id, sessionId), eq(agentSessions.tenantId, tenantId)));
  }
}
