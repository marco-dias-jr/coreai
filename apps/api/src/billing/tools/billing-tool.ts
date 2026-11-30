import { z } from 'zod';

export interface ToolContext {
  tenantId: string;
  sessionId: string;
  /** sha256(tenantId:sessionId:tool:canonicalJson(args)); tools use it to deduplicate their side effects. */
  idempotencyKey: string;
}

export type ToolKind = 'read' | 'write';

export interface BillingTool<I = unknown, O = unknown> {
  readonly name: string;
  readonly description: string;
  /** Human/LLM readable argument contract shown in the system prompt. */
  readonly argsHint: string;
  readonly kind: ToolKind;
  readonly inputSchema: z.ZodType<I, z.ZodTypeDef, unknown>;
  readonly outputSchema: z.ZodType<O, z.ZodTypeDef, unknown>;
  /** Receives arguments with PII tokens already restored; must scope every query by ctx.tenantId. */
  execute(ctx: ToolContext, input: I): Promise<O>;
}

export type AnyBillingTool = BillingTool<unknown, unknown>;

/** The executor validates input with inputSchema before calling execute, which makes the widening safe. */
export function defineTool<I, O>(tool: BillingTool<I, O>): AnyBillingTool {
  return tool as unknown as AnyBillingTool;
}

/** Expected business failure. `blocked` means a policy stopped it (e.g. needs human approval). */
export class ToolError extends Error {
  constructor(readonly code: string, message: string, readonly kind: 'failed' | 'blocked' = 'failed') {
    super(message);
    this.name = 'ToolError';
  }
}

/** Masks a CPF/CNPJ so tool results never carry the full document back to the model or the logs. */
export function maskTaxId(taxId: string): string {
  const d = taxId.replace(/\D/g, '');
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
  if (d.length === 14) return `**.***.${d.slice(5, 8)}/${d.slice(8, 12)}-**`;
  return '***';
}
