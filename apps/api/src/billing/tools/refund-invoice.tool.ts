import { z } from 'zod';
import { BillingRepository } from '../billing.repository';
import { AnyBillingTool, defineTool, ToolError } from './billing-tool';

const input = z.object({
  invoiceId: z.string().uuid(),
  reason: z.string().min(3).max(255),
  amountBrl: z.number().positive().refine((n) => Math.round(n * 100) / 100 === n, 'no máximo 2 casas decimais').optional(),
});

const output = z.object({
  approvalRequired: z.literal(true),
  invoiceId: z.string(),
  amountBrl: z.number(),
  reason: z.string(),
});

const brl = (n: number) => n.toFixed(2).replace('.', ',');

/**
 * refund_invoice: toda solicitação de estorno exige aprovação humana
 * (dispara approval_request com status 'blocked' / 'requires_approval').
 */
export function createRefundInvoiceTool(repo: BillingRepository): AnyBillingTool {
  return defineTool({
    name: 'refund_invoice',
    description: 'Solicita estorno/reembolso de uma fatura paga. Toda solicitação de estorno é sensível e SEMPRE exige aprovação humana antes da efetivação no ledger.',
    argsHint: '{"invoiceId": string (uuid), "reason": string, "amountBrl"?: number}',
    kind: 'write',
    inputSchema: input,
    outputSchema: output,
    async execute(ctx, args) {
      const invoice = await repo.findInvoice(ctx.tenantId, args.invoiceId);
      if (!invoice) throw new ToolError('NOT_FOUND', 'Fatura não encontrada para este tenant.');
      if (invoice.status !== 'paid') {
        throw new ToolError('INVALID_STATE', `Apenas faturas pagas aceitam estorno (status atual: "${invoice.status}").`);
      }
      const refundAmount = args.amountBrl ?? invoice.amountBrl;
      if (refundAmount > invoice.amountBrl) {
        throw new ToolError('INVALID_AMOUNT', `O valor do estorno (R$ ${brl(refundAmount)}) excede o valor da fatura (R$ ${brl(invoice.amountBrl)}).`);
      }

      // Estorno SEMPRE exige aprovação humana! Lança com kind: 'blocked'
      throw new ToolError(
        'REQUIRES_APPROVAL',
        `Estorno de R$ ${brl(refundAmount)} na fatura ${invoice.id} requer aprovação humana da alçada financeira. Motivo: ${args.reason}`,
        'blocked',
      );
    },
  });
}
