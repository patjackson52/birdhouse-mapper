import { describe, expect, it } from 'vitest';
import { retainedRefresh } from './retained-session';

const stamp = 2000000;
function cookie(exp: number, sub = 'synthetic-account-a', refresh = 'synthetic-refresh-before', chunk = false) {
  const token = ['synthetic', Buffer.from(JSON.stringify({ sub, exp })).toString('base64url'), 'signature'].join('.');
  const raw = 'base64-' + Buffer.from(JSON.stringify({ access_token: token, refresh_token: refresh })).toString('base64url');
  return chunk
    ? [{ name: 'sb-fixture-auth-token.1', value: raw.slice(30) }, { name: 'sb-fixture-auth-token.0', value: raw.slice(0, 30) }]
    : [{ name: 'sb-fixture-auth-token', value: raw }];
}
describe('retained protected-session measurement', () => {
  it('reports only fixed booleans after an expired same-account rotation, including reordered chunks', () => {
    const result = retainedRefresh(cookie(1000), cookie(3000, undefined, 'synthetic-refresh-after', true), stamp, stamp + 1);
    expect(result).toEqual({ incomingExpired: true, resultingUnexpired: true, sameSubject: true, accessRotated: true, refreshRotated: true });
    expect(JSON.stringify(result)).not.toMatch(/synthetic|signature|token/);
  });
  it('rejects an already-valid input', () => expect(() => retainedRefresh(cookie(2500), cookie(3000, undefined, 'after'), stamp, stamp + 1)).toThrow());
  it('rejects an unchanged expired session', () => expect(() => retainedRefresh(cookie(1000), cookie(1000), stamp, stamp + 1)).toThrow());
  it('rejects account substitution', () => expect(() => retainedRefresh(cookie(1000), cookie(3000, 'synthetic-account-b', 'after'), stamp, stamp + 1)).toThrow());
  it('rejects access-only changes without refresh rotation', () => expect(() => retainedRefresh(cookie(1000), cookie(3000), stamp, stamp + 1)).toThrow());
  it('rejects missing or ambiguous session cookies', () => {
    expect(() => retainedRefresh([], cookie(3000), stamp, stamp + 1)).toThrow();
    expect(() => retainedRefresh(cookie(1000), [...cookie(3000), { name: 'sb-other-auth-token', value: '{}' }], stamp, stamp + 1)).toThrow();
  });
});
