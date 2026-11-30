import { Injectable } from '@nestjs/common';

export type PiiType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'PIX';
/** token -> original value. Keep in memory only; never persist or log. */
export type RestorationMap = ReadonlyMap<string, string>;
export interface RedactionResult { text: string; map: RestorationMap }

export interface RedactOptions {
  /** Map from earlier calls: numbering continues and equal values reuse their token (the result map is a superset). */
  existing?: RestorationMap;
  /** Types that are detected (so they shield their span from other detectors) but left untouched in the text. */
  skip?: readonly PiiType[];
}

interface Detector { type: PiiType; regex: RegExp; validate?: (m: string) => boolean }

const digits = (s: string) => s.replace(/\D/g, '');

function checkDigit(nums: number[], len: number): number {
  const weights = len === 9 ? [10, 9, 8, 7, 6, 5, 4, 3, 2] : len === 10 ? [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]
    : len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const sum = nums.slice(0, len).reduce((a, n, i) => a + n * weights[i]!, 0);
  const r = sum % 11;
  return r < 2 ? 0 : 11 - r;
}

export function isValidCpf(raw: string): boolean {
  const d = digits(raw);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const n = [...d].map(Number);
  return checkDigit(n, 9) === n[9] && checkDigit(n, 10) === n[10];
}

export function isValidCnpj(raw: string): boolean {
  const d = digits(raw);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  const n = [...d].map(Number);
  return checkDigit(n, 12) === n[12] && checkDigit(n, 13) === n[13];
}

// Priority order matters: earlier detectors claim their span first.
const DETECTORS: Detector[] = [
  { type: 'EMAIL', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  { type: 'PIX', regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { type: 'CNPJ', regex: /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, validate: isValidCnpj },
  { type: 'CPF', regex: /(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, validate: isValidCpf },
  { type: 'PHONE', regex: /(?<![\d\w])(?:\+?55[\s-]?)?(?:\(\d{2}\)|\d{2})[\s-]?(?:9\d{4}|\d{4})[\s-]?\d{4}(?!\d)/g },
];

@Injectable()
export class PiiRedactorService {
  redact(input: string, options: RedactOptions = {}): RedactionResult {
    const skip = new Set<PiiType>(options.skip ?? []);
    const claimed: { start: number; end: number; type: PiiType; value: string }[] = [];
    const overlaps = (s: number, e: number) => claimed.some((c) => s < c.end && e > c.start);

    for (const d of DETECTORS) {
      for (const m of input.matchAll(d.regex)) {
        const start = m.index!;
        const end = start + m[0].length;
        if (overlaps(start, end) || (d.validate && !d.validate(m[0]))) continue;
        claimed.push({ start, end, type: d.type, value: m[0] });
      }
    }
    claimed.sort((a, b) => a.start - b.start);

    const counters: Partial<Record<PiiType, number>> = {};
    const valueToToken = new Map<string, string>(); // same value => same token
    const map = new Map<string, string>(options.existing);
    for (const [token, value] of map) {
      const m = /^\[([A-Z]+)_(\d+)\]$/.exec(token);
      if (!m) continue;
      const type = m[1] as PiiType;
      counters[type] = Math.max(counters[type] ?? 0, Number(m[2]));
      valueToToken.set(`${type}:${value}`, token);
    }

    let out = '';
    let cursor = 0;
    for (const c of claimed) {
      if (skip.has(c.type)) continue; // span stays as-is (cursor not advanced)
      const key = `${c.type}:${c.value}`;
      let token = valueToToken.get(key);
      if (!token) {
        counters[c.type] = (counters[c.type] ?? 0) + 1;
        token = `[${c.type}_${counters[c.type]}]`;
        valueToToken.set(key, token);
        map.set(token, c.value);
      }
      out += input.slice(cursor, c.start) + token;
      cursor = c.end;
    }
    return { text: out + input.slice(cursor), map };
  }

  /** Only call from authorized tools. */
  restore(text: string, map: RestorationMap): string {
    return text.replace(/\[(?:CPF|CNPJ|EMAIL|PHONE|PIX)_\d+\]/g, (t) => map.get(t) ?? t);
  }
}
