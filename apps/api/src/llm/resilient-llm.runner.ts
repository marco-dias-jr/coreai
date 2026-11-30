import { z } from 'zod';
import { BudgetDecision } from '../budget/task-budget-guard.service';
import {
  Clock, LlmProviderError, LlmProviderPort, LlmRequest, LlmResponse, LlmUsage, ProviderName, StopReason, Tier,
} from './llm.types';
import { RoutingDecision } from './policy-router.service';

export type FallbackReason = 'providerError' | 'rateLimit' | 'schemaValidationError';

export interface ProviderLookup {
  has(tier: Tier): boolean;
  get(tier: Tier): LlmProviderPort;
}

export interface LlmAttempt {
  tier: Tier;
  provider: ProviderName;
  model: string;
  /** primary: routed tier; fallback: any later provider in the chain; schema_retry: corrective re-ask on the same provider. */
  kind: 'primary' | 'fallback' | 'schema_retry';
  outcome: 'success' | 'failed';
  failureReason?: FallbackReason;
  errorMessage?: string;
  httpStatus?: number;
  usage: LlmUsage;
  stopReason?: StopReason;
  latencyMs: number;
  /** Model output (success or invalid); callers must sanitize before persisting. */
  content?: string;
}

export type RunResult<T> =
  | { ok: true; output: T; response: LlmResponse; attempts: LlmAttempt[] }
  | { ok: false; code: 'BUDGET_BLOCKED'; budget: Extract<BudgetDecision, { allowed: false }>; attempts: LlmAttempt[] }
  | { ok: false; code: 'ALL_PROVIDERS_FAILED'; attempts: LlmAttempt[]; lastFailureReason?: FallbackReason };

export interface ResilientRunnerOptions {
  timeoutMs: number;
  /** Corrective re-asks on the same provider after a schema failure, before falling back. */
  maxSchemaRetries: number;
  clock: Clock;
}

const DEFAULTS: ResilientRunnerOptions = { timeoutMs: 30_000, maxSchemaRetries: 1, clock: () => performance.now() };

type CallResult =
  | { ok: true; response: LlmResponse }
  | { ok: false; reason: FallbackReason; message: string; status?: number; latencyMs: number };

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

/** Extracts a JSON object from raw model text (tolerates ```json fences and surrounding prose) and validates it. */
export function parseStructured<T>(content: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Parsed<T> {
  const unfenced = content.replace(/```(?:json)?/gi, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, message: 'resposta sem objeto JSON' };
  let json: unknown;
  try {
    json = JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return { ok: false, message: 'JSON malformado' };
  }
  const r = schema.safeParse(json);
  if (r.success) return { ok: true, value: r.data };
  return {
    ok: false,
    message: r.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ').slice(0, 300),
  };
}

export class ResilientLlmRunner {
  private readonly opts: ResilientRunnerOptions;

  constructor(private readonly registry: ProviderLookup, options: Partial<ResilientRunnerOptions> = {}) {
    this.opts = { ...DEFAULTS, ...options };
  }

  /** Model the router picked: used by the budget guard to estimate the next call. */
  primaryModel(tier: Tier): string { return this.registry.get(tier).model; }

  /** Routed tier first, then FALLBACK, then the remaining main tier; duplicates (same provider+model) are skipped. */
  chain(primary: Tier): Tier[] {
    const other: Tier = primary === 'FAST' ? 'SMART' : 'FAST';
    const seen = new Set<string>();
    const out: Tier[] = [];
    for (const tier of [primary, 'FALLBACK' as Tier, other]) {
      if (!this.registry.has(tier)) continue;
      const p = this.registry.get(tier);
      const id = `${p.provider}:${p.model}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(tier);
    }
    return out;
  }

  async run<T>(params: {
    routing: RoutingDecision;
    budget: BudgetDecision;
    request: LlmRequest;
    outputSchema: z.ZodType<T, z.ZodTypeDef, unknown>;
  }): Promise<RunResult<T>> {
    const { routing, budget, request, outputSchema } = params;
    if (!budget.allowed) {
      if (budget.code === 'BUDGET_EXCEEDED') return { ok: false, code: 'BUDGET_BLOCKED', budget, attempts: [] };
      return { ok: false, code: 'ALL_PROVIDERS_FAILED', attempts: [] };
    }

    const attempts: LlmAttempt[] = [];
    let lastFailureReason: FallbackReason | undefined;

    for (const [position, tier] of this.chain(routing.tier).entries()) {
      const port = this.registry.get(tier);
      let current = request;

      for (let retry = 0; retry <= this.opts.maxSchemaRetries; retry++) {
        const kind: LlmAttempt['kind'] = retry > 0 ? 'schema_retry' : position === 0 ? 'primary' : 'fallback';
        const base = { tier, provider: port.provider, model: port.model, kind };
        const call = await this.call(port, current);

        if (!call.ok) {
          lastFailureReason = call.reason;
          attempts.push({
            ...base, outcome: 'failed', failureReason: call.reason, errorMessage: call.message,
            httpStatus: call.status, usage: { inputTokens: 0, outputTokens: 0 }, latencyMs: call.latencyMs,
          });
          break; // network / 429 / 5xx: no point re-asking the same provider
        }

        const { response } = call;
        const parsed = parseStructured(response.content, outputSchema);
        if (parsed.ok) {
          attempts.push({
            ...base, outcome: 'success', usage: response.usage, stopReason: response.stopReason,
            latencyMs: response.latencyMs, content: response.content,
          });
          return { ok: true, output: parsed.value, response, attempts };
        }

        lastFailureReason = 'schemaValidationError';
        attempts.push({
          ...base, outcome: 'failed', failureReason: 'schemaValidationError', errorMessage: parsed.message,
          usage: response.usage, stopReason: response.stopReason, latencyMs: response.latencyMs, content: response.content,
        });
        current = {
          ...request,
          messages: [
            ...request.messages,
            { role: 'assistant', content: response.content.slice(0, 2000) },
            {
              role: 'user',
              content: `Sua resposta anterior foi inválida (${parsed.message}). Responda SOMENTE com um único objeto JSON válido no formato especificado.`,
            },
          ],
        };
      }
    }
    return { ok: false, code: 'ALL_PROVIDERS_FAILED', attempts, lastFailureReason };
  }

  private async call(port: LlmProviderPort, request: LlmRequest): Promise<CallResult> {
    const controller = new AbortController();
    const start = this.opts.clock();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new LlmProviderError(port.provider, `timeout after ${this.opts.timeoutMs}ms`));
        }, this.opts.timeoutMs);
      });
      const response = await Promise.race([port.generate({ ...request, signal: controller.signal }), timeout]);
      return { ok: true, response };
    } catch (e) {
      const latencyMs = Math.max(0, Math.round(this.opts.clock() - start));
      if (e instanceof LlmProviderError) {
        return { ok: false, reason: e.status === 429 ? 'rateLimit' : 'providerError', message: e.message, status: e.status, latencyMs };
      }
      return { ok: false, reason: 'providerError', message: (e as Error).message ?? 'unknown error', latencyMs };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
