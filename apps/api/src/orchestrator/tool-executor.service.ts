import { PiiRedactorService, PiiType, RestorationMap } from '../pii/pii-redactor.service';
import { ToolError } from '../billing/tools/billing-tool';
import { ToolRegistry } from '../billing/tools/tool-registry';
import { computeIdempotencyKey, hashArgs } from './idempotency';
import { ApprovalRepository, ToolExecutionRepository } from './orchestrator.repositories';

export type ToolOutcomeStatus = 'completed' | 'failed' | 'blocked' | 'rejected' | 'pending_approval';

export interface ToolOutcome {
  status: ToolOutcomeStatus;
  /** True when a previously completed result was reused without re-running the mutation. */
  cached: boolean;
  toolExecutionId: string | null;
  idempotencyKey: string | null;
  approvalId?: string;
  sanitizedArgs: unknown;
  /** PII-free result (or error) safe for the model, spans and tool_executions. */
  sanitizedResult: unknown;
  /** Restoration map, possibly extended with tokens created for this result. */
  map: RestorationMap;
}

export interface ToolExecutorOptions { pepper?: string }

/** Tool results are internal system data (ids are UUIDs); only the user's own text may contain Pix keys. */
const SKIP_IN_TOOL_DATA: readonly PiiType[] = ['PIX'];

export class ToolExecutorService {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly repo: ToolExecutionRepository,
    private readonly approvals: ApprovalRepository,
    private readonly redactor: PiiRedactorService,
    private readonly allowedTools: (tenantId: string) => Promise<readonly string[]>,
    private readonly options: ToolExecutorOptions = {},
  ) {}

  async execute(p: {
    tenantId: string; sessionId: string; toolName: string; rawArgs: unknown; map: RestorationMap;
  }): Promise<ToolOutcome> {
    let map = p.map;
    const sanitize = (value: unknown): unknown => {
      const r = this.redactor.redact(JSON.stringify(value ?? null), { existing: map, skip: SKIP_IN_TOOL_DATA });
      map = r.map;
      try { return JSON.parse(r.text) as unknown; } catch { return { redacted: r.text }; }
    };
    const outcome = (o: Omit<ToolOutcome, 'map' | 'sanitizedArgs'> & { sanitizedArgs?: unknown }): ToolOutcome =>
      ({ ...o, sanitizedArgs, map });

    const sanitizedArgs = sanitize(p.rawArgs);
    const base = { cached: false, toolExecutionId: null, idempotencyKey: null };

    const tool = this.registry.get(p.toolName);
    if (!tool) {
      return outcome({
        ...base,
        status: 'rejected',
        sanitizedResult: { error: { code: 'UNKNOWN_TOOL', message: `Ferramenta desconhecida: ${p.toolName}` } },
      });
    }

    const allowed = await this.allowedTools(p.tenantId);
    if (!allowed.includes(tool.name)) {
      return outcome({
        ...base,
        status: 'blocked',
        sanitizedResult: { error: { code: 'POLICY_DENIED', message: `A ferramenta "${tool.name}" não é permitida para este tenant.` } },
      });
    }

    // PII tokens are restored here, and only here, right before the tool validates and runs.
    const parsed = tool.inputSchema.safeParse(this.restoreDeep(p.rawArgs, map));
    if (!parsed.success) {
      const message = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ');
      return outcome({ ...base, status: 'rejected', sanitizedResult: { error: { code: 'INVALID_ARGS', message } } });
    }

    const idempotencyKey = computeIdempotencyKey({
      tenantId: p.tenantId, sessionId: p.sessionId, toolName: tool.name, args: parsed.data, pepper: this.options.pepper,
    });
    const { record, created } = await this.repo.begin({
      tenantId: p.tenantId, sessionId: p.sessionId, toolName: tool.name, idempotencyKey,
      argsHash: hashArgs(parsed.data, this.options.pepper),
    });

    // Only mutations are replayed from cache; reads always see fresh data (e.g. after a credit was applied).
    if (tool.kind === 'write' && !created && record.status === 'completed') {
      return outcome({ status: 'completed', cached: true, toolExecutionId: record.id, idempotencyKey, sanitizedResult: record.resultPayload });
    }

    try {
      const result = tool.outputSchema.parse(await tool.execute(
        { tenantId: p.tenantId, sessionId: p.sessionId, idempotencyKey }, parsed.data,
      ));
      const sanitizedResult = sanitize(result);
      await this.repo.finish(p.tenantId, record.id, 'completed', sanitizedResult);
      return outcome({ status: 'completed', cached: false, toolExecutionId: record.id, idempotencyKey, sanitizedResult });
    } catch (e) {
      const known = e instanceof ToolError ? e : null;
      if (known?.code === 'REQUIRES_APPROVAL') {
        // Human-in-the-loop escalation!
        const approval = await this.approvals.createApproval({
          tenantId: p.tenantId,
          sessionId: p.sessionId,
          toolExecutionId: record.id,
          reason: known.message,
        });
        const sanitizedResult = sanitize({
          approvalRequired: true,
          approvalId: approval.id,
          reason: known.message,
          args: parsed.data,
        });
        await this.repo.finish(p.tenantId, record.id, 'pending_approval', sanitizedResult);
        return outcome({
          status: 'pending_approval',
          cached: false,
          toolExecutionId: record.id,
          idempotencyKey,
          approvalId: approval.id,
          sanitizedResult,
        });
      }

      const status = known?.kind === 'blocked' ? 'blocked' : 'failed';
      const sanitizedResult = sanitize({
        error: { code: known?.code ?? 'TOOL_FAILED', message: known?.message ?? 'Falha interna ao executar a ferramenta.' },
      });
      await this.repo.finish(p.tenantId, record.id, status, sanitizedResult);
      return outcome({ status, cached: false, toolExecutionId: record.id, idempotencyKey, sanitizedResult });
    }
  }

  private restoreDeep(value: unknown, map: RestorationMap): unknown {
    if (typeof value === 'string') return this.redactor.restore(value, map);
    if (Array.isArray(value)) return value.map((v) => this.restoreDeep(v, map));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.restoreDeep(v, map)]));
    }
    return value;
  }
}
