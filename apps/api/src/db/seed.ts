import { createHash } from 'node:crypto';
import { createDb } from './client';
import { invoices, ledgerEntries, tenants } from './schema';

/** Deterministic UUID (v5-style, SHA-1 of a namespaced name) so reruns hit the same primary keys. */
function stableUuid(name: string): string {
  const h = createHash('sha1').update(`coreai-seed:${name}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const TOOLS = ['list_tenant_invoices', 'issue_payment_link', 'apply_promotional_credit'];

const TENANTS = [
  { id: stableUuid('tenant:acme'), name: 'Acme Corp', maxTaskBudgetUsd: '0.5000', autoApproveLimitBrl: '100.00', allowedTools: TOOLS },
  { id: stableUuid('tenant:globex'), name: 'Globex', maxTaskBudgetUsd: '0.2500', autoApproveLimitBrl: '50.00', allowedTools: TOOLS.slice(0, 2) },
];
const [ACME, GLOBEX] = [TENANTS[0]!.id, TENANTS[1]!.id];

const INVOICES = [
  { key: 'inv:acme:1', tenantId: ACME, customerName: 'Padaria Estrela Ltda', customerTaxId: '11.222.333/0001-81', amountBrl: '89.90', status: 'open', dueDate: '2026-12-05' },
  { key: 'inv:acme:2', tenantId: ACME, customerName: 'João da Silva', customerTaxId: '529.982.247-25', amountBrl: '250.00', status: 'overdue', dueDate: '2026-10-20' },
  { key: 'inv:acme:3', tenantId: ACME, customerName: 'Tech Sul ME', customerTaxId: '45.723.174/0001-10', amountBrl: '1200.00', status: 'paid', dueDate: '2026-11-01' },
  { key: 'inv:globex:1', tenantId: GLOBEX, customerName: 'Maria Oliveira', customerTaxId: '111.444.777-35', amountBrl: '45.00', status: 'open', dueDate: '2026-12-10' },
  { key: 'inv:globex:2', tenantId: GLOBEX, customerName: 'Mercado Central Ltda', customerTaxId: '11.444.777/0001-61', amountBrl: '780.50', status: 'overdue', dueDate: '2026-10-30' },
] as const;

async function main() {
  const { db, pool } = createDb();
  try {
    await db.transaction(async (tx) => {
      // Reference data: reseeding refreshes the policy columns (allowed_tools, limits) of the same tenant ids.
      for (const t of TENANTS) {
        await tx.insert(tenants).values(t).onConflictDoUpdate({
          target: tenants.id,
          set: { allowedTools: t.allowedTools, maxTaskBudgetUsd: t.maxTaskBudgetUsd, autoApproveLimitBrl: t.autoApproveLimitBrl },
        });
      }
      // Sample transactional data: insert-if-absent only, never overwritten.
      for (const { key, ...inv } of INVOICES) {
        const id = stableUuid(key);
        await tx.insert(invoices).values({ id, ...inv }).onConflictDoNothing();
        await tx.insert(ledgerEntries)
          .values({ tenantId: inv.tenantId, invoiceId: id, type: 'charge', amountBrl: inv.amountBrl, idempotencyKey: `seed:${key}:charge` })
          .onConflictDoNothing();
        if (inv.status === 'paid') {
          await tx.insert(ledgerEntries)
            .values({ tenantId: inv.tenantId, invoiceId: id, type: 'payment', amountBrl: inv.amountBrl, idempotencyKey: `seed:${key}:payment` })
            .onConflictDoNothing();
        }
      }
    });
    console.log('Seed complete (idempotent).');
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
