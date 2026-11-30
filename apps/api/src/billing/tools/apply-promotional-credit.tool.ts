import { z } from 'zod';
import { BillingRepository } from '../billing.repository';
import { AnyBillingTool, defineTool, ToolError } from './billing-tool';

const input = z.object({
  invoiceId: z.string().uuid(),
  amountBrl: z.number().positive().refine((n) => Math.round(n * 100) / 100 === n, 'no máximo 2 casas decimais'),
});
const output = z.object({
  ledgerEntryId: z.string(),
  invoiceId: z.string(),
  type: z.literal('credit'),
  amountBrl: z.number(),
  createdAt: z.string(),
});

const brl = (n: number) => n.toFixed(2).replace('.', ',');

/** Financial mutation: one immutable `credit` ledger entry per idempotency key. */
export function createApplyPromotionalCreditTool(repo: BillingRepository): AnyBillingTool {
  return defineTool({
    name: 'apply_promotional_credit',
    description: 'Aplica crédito promocional (R$) em uma fatura aberta/vencida, gravando um lançamento imutável no ledger. Acima da alçada de auto-aprovação do tenant exige aprovação humana.',
    argsHint: '{"invoiceId": string (uuid), "amountBrl": number (> 0, 2 casas decimais)}',
    kind: 'write',
    inputSchema: input,
    outputSchema: output,
    async execute(ctx, args) {
      const invoice = await repo.findInvoice(ctx.tenantId, args.invoiceId);
      if (!invoice) throw new ToolError('NOT_FOUND', 'Fatura não encontrada para este tenant.');
      if (invoice.status !== 'open' && invoice.status !== 'overdue') {
        throw new ToolError('INVALID_STATE', `Fatura com status "${invoice.status}" não aceita crédito.`);
      }
      if (args.amountBrl > invoice.amountBrl) {
        throw new ToolError('INVALID_AMOUNT', `O crédito (R$ ${brl(args.amountBrl)}) excede o valor da fatura (R$ ${brl(invoice.amountBrl)}).`);
      }
      const policy = await repo.getTenantPolicy(ctx.tenantId);
      if (!policy) throw new ToolError('NOT_FOUND', 'Tenant não encontrado.');
      if (args.amountBrl > policy.autoApproveLimitBrl) {
        throw new ToolError(
          'REQUIRES_APPROVAL',
          `Crédito de R$ ${brl(args.amountBrl)} acima da alçada de auto-aprovação (R$ ${brl(policy.autoApproveLimitBrl)}). Requer aprovação humana.`,
          'blocked',
        );
      }
      const { entry } = await repo.recordCredit({
        tenantId: ctx.tenantId, invoiceId: invoice.id, amountBrl: args.amountBrl, idempotencyKey: ctx.idempotencyKey,
      });
      return {
        ledgerEntryId: entry.id, invoiceId: entry.invoiceId, type: 'credit' as const,
        amountBrl: entry.amountBrl, createdAt: entry.createdAt.toISOString(),
      };
    },
  });
}
