import { describe, expect, it } from 'vitest';
import { PiiRedactorService } from './pii-redactor.service';

const svc = new PiiRedactorService();

describe('PiiRedactorService', () => {
  it('masks a valid formatted CNPJ', () => {
    const r = svc.redact('Cobrar 11.222.333/0001-81 hoje');
    expect(r.text).toBe('Cobrar [CNPJ_1] hoje');
    expect(r.map.get('[CNPJ_1]')).toBe('11.222.333/0001-81');
  });

  it('masks CPF formatted and unformatted (distinct tokens preserve exact original format)', () => {
    const r = svc.redact('CPF 529.982.247-25 ou 52998224725');
    expect(r.text).toBe('CPF [CPF_1] ou [CPF_2]');
  });

  it('ignores digit sequences with invalid check digits', () => {
    expect(svc.redact('pedido 123.456.789-00').text).toBe('pedido 123.456.789-00');
  });

  it('masks emails', () => {
    const r = svc.redact('Contato: joao.silva+x@acme.com.br');
    expect(r.text).toBe('Contato: [EMAIL_1]');
  });

  it.each(['(11) 98765-4321', '+55 11 98765-4321', '11987654321', '(21) 3456-7890'])('masks phone %s', (p) => {
    const r = svc.redact(`Ligue ${p}.`);
    expect(r.text).toBe('Ligue [PHONE_1].');
    expect(r.map.get('[PHONE_1]')).toBe(p);
  });

  it('masks random Pix keys (UUID)', () => {
    const k = '123e4567-e89b-42d3-a456-426614174000';
    const r = svc.redact(`Pix ${k}`);
    expect(r.text).toBe('Pix [PIX_1]');
    expect(r.map.get('[PIX_1]')).toBe(k);
  });

  it('handles multiple PIIs in one sentence and restores exactly', () => {
    const original =
      'Cliente João (CPF 529.982.247-25, joao@acme.com, tel (11) 98765-4321) da empresa 11.222.333/0001-81 paga via Pix 123e4567-e89b-42d3-a456-426614174000.';
    const r = svc.redact(original);
    expect(r.text).toBe(
      'Cliente João (CPF [CPF_1], [EMAIL_1], tel [PHONE_1]) da empresa [CNPJ_1] paga via Pix [PIX_1].',
    );
    expect(r.text).not.toMatch(/529|joao@|98765|0001-81|123e4567/);
    expect(svc.restore(r.text, r.map)).toBe(original);
  });

  it('numbers distinct values of the same type and reuses tokens for repeats', () => {
    const r = svc.redact('a@x.com, b@x.com, a@x.com');
    expect(r.text).toBe('[EMAIL_1], [EMAIL_2], [EMAIL_1]');
    expect(svc.restore(r.text, r.map)).toBe('a@x.com, b@x.com, a@x.com');
  });

  it('does not treat a CNPJ or CPF as a phone', () => {
    const r = svc.redact('11222333000181 e 52998224725');
    expect(r.text).toBe('[CNPJ_1] e [CPF_1]');
  });

  it('leaves text without PII untouched and unknown tokens intact on restore', () => {
    const r = svc.redact('Fatura de R$ 100,00 vence em 2026-12-05');
    expect(r.text).toBe('Fatura de R$ 100,00 vence em 2026-12-05');
    expect(r.map.size).toBe(0);
    expect(svc.restore('[EMAIL_9]', r.map)).toBe('[EMAIL_9]');
  });
});

