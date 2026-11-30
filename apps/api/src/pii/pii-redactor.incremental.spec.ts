import { describe, expect, it } from 'vitest';
import { PiiRedactorService } from './pii-redactor.service';

const svc = new PiiRedactorService();
const CNPJ_1 = '11.222.333/0001-81';
const CNPJ_2 = '11.444.777/0001-61';

describe('PiiRedactorService (incremental maps and skip)', () => {
  it('continues numbering and reuses tokens when given an existing map', () => {
    const first = svc.redact(`CNPJ ${CNPJ_1}`);
    const second = svc.redact(`a@b.com, ${CNPJ_2} e ${CNPJ_1}`, { existing: first.map });
    expect(second.text).toBe('[EMAIL_1], [CNPJ_2] e [CNPJ_1]');
    expect(second.map.get('[CNPJ_1]')).toBe(CNPJ_1);
    expect(second.map.get('[CNPJ_2]')).toBe(CNPJ_2);
    expect(first.map.size).toBe(1); // input map is not mutated
    expect(svc.restore(second.text, second.map)).toBe(`a@b.com, ${CNPJ_2} e ${CNPJ_1}`);
  });

  it('leaves skipped types untouched while still shielding their span from other detectors', () => {
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-1234567890ab'; // contains a 10-digit run that looks like a phone
    expect(svc.redact(`id ${id}`).text).toBe('id [PIX_1]');
    const r = svc.redact(`id ${id} doc ${CNPJ_1}`, { skip: ['PIX'] });
    expect(r.text).toBe(`id ${id} doc [CNPJ_1]`);
    expect(r.map.size).toBe(1);
  });
});
