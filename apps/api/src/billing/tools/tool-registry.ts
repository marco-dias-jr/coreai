import { BillingRepository } from '../billing.repository';
import { createApplyPromotionalCreditTool } from './apply-promotional-credit.tool';
import { AnyBillingTool } from './billing-tool';
import { createIssuePaymentLinkTool, PaymentLinkOptions } from './issue-payment-link.tool';
import { createListTenantInvoicesTool } from './list-tenant-invoices.tool';
import { createRefundInvoiceTool } from './refund-invoice.tool';

export class ToolRegistry {
  private readonly byName = new Map<string, AnyBillingTool>();

  constructor(tools: AnyBillingTool[]) {
    for (const t of tools) this.byName.set(t.name, t);
  }

  get(name: string): AnyBillingTool | undefined { return this.byName.get(name); }

  names(): string[] { return [...this.byName.keys()]; }

  /** Prompt-ready catalog restricted to the tools a tenant is allowed to use. */
  describe(allowed: readonly string[]): string {
    return [...this.byName.values()]
      .filter((t) => allowed.includes(t.name))
      .map((t) => `- ${t.name} (${t.kind === 'read' ? 'leitura' : 'ação'}): ${t.description}\n  args: ${t.argsHint}`)
      .join('\n');
  }
}

export function createBillingToolRegistry(repo: BillingRepository, links: PaymentLinkOptions): ToolRegistry {
  return new ToolRegistry([
    createListTenantInvoicesTool(repo),
    createIssuePaymentLinkTool(repo, links),
    createApplyPromotionalCreditTool(repo),
    createRefundInvoiceTool(repo),
  ]);
}
