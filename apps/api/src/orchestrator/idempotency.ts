import { createHash } from 'node:crypto';

/** JSON with recursively sorted object keys, so logically equal args always serialize identically. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const body = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  return `{${body.join(',')}}`;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * sha256(tenantId:sessionId:toolName:canonicalJson(args)). The optional pepper is a server-side secret mixed in
 * first, because args can hold low-entropy identifiers (CPF) that would otherwise be brute-forceable from the hash.
 */
export function computeIdempotencyKey(p: {
  tenantId: string; sessionId: string; toolName: string; args: unknown; pepper?: string;
}): string {
  return sha256(`${p.pepper ?? ''}${p.tenantId}:${p.sessionId}:${p.toolName}:${canonicalJson(p.args)}`);
}

export function hashArgs(args: unknown, pepper = ''): string {
  return sha256(`${pepper}${canonicalJson(args)}`);
}
