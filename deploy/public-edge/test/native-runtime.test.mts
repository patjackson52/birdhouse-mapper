// @vitest-environment node
import { it, expect } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { input, id } from './fixtures.mjs';
import { canonicalPublic, publicDigest, type NativePreparation } from '../../../src/lib/public-cache/native-contract';
const root = fileURLToPath(new URL('..', import.meta.url));
const origin = 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev', secret = 'F'.repeat(40);
const apiOrigin = 'https://fairbanks-compat-cache-89400879355.us-east1.run.app';
const accountCookie = 'sb-fairbanks-compat-cache-89400879355-auth-token';
const publicCookies = ['audit_marker=1', 'setup_done=true; audit_marker=1', accountCookie + '=member-session',
  accountCookie + '.0=session-part; ' + accountCookie + '.1=session-part', accountCookie + '=expired-session'];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function eventually(check: () => Promise<boolean>) { for (let at = 0; at < 150; at++) { if (await check()) return; await wait(100); } throw Error('Native publication did not settle'); }

it('publishes original documents/data/assets atomically, survives eviction without source reads, and denies withdrawn media', async () => {
  await build({ entryPoints: [root + '/src/entry.ts'], bundle: true, format: 'esm', platform: 'browser', external: ['cloudflare:workers', 'node:*'], outfile: root + '/dist/native-test-worker.mjs' });
  let revision = 1, sourceReads = 0, nativeCalls = 0, liveCalls = 0, publiclyEligible = true;
  const liveCommands: Array<{ path: string; method: string; type: string | null; origin: string | null; cookie: string | null; body: unknown }> = [];
  const script = new TextEncoder().encode('window.originalFixture=true;'), image = new Uint8Array([1, 2, 3]);
  const asset = { path: '/_next/static/chunks/original-fixture.js', hash: await publicDigest(script), type: 'application/javascript', bytes: script.length };
  const media = { hash: await publicDigest(image), type: 'image/png', bytes: image.length };
  let includeMedia = true;
  async function preparation(): Promise<NativePreparation> {
    const html = '<!doctype html><html data-native-public="original-build"><body><main>Original UI ' + revision + '</main>' +
      '<script src="' + asset.path + '"></script><script>self.__next_f.push([1,"public fixture"])</script></body></html>';
    return { native: { protocol: 1, revision: String(revision), property: id, build: 'original-build',
      view: { protocol: 1, revision: String(revision), build: 'original-build', property: { id, org_id: id }, config: { propertyId: id },
        rows: { items: [], item_types: [] }, photoUrls: includeMedia ? { fixture: '/public/ui/media/' + media.hash } : {}, geometry: { body: null }, canViewMap: true },
      documents: await Promise.all(['/', '/map', '/project'].map(async route => ({ protocol: 1 as const, revision: String(revision), build: 'original-build', route, html,
        bytes: new TextEncoder().encode(html).length, sha256: await publicDigest(html) }))), assets: [asset], media: includeMedia ? [media] : [], appManifest: { name: 'Original fixture' }, timings: {} }, geometry: [], legacyGeometry: [] };
  }
  const pg = (name: string, oid: number, value: string) => Response.json({ fields: [{ name, dataTypeID: oid }], rows: [[value]] });
  const mf = new Miniflare(convertV4MiniflareOptions({ name: 'native-fixture', unsafeInspectDurableObjects: true, cf: false, modules: true,
    scriptPath: root + '/dist/native-test-worker.mjs', compatibilityFlags: ['nodejs_compat'], compatibilityDate: '2026-11-28',
    durableObjects: { DIRECTORY: { className: 'SiteDirectory', useSQLite: true }, PROPERTIES: { className: 'PropertyPublication', useSQLite: true } }, r2Buckets: ['MEDIA'],
    bindings: { PUBLICATION_TESTS_ENABLED: 'true', NATIVE_PUBLICATION_ENABLED: 'true', PUBLIC_DOCUMENT_MODE: 'native', PUBLIC_HOST: new URL(origin).host, COMPAT_API_URL: apiOrigin,
      CLOUD_RUN_ORIGIN: 'https://web-fixture.run.app', EDGE_FENCE_SECRET: secret, PAGES_ORIGIN_SECRET: 'P'.repeat(40), EDGE_DATABASE_URL: 'postgresql://fixture:fixture@fixture.neon.tech/test' },
    serviceBindings: { ASSETS: async () => new Response(null, { status: 404 }) },
    outboundService: async (req: Request) => {
      if (req.url === 'https://web-fixture.run.app/api/public-cache') { nativeCalls++; return Response.json(await preparation()); }
      if (new URL(req.url).origin === 'https://web-fixture.run.app') {
        liveCalls++;
        const path = new URL(req.url).pathname;
        if (path === '/api/item-updates/delete' || path === '/api/item-updates/undo') {
          liveCommands.push({ path, method: req.method, type: req.headers.get('content-type'), origin: req.headers.get('origin'),
            cookie: req.headers.get('cookie'), body: await req.json() });
          return Response.json({ success: true }, { headers: { 'set-cookie': 'private=fixture; Secure; HttpOnly' } });
        }
        // Model the independent live check. Cookie presence alone cannot make
        // an expired/forged session a member of a now-protected property.
        if (!publiclyEligible && req.headers.get('cookie') !== accountCookie + '=member-session') return new Response('Public page unavailable', { status: 403 });
        return new Response('Live authorized interface', { headers: { 'set-cookie': 'private=fixture; Secure; HttpOnly' } });
      }
      if (!new URL(req.url).hostname.endsWith('.neon.tech')) throw Error('Unexpected source request');
      const query = (await req.json() as { query: string }).query;
      if (query.includes('register_intent') || query.includes('close_intents')) return pg('ok', 16, 't');
      if (query.includes('capture_publication')) { sourceReads++; return pg('publication', 3802, JSON.stringify({ revision: String(revision), snapshot: publiclyEligible ? input() : null, geometry: [], redirects: [], openIntents: 0 })); }
      throw Error('Unexpected SQL');
    } }));
  const admin = (path: string, init: RequestInit = {}) => mf.dispatchFetch(origin + path, { ...init, headers: { authorization: 'Bearer ' + secret, ...init.headers } });
  const current = async () => { const response = await mf.dispatchFetch(origin + '/public/ui/current.json'); return response.status === 200 ? response.json() as Promise<{ revision: string }> : null; };
  const publish = async () => admin('/_edge/publish', { method: 'POST' });
  const upload = async () => {
    expect((await admin('/_edge/native/blob/' + asset.hash, { method: 'POST', headers: { 'content-type': asset.type }, body: script })).status).toBe(204);
    expect((await admin('/_edge/native/blob/' + media.hash, { method: 'POST', headers: { 'content-type': media.type }, body: image })).status).toBe(204);
    expect((await admin('/_edge/native/static', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([asset]) })).status).toBe(200);
  };
  try {
    expect((await mf.dispatchFetch(origin + '/_edge/native/blob/' + asset.hash, { method: 'POST', headers: { 'content-type': asset.type }, body: script })).status).toBe(404);
    expect((await publish()).status).toBe(200);
    await eventually(async () => nativeCalls > 0);
    expect(await current()).toBe(null); // Missing durable artifacts cannot advertise a page.
    await upload();
    await eventually(async () => (await current())?.revision === '1');
    const response = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html' } });
    expect(response.status).toBe(200); expect(response.headers.get('x-public-prepared')).toBe('native');
    expect(await response.text()).toContain('Original UI 1'); expect(response.headers.has('set-cookie')).toBe(false);
    const beforePublic = { sourceReads, nativeCalls, liveCalls };
    for (const path of ['/', '/map', '/project']) {
      const expected = (await preparation()).native.documents.find(document => document.route === path)!;
      for (const cookie of publicCookies) {
        const page = await mf.dispatchFetch(origin + path, { headers: { accept: 'text/html', cookie } });
        expect(page.status).toBe(200); expect(page.headers.get('x-public-prepared')).toBe('native');
        expect(page.headers.get('x-public-document-sha256')).toBe(expected.sha256);
        expect(await page.text()).toBe(expected.html);
        expect(page.headers.has('set-cookie')).toBe(false); expect(page.headers.get('cache-control')).toBe('private, no-store');
      }
    }
    expect({ sourceReads, nativeCalls, liveCalls }).toEqual(beforePublic);
    const beforeCommands = { sourceReads, nativeCalls }, commandBody = { updateId: id, expectedActorId: id };
    for (const path of ['/api/item-updates/delete', '/api/item-updates/undo']) {
      const command = await mf.dispatchFetch(origin + path, { method: 'POST',
        headers: { 'content-type': 'application/json', origin, cookie: accountCookie + '=member-session' }, body: JSON.stringify(commandBody) });
      expect(command.status).toBe(200); expect(await command.json()).toEqual({ success: true });
      expect(command.headers.get('x-public-prepared')).toBe(null); expect(command.headers.get('cache-control')).toBe('private, no-store');
      expect(command.headers.get('cdn-cache-control')).toBe('no-store'); expect(command.headers.get('cloudflare-cdn-cache-control')).toBe('no-store');
      expect(command.headers.get('set-cookie')).toContain('private=fixture');
    }
    expect(liveCommands).toEqual(['/api/item-updates/delete', '/api/item-updates/undo'].map(path => ({
      path, method: 'POST', type: 'application/json', origin, cookie: accountCookie + '=member-session', body: commandBody,
    })));
    expect({ sourceReads, nativeCalls }).toEqual(beforeCommands);
    const about=await mf.dispatchFetch(origin+'/about',{headers:{accept:'text/html'},redirect:'manual'});
    expect(about.status).toBe(307);expect(about.headers.get('location')).toBe('/');
    const deep=await mf.dispatchFetch(origin+'/?item='+id,{headers:{accept:'text/html'},redirect:'manual'});
    expect(deep.status).toBe(307);expect(deep.headers.get('location')).toBe('/map?item='+id);
    const missing=await mf.dispatchFetch(origin+'/removed-published-page',{headers:{accept:'text/html'}});
    expect(missing.status).toBe(404);expect(missing.headers.get('x-public-revision')).toBe('1');
    const saved=await mf.dispatchFetch(origin+'/public/ui/document?path=%2Fmap');
    expect(saved.status).toBe(200);expect(saved.headers.get('x-public-document-sha256')).toBe((await preparation()).native.documents[1].sha256);
    expect((await mf.dispatchFetch(origin+'/public/ui/document?path=%2Flogin')).status).toBe(404);
    for (const headers of [{authorization:'Bearer fixture'}, {rsc:'1'}, {'next-action':'fixture'}, {cookie:'__prerender_bypass=fixture'}]) {
      const live = await mf.dispatchFetch(origin+'/map', {headers:{accept:'text/html',...headers}});
      expect(live.headers.get('x-public-prepared')).toBe(null); expect(await live.text()).toBe('Live authorized interface');
      expect(live.headers.get('set-cookie')).toContain('private=fixture');
    }
    for (const headers of [{accept:'*/*'}, {accept:'text/html','sec-fetch-dest':'empty'}, {accept:'text/html',purpose:'prefetch'}]) {
      const live=await mf.dispatchFetch(origin+'/map',{headers});
      expect(await live.text()).toBe('Live authorized interface');expect(live.headers.get('x-public-prepared')).toBe(null);
    }
    const baseline = sourceReads, builds = nativeCalls;
    await mf.purgeCache();
    await mf.unsafeEvictDurableObject('native-fixture', 'PropertyPublication', { name: id, webSockets: 'hibernate' });
    for (const path of ['/map', asset.path, '/public/ui/current.json', '/public/ui/media/' + media.hash, '/api/manifest.json']) {
      const response = await mf.dispatchFetch(origin + path, { headers: { accept: 'text/html' } }); expect(response.status).toBe(200);
    }
    expect(sourceReads).toBe(baseline); expect(nativeCalls).toBe(builds);
    const liveBeforeEvictedVisits = liveCalls;
    for (const cookie of publicCookies) {
      const page = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html', cookie } });
      expect(page.status).toBe(200); expect(page.headers.get('x-public-prepared')).toBe('native');
    }
    expect(sourceReads).toBe(baseline); expect(nativeCalls).toBe(builds); expect(liveCalls).toBe(liveBeforeEvictedVisits);
    const unavailable=await mf.dispatchFetch(origin+'/public/ui/media/unavailable');
    expect(unavailable.status).toBe(410);expect(unavailable.headers.has('set-cookie')).toBe(false);
    expect((await mf.dispatchFetch(origin+'/public/ui/media/invalid')).status).toBe(404);
    expect(sourceReads).toBe(baseline);expect(nativeCalls).toBe(builds);
    expect((await mf.dispatchFetch(origin + asset.path)).headers.get('cache-control')).toContain('immutable');
    expect((await mf.dispatchFetch(origin + '/public/ui/current.json')).headers.get('cache-control')).toContain('no-store');
    let nonce = crypto.randomUUID();
    const fence = (action: string) => admin('/_edge/fence', { method: 'POST', headers: { 'x-fence-action': action, 'x-fence-nonce': nonce } });
    expect((await fence('begin')).status).toBe(204); expect((await mf.dispatchFetch(origin + '/public/ui/media/' + media.hash)).status).toBe(503);
    const pending=await mf.dispatchFetch(origin+'/map',{headers:{accept:'text/html'}});
    expect(pending.status).toBe(503);expect(pending.headers.get('x-public-revision')).toBe('1');
    const liveBeforePending = liveCalls;
    for (const cookie of publicCookies) {
      const page = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html', cookie } });
      expect(page.status).toBe(503); expect(await page.text()).toContain('An update is being published');
    }
    expect(liveCalls).toBe(liveBeforePending);
    revision++; includeMedia = false; expect((await fence('end')).status).toBe(204);
    await eventually(async () => (await current())?.revision === '2');
    expect((await mf.dispatchFetch(origin + '/public/ui/media/' + media.hash)).status).toBe(410);
    expect(await (await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html' } })).text()).toContain('Original UI 2');
    // The immutable code path cannot be reassigned to different bytes.
    const changed = { ...asset, hash: media.hash, type: 'application/javascript', bytes: image.length };
    expect((await admin('/_edge/native/static', { method: 'POST', body: JSON.stringify([changed]) })).status).toBe(409);
    nonce = crypto.randomUUID();
    expect((await fence('begin')).status).toBe(204); revision++; publiclyEligible = false; expect((await fence('end')).status).toBe(204);
    await eventually(async () => {
      const denied = await mf.dispatchFetch(origin + '/public/ui/current.json');
      return denied.status === 404 && denied.headers.get('x-public-revision') === '3';
    });
    const liveBeforeWithdrawal = liveCalls;
    for (const cookie of ['audit_marker=1', 'sb-fairbanks-compat-production-89400879355-auth-token=foreign']) {
      const page = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html', cookie } });
      expect(page.status).toBe(404); expect(page.headers.get('x-public-prepared')).toBe(null);
    }
    for (const path of ['/public/ui/current.json', '/public/ui/document?path=%2Fmap', '/public/site/document', '/public/ui/media/' + media.hash]) {
      const denied = await mf.dispatchFetch(origin + path, { headers: { accept: 'text/html', cookie: accountCookie + '=member-session' } });
      expect(denied.status).toBe(404); expect(denied.headers.get('x-public-prepared')).toBe(null);
    }
    expect(liveCalls).toBe(liveBeforeWithdrawal);
    const member = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html', cookie: accountCookie + '=member-session' } });
    expect(member.status).toBe(200); expect(await member.text()).toBe('Live authorized interface');
    expect(member.headers.get('x-public-prepared')).toBe(null); expect(member.headers.get('cache-control')).toBe('private, no-store');
    for (const value of ['expired-session', 'forged-session']) {
      const denied = await mf.dispatchFetch(origin + '/map', { headers: { accept: 'text/html', cookie: accountCookie + '=' + value } });
      expect(denied.status).toBe(403); expect(await denied.text()).toBe('Public page unavailable');
      expect(denied.headers.get('x-public-prepared')).toBe(null); expect(denied.headers.get('cache-control')).toBe('private, no-store');
    }
  } finally { await mf.dispose(); }
}, 30_000);
