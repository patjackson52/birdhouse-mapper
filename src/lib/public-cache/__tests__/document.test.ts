// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { captureOriginalDocument, originalDocumentRoutes, preparedDocumentRoute } from '../document';
import { DEFAULT_CONFIG } from '@/lib/config/defaults';

const origin = 'https://fixture.invalid';
const request = (path = '/map', init: RequestInit = {}) => new Request(origin + path, {
  ...init, headers: { accept: 'text/html,application/xhtml+xml', ...init.headers },
});
const html = '<!DOCTYPE html><html><head><script src="/_next/static/build/app.js"></script></head>' +
  '<body><main>Original React interface</main><script>self.__next_f.push([1,"fixture"])</script></body></html>';
const provenance = { route: '/map', revision: '42', build: 'native-fixture' };
const response = (headers: Record<string, string> = {}, status = 200) => new Response(html, {
  status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers },
});

describe('original Next public document boundary', () => {
  it('admits ordinary documents and preserves direct item links without an alternate full-map route', () => {
    for (const path of ['/', '/map', '/about', '/list']) expect(preparedDocumentRoute(request(path))).toBe(path);
    expect(preparedDocumentRoute(request('/map?item=11111111-1111-4111-8111-111111111111'))).toBe('/map');
    expect(preparedDocumentRoute(request('/?item=11111111-1111-4111-8111-111111111111'))).toBe('/');
    expect(preparedDocumentRoute(request('/map', { method: 'HEAD' }))).toBe('/map');
  });

  it('keeps every authenticated, draft, action and varying RSC request out of shared documents', () => {
    for (const name of ['cookie', 'authorization', 'next-action', 'rsc', 'next-router-state-tree',
      'next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch', 'range',
      'if-range', 'if-match', 'if-unmodified-since', 'next-url', 'purpose', 'sec-purpose',
      'x-nextjs-data', 'x-fieldmapper-public-render']) {
      expect(preparedDocumentRoute(request('/map', { headers: { [name]: '' } }))).toBeNull();
    }
    for (const path of ['/map?full=1', '/?preview=true', '/map?item=x',
      '/map?item=11111111-1111-4111-8111-111111111111&item=11111111-1111-4111-8111-111111111111',
      '/api/auth/callback', '/admin', '/map?_rsc=fixture']) {
      expect(preparedDocumentRoute(request(path))).toBeNull();
    }
    expect(preparedDocumentRoute(request('/map', { method: 'POST' }))).toBeNull();
    expect(preparedDocumentRoute(request('/map', { headers: { accept: 'text/x-component' } }))).toBeNull();
    expect(preparedDocumentRoute(request('/map', { headers: { 'sec-fetch-dest': 'iframe' } }))).toBeNull();
  });

  it('includes configured published pages without admitting reserved application or arbitrary paths', async () => {
    const published = originalDocumentRoutes({ ...DEFAULT_CONFIG, aboutPageEnabled: false,
      puckPages: { '/project': {}, '/project/birds': {}, '/admin': {}, '/api/secret': {}, '/map/private': {}, '/not%2Fa/path': {} } });
    expect(published).toEqual(['/', '/map', '/list', '/project', '/project/birds']);
    expect(preparedDocumentRoute(request('/project'))).toBeNull();
    expect(preparedDocumentRoute(request('/project'), { publishedPaths: published })).toBe('/project');
    expect(preparedDocumentRoute(request('/admin'), { publishedPaths: ['/admin'] })).toBeNull();
    expect(preparedDocumentRoute(request('/project?preview=true'), { publishedPaths: published })).toBeNull();
    const captured = await captureOriginalDocument(response(), { ...provenance, route: '/project', publishedPaths: published });
    expect(captured.route).toBe('/project');
    expect(captured).not.toHaveProperty('publishedPaths');
  });

  it('allows only the exact neutral setup marker when explicitly requested, never an account cookie', () => {
    const setup = request('/map', { headers: { cookie: 'setup_done=true' } });
    expect(preparedDocumentRoute(setup)).toBeNull();
    expect(preparedDocumentRoute(setup, { allowSetupMarker: true })).toBe('/map');
    for (const cookie of ['setup_done=true; account=fixture', 'setup_done=true; setup_done=true', 'setup_done=false', 'setup_done= true', 'setup_done=%74rue']) {
      expect(preparedDocumentRoute(request('/map', { headers: { cookie } }), { allowSetupMarker: true })).toBeNull();
    }
  });

  it('explicitly admits public browsing with opaque cookies without relaxing capture or offline admission', () => {
    for (const cookie of ['audit_marker=1', 'setup_done=true; audit_marker=1',
      'sb-fixture-auth-token=fixture-session',
      'sb-fixture-auth-token.0=fixture-session-part; sb-fixture-auth-token.1=fixture-part',
      'sb-fixture-auth-token=fixture-expired-session']) {
      for (const path of ['/', '/map', '/about', '/list', '/project', '/map?item=11111111-1111-4111-8111-111111111111']) {
        const value = request(path, { headers: { cookie } });
        expect(preparedDocumentRoute(value, { publishedPaths: ['/project'] })).toBeNull();
        expect(preparedDocumentRoute(value, { publicBrowsing: true, publishedPaths: ['/project'] })).toBe(path.split('?')[0]);
      }
      expect(preparedDocumentRoute(request('/map', { method: 'HEAD', headers: { cookie } }), { publicBrowsing: true })).toBe('/map');
    }
  });

  it('does not treat cookie-bearing public browsing as authority for credentials, RSC, actions, drafts or private routes', () => {
    const cookie = 'sb-fixture-auth-token=fixture-session';
    for (const draft of ['__prerender_bypass=fixture', 'audit_marker=1; __next_preview_data=fixture']) {
      expect(preparedDocumentRoute(request('/map', { headers: { cookie: draft } }), { publicBrowsing: true })).toBeNull();
    }
    for (const name of ['authorization', 'next-action', 'rsc', 'next-router-state-tree',
      'next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch', 'range',
      'if-range', 'if-match', 'if-unmodified-since', 'next-url', 'purpose', 'sec-purpose',
      'x-nextjs-data', 'x-fieldmapper-public-render']) {
      expect(preparedDocumentRoute(request('/map', { headers: { cookie, [name]: '' } }), { publicBrowsing: true })).toBeNull();
    }
    for (const path of ['/login', '/org', '/account', '/manage/edit/fixture', '/p/default', '/api/auth/callback',
      '/map?preview=true', '/?full=1', '/project?preview=true', '/map?_rsc=fixture']) {
      expect(preparedDocumentRoute(request(path, { headers: { cookie } }), { publicBrowsing: true, publishedPaths: [path] })).toBeNull();
    }
    expect(preparedDocumentRoute(request('/map', { method: 'POST', headers: { cookie } }), { publicBrowsing: true })).toBeNull();
    expect(preparedDocumentRoute(request('/map', { headers: { cookie, accept: 'text/x-component' } }), { publicBrowsing: true })).toBeNull();
    expect(preparedDocumentRoute(request('/map', { headers: { cookie, 'sec-fetch-dest': 'iframe' } }), { publicBrowsing: true })).toBeNull();
  });

  it('retains the original complete hydrated document exactly, with a stable byte digest', async () => {
    const one = await captureOriginalDocument(response(), provenance);
    const two = await captureOriginalDocument(response(), provenance);
    expect(one.html).toBe(html);
    expect(one.bytes).toBe(new TextEncoder().encode(html).byteLength);
    expect(one.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(two.sha256).toBe(one.sha256);
  });

  it('refuses cookie-setting, redirect, partial, RSC, error and unbounded streaming renders', async () => {
    for (const value of [response({ 'set-cookie': 'session=fixture' }), response({}, 503),
      response({ location: '/login' }), response({ 'content-type': 'text/x-component' }),
      response({ 'content-length': '2000001' }), new Response('<html>partial')]) {
      await expect(captureOriginalDocument(value, provenance)).rejects.toThrow();
    }
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(2_000_001)); },
      cancel() { cancelled = true; },
    });
    await expect(captureOriginalDocument(new Response(stream, { headers: {
      'content-type': 'text/html',
    } }), provenance)).rejects.toThrow('bound');
    expect(cancelled).toBe(true);
  });
});
