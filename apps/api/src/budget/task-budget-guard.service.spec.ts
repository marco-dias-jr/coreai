import { describe, expect, it, vi } from 'vitest';
import { SessionBudgetRepository, SessionBudgetSnapshot, TaskBudgetGuardService } from './task-budget-guard.service';

function makeGuard(snap: SessionBudgetSnapshot | null) {
  const repo: SessionBudgetRepository = {
    getSnapshot: vi.fn(async () => snap),
    markBudgetExceeded: vi.fn(async () => undefined),
  };
  return { repo, guard: new TaskBudgetGuardService(repo) };
}

// gemini-2.5-flash: 4000 chars => 1000 input tokens (0.0003) + 1000 output tokens (0.0025) = 0.0028 USD
const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(4000) }], maxOutputTokens: 1000 };
const base = { tenantId: 't1', sessionId: 's1', model: 'gemini-2.5-flash', request };

describe('TaskBudgetGuardService', () => {
  it('allows and reports accumulated + estimated cost under the cap', async () => {
    const { guard, repo } = makeGuard({ totalCostUsd: 0.49, maxTaskBudgetUsd: 0.5 });
    const d = await guard.check(base);
    expect(d).toMatchObject({ allowed: true, accumulatedCostUsd: 0.49, estimatedCostUsd: 0.0028, projectedCostUsd: 0.4928 });
    expect(repo.markBudgetExceeded).not.toHaveBeenCalled();
  });

  it('allows when projected cost is exactly the cap', async () => {
    const { guard } = makeGuard({ totalCostUsd: 0.4972, maxTaskBudgetUsd: 0.5 });
    expect((await guard.check(base)).allowed).toBe(true);
  });

  it('blocks gracefully, ends the session and requests human escalation when the cap is exceeded', async () => {
    const { guard, repo } = makeGuard({ totalCostUsd: 0.4975, maxTaskBudgetUsd: 0.5 });
    const d = await guard.check(base);
    expect(d).toMatchObject({
      allowed: false, code: 'BUDGET_EXCEEDED', sessionStatus: 'budget_exceeded', humanEscalation: true, projectedCostUsd: 0.5003,
    });
    expect('message' in d && d.message).toMatch(/humano/);
    expect(repo.markBudgetExceeded).toHaveBeenCalledWith('t1', 's1');
  });

  it('prices unknown models conservatively', async () => {
    const { guard } = makeGuard({ totalCostUsd: 0, maxTaskBudgetUsd: 10 });
    const d = await guard.check({ ...base, model: 'some-new-model' });
    expect(d).toMatchObject({ allowed: true, estimatedCostUsd: 0.00309 });
  });

  it('returns SESSION_NOT_FOUND instead of throwing for foreign/missing sessions', async () => {
    const { guard } = makeGuard(null);
    expect(await guard.check(base)).toMatchObject({ allowed: false, code: 'SESSION_NOT_FOUND', humanEscalation: true });
  });
});

