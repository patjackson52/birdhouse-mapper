// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withPublicRenderContext } from '../render-context';
import { capturePreparedRender } from '../prepared-render';
import { view } from './fixture';

vi.mock('next/headers', () => ({ headers: () => new Headers() }));
beforeEach(() => vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true'));
afterEach(() => vi.unstubAllEnvs());
function response(cookies: string[] = [], marker = true) {
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8' });
  for (const line of cookies) headers.append('set-cookie', line);
  return new Response('<!doctype html><html lang="en"' + (marker ? ' data-native-public="native-test-build"' : '') + '>' +
    '<head><script src="/_next/static/fixture.js"></script></head><body>Original interface' +
    '<script>self.__next_f.push([1,"public fixture"])</script></body></html>', { headers });
}

describe('attested anonymous original Next render', () => {
  it('suppresses only the known neutral middleware flags on its own live public render ticket', async () => {
    const source = view();
    await withPublicRenderContext({ revision: source.revision, build: source.build, config: source.config, view: source }, async token => {
      const doc = await capturePreparedRender(response([
        'x-tenant-source=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
        'setup_done=true; Path=/; Expires=' + new Date(Date.now() + 31536000_000).toUTCString() + '; Max-Age=31536000; Secure; HttpOnly; SameSite=lax',
      ]), token, '/map', ['/map']);
      expect(doc.html).toContain('Original interface'); expect(doc.revision).toBe(source.revision);
    });
  });

  it('rejects real session cookies, forged flags, missing tickets and ordinary unmarked HTML', async () => {
    const source = view();
    await expect(capturePreparedRender(response(), 'a'.repeat(64), '/map', ['/map'])).rejects.toThrow('Unattested');
    let expired = '';
    await withPublicRenderContext({ revision: source.revision, build: source.build, config: source.config, view: source }, async token => {
      expired = token;
      for (const cookie of ['session=private; Path=/; Secure; HttpOnly', 'x-tenant-source=platform; Path=/',
        'setup_done=true; Path=/; Domain=fixture.invalid; Max-Age=31536000; Secure; HttpOnly; SameSite=lax']) {
        await expect(capturePreparedRender(response([cookie]), token, '/map', ['/map'])).rejects.toThrow('Stateful');
      }
      await expect(capturePreparedRender(response([], false), token, '/map', ['/map'])).rejects.toThrow('unused');
    });
    await expect(capturePreparedRender(response(), expired, '/map', ['/map'])).rejects.toThrow('Unattested');
  });
});
