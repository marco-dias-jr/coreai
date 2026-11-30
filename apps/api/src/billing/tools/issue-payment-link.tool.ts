import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BillingRepository } from '../billing.repository';
import { AnyBillingTool, defineTool, ToolError } from './billing-tool';

const input = z.object({ invoiceId: z.string().uuid() });
const output = z.object({
  invoiceId: z.string(),
  url: z.string().url(),
  amountBrl: z.number(),
  expiresAt: z.string(),
});

export interface PaymentLinkOptions { baseUrl: string; ttlHours?: number; now?: () => Date }

/** Side-effecting action: the link is derived from the idempotency key, so retries yield the very same link. */
export function createIssuePaymentLinkTool(repo: BillingRepository, opts: PaymentLinkOptions): AnyBillingTool {
  const now = opts.now ?? (() => new Date());
  return defineTool({
    name: 'issue_payment_link',
    description: 'Gera (ou reemite, de forma idempotente) a 2ª via / link de pagamento de uma fatura em aberto ou vencida.',
    argsHint: '{"invoiceId": string (uuid)}',
    kind: 'write',
    inputSchema: input,
    outputSchema: output,
    async execute(ctx, args) {
      const invoice = await repo.findInvoice(ctx.tenantId, args.invoiceId);
      if (!invoice) throw new ToolError('NOT_FOUND', 'Fatura não encontrada para este tenant.');
      if (invoice.status !== 'open' && invoice.status !== 'overdue') {
        throw new ToolError('INVALID_STATE', `Fatura com status "${invoice.status}" não aceita novo link de pagamento.`);
      }
      const token = createHash('sha256').update(ctx.idempotencyKey).digest('hex').slice(0, 24);
      const expiresAt = new Date(now().getTime() + (opts.ttlHours ?? 72) * 3_600_000).toISOString();
      return {
        invoiceId: invoice.id,
        url: `${opts.baseUrl.replace(/\/+$/, '')}/pay/${invoice.id}?k=${token}`,
        amountBrl: invoice.amountBrl,
        expiresAt,
      };
    },
  });
}
