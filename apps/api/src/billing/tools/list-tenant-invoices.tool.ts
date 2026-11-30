import { invoiceStatusSchema } from '@coreai/shared';
import { z } from 'zod';
import { BillingRepository } from '../billing.repository';
import { AnyBillingTool, defineTool, maskTaxId } from './billing-tool';

const input = z.object({
  customerTaxId: z.string().min(1).optional(),
  status: invoiceStatusSchema.optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

const output = z.object({
  count: z.number().int(),
  invoices: z.array(z.object({
    invoiceId: z.string(),
    customerName: z.string(),
    customerTaxIdMasked: z.string(),
    amountBrl: z.number(),
    status: invoiceStatusSchema,
    dueDate: z.string(),
  })),
});

export function createListTenantInvoicesTool(repo: BillingRepository): AnyBillingTool {
  return defineTool({
    name: 'list_tenant_invoices',
    description: 'Lista faturas do tenant, opcionalmente filtrando por documento do cliente e/ou status (somente leitura).',
    argsHint: '{"customerTaxId"?: string, "status"?: "open"|"paid"|"overdue"|"cancelled", "limit"?: number}',
    kind: 'read',
    inputSchema: input,
    outputSchema: output,
    async execute(ctx, args) {
      const digits = args.customerTaxId?.replace(/\D/g, '');
      const rows = await repo.listInvoices(ctx.tenantId, {
        customerTaxIdDigits: digits ? digits : undefined,
        status: args.status,
        limit: args.limit,
      });
      return {
        count: rows.length,
        invoices: rows.map((r) => ({
          invoiceId: r.id,
          customerName: r.customerName,
          customerTaxIdMasked: maskTaxId(r.customerTaxId),
          amountBrl: r.amountBrl,
          status: r.status,
          dueDate: r.dueDate,
        })),
      };
    },
  });
}
