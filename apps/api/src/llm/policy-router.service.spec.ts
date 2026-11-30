import { describe, expect, it } from 'vitest';
import { PolicyRouterService } from './policy-router.service';

const router = new PolicyRouterService();

describe('PolicyRouterService', () => {
  it.each([
    'Qual o status da fatura 1234?',
    'Quando vence a fatura da Padaria Estrela?',
    'Pode mostrar o saldo do cliente?',
  ])('routes simple lookup to FAST: %s', (t) => {
    const d = router.route(t);
    expect(d.complexity).toBe('SIMPLE_LOOKUP');
    expect(d.tier).toBe('FAST');
    expect(d.routingReason).toContain('FAST');
  });

  it.each([
    ['Preciso de um estorno da fatura 55', 'estorno/reembolso'],
    ['Calcule o pro-rata do cancelamento', 'pro-rata'],
    ['O cliente abriu uma contestação do pagamento', 'contestacao/chargeback'],
    ['Aplique um desconto na fatura', 'renegociacao/desconto'],
    ['Quero cancelar a assinatura', 'cancelamento'],
  ])('routes high risk to SMART: %s', (t, rule) => {
    const d = router.route(t);
    expect(d.complexity).toBe('HIGH_RISK_OR_COMPLEX');
    expect(d.tier).toBe('SMART');
    expect(d.matchedRules).toContain(rule);
    expect(d.routingReason).toContain(rule);
  });

  it('detects multi-invoice requests by distinct invoice references', () => {
    const d = router.route('Qual o status das faturas INV-1001 e INV-1002?');
    expect(d.complexity).toBe('HIGH_RISK_OR_COMPLEX');
    expect(d.matchedRules).toContain('multi-fatura');
  });

  it('high-risk keywords win over lookup phrasing and ignore accents/case', () => {
    expect(router.route('QUAL o valor do ESTORNO?').tier).toBe('SMART');
  });

  it('falls back to a standard operation for plain action requests', () => {
    const d = router.route('Envie um lembrete de pagamento para o cliente da fatura 77');
    expect(d.complexity).toBe('STANDARD_OPERATION');
    expect(d.source).toBe('lightweight_heuristic');
    expect(d.tier).toBe('SMART');
  });

  it('allows overriding the tier mapping', () => {
    const custom = new PolicyRouterService({ tierByComplexity: { STANDARD_OPERATION: 'FAST' } });
    expect(custom.route('Envie um lembrete para o cliente da fatura 77').tier).toBe('FAST');
  });
});
