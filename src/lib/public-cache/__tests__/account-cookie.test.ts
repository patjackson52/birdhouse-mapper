// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hasNativeAccountCookie } from '../account-cookie';
import { cacheExperimentHost, productionCacheHost, nativeApiForHost } from '../site';

describe('native account routing hint', () => {
  const name = (host: string) => 'sb-' + new URL(nativeApiForHost(host)!).hostname.split('.')[0] + '-auth-token';
  const request = (host: string, cookie: string) => new Request('https://' + host + '/map', { headers: { cookie } });

  it('scopes session-shaped cookies to the exact host and configured native API', () => {
    for (const host of [cacheExperimentHost, productionCacheHost]) {
      const base = name(host), api = nativeApiForHost(host)!;
      expect(hasNativeAccountCookie(request(host, base + '=session'), host, api)).toBe(true);
      expect(hasNativeAccountCookie(request(host, 'setup_done=true; ' + base + '=expired'), host, api)).toBe(true);
      expect(hasNativeAccountCookie(request(host, base + '.0=part; ' + base + '.1=other'), host, api)).toBe(true);
      expect(hasNativeAccountCookie(request(host, base + '=session'), host, undefined)).toBe(false);
      expect(hasNativeAccountCookie(request(host, base + '=session'), host, 'https://other.invalid')).toBe(false);
      expect(hasNativeAccountCookie(request('other.invalid', base + '=session'), host, api)).toBe(false);
      expect(hasNativeAccountCookie(new Request('http://' + host, { headers: { cookie: base + '=session' } }), host, api)).toBe(false);
    }
  });

  it('does not confuse unrelated, foreign, duplicate, mixed or incomplete cookies with this session hint', () => {
    const host = productionCacheHost, api = nativeApiForHost(host)!, base = name(host);
    for (const cookie of ['audit_marker=1', 'setup_done=true', name(cacheExperimentHost) + '=foreign',
      base + '=', base + '=one; ' + base + '=two', base + '=one; ' + base + '.0=two',
      base + '.1=missing-zero', base + '.0=one; ' + base + '.2=missing-one',
      base + '.0=', base + '.00=invalid-index', base + '.other=invalid-index']) {
      expect(hasNativeAccountCookie(request(host, cookie), host, api)).toBe(false);
    }
  });
});
