// @vitest-environment node
import { expect, it } from 'vitest';
import { createServer } from 'node:https';
import type { ServerResponse } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { view } from '../../../src/lib/public-cache/__tests__/fixture';
import { needsPublicationFence } from '../../compat/gateway.mjs';

const actorA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', actorB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const secondItem = '77777777-7777-4777-8777-777777777777', updateType = '88888888-8888-4888-8888-888888888888';
const token = (subject: string, role = 'authenticated') => Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url') + '.' +
  Buffer.from(JSON.stringify({ sub: subject, role, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.fixture';
const session = (subject: string) => 'base64-' + Buffer.from(JSON.stringify({ access_token: token(subject), refresh_token: 'fixture-refresh-' + subject,
  expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer',
  user: { id: subject, email: subject + '@fixture.invalid', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-28T12:00:00Z' } })).toString('base64url');
type Held = { key: string; response: ServerResponse; body: unknown; image: boolean };

declare global {
  interface Window {
    fixtureDetailDbOpens: string[];
    fixtureDetailView: ReturnType<typeof view>;
    fixtureDetailCurrent: ReturnType<typeof view>;
    fixtureDetailNullInitial: () => void;
    __fieldmapperPublicPhotos?: Record<string, string>;
  }
}

it.each([
  ['fairbanks-eagle-update-cache.patjackson52.workers.dev', 'fairbanks-compat-cache-89400879355.us-east1.run.app', 'false'],
  ['www.fairbankseagle.org', 'fairbanks-compat-production-89400879355.us-east1.run.app', 'true'],
])('loads selected signed detail separately from public data on %s and invalidates every former actor/selection', async (host, apiHost, productionFlag) => {
  const origin = 'https://' + host, apiOrigin = 'https://' + apiHost, cookieName = 'sb-' + apiHost.split('.')[0] + '-auth-token';
  const repo = fileURLToPath(new URL('../../../', import.meta.url)), dir = await mkdtemp(join(tmpdir(), 'public-detail-browser-'));
  const keyFile = join(dir, 'key.pem'), certFile = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + host,
    '-addext', 'subjectAltName=DNS:' + host + ',DNS:' + apiHost, '-keyout', keyFile, '-out', certFile], { stdio: 'ignore' });
  const spki = createHash('sha256').update(new X509Certificate(await readFile(certFile)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const js = (await build({ absWorkingDir: repo, bundle: true, format: 'iife', write: false, jsx: 'automatic', tsconfig: join(repo, 'tsconfig.json'),
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(apiOrigin),
      'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(token('fixture-anon', 'anon')),
      'process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE': JSON.stringify(productionFlag) },
    stdin: { resolveDir: repo, loader: 'tsx', contents: `
      import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
      import {PublicCacheProvider,usePublicCache} from './src/lib/public-cache/client';
      import {usePublicAccount} from './src/lib/public-cache/account';
      import {OfflineProvider} from './src/lib/offline/provider';
      import {useSelectedAccountDetail} from './src/lib/public-cache/selected-detail';
      import {SelectedDetailMediaProvider} from './src/lib/public-cache/detail-media';
      import PhotoViewer from './src/components/ui/PhotoViewer';
      import {UndoToast} from './src/components/delete/UndoToast';
      import {deletePreparedUpdate,undoPreparedUpdate} from './src/lib/delete-updates/prepared-commands';
      function App(){
        const state=usePublicCache(),account=usePublicAccount(),[selected,setSelected]=useState(null);
        const [undo,setUndo]=useState(null),[undone,setUndone]=useState(false);
        const [mountKey]=useState(()=>crypto.randomUUID());
        window.fixtureDetailCurrent=state.view;
        const publicItem=selected?{...state.view.rows.items.find(item=>item.id===selected),item_type:state.view.rows.item_types[0],
          updates:[],photos:[],custom_fields:[],entities:[],stats:{updatesCount:0,speciesCount:0,contributorsCount:0}}:null;
        const detail=useSelectedAccountDetail(publicItem);
        return <><main>{state.view.rows.items[0].name}</main><p id="state">{state.freshness}</p><p id="actor">{account?.user?.id??'anonymous'}</p>
          <p id="public-count">{state.view.rows.item_updates.length}</p><img alt="Public map image" src={window.fixtureDetailImage}/>
          <button id="select-first" onClick={()=>setSelected(state.view.rows.items[0].id)}>First marker</button>
          <button id="select-second" onClick={()=>setSelected(state.view.rows.items[1].id)}>Second marker</button>
          <button id="close-detail" onClick={()=>setSelected(null)}>Close detail</button>
          <p id="mount-key">{mountKey}</p><p id="prepared">{String(state.prepared)}</p>
          <button id="prepare-undo" onClick={async()=>{const updateId='99999999-9999-4999-8999-999999999999',expectedActorId=account.user.id;
            const result=await deletePreparedUpdate(updateId,expectedActorId);
            if('undoToken' in result)setUndo({...result,updateId,expectedActorId,update:null});}}>Delete through JSON</button>
          <UndoToast pending={undo} onUndo={()=>{void undoPreparedUpdate({updateId:undo.updateId,expectedActorId:undo.expectedActorId,undoToken:undo.undoToken}).then(result=>{
            if('success' in result){setUndo(null);setUndone(true);}});}} onExpire={()=>setUndo(null)}/><p id="undo-result">{undone?'undone':''}</p>
          <p id="detail-loading">{String(detail.loading)}</p><p id="detail-error">{detail.error??''}</p>
          <p id="selected">{detail.item?.id??''}</p><div id="history">{detail.item?.updates.map(update=><p key={update.id}>{update.content}</p>)}</div>
          <div id="private-photos"><SelectedDetailMediaProvider media={detail.media}><PhotoViewer photos={detail.item?.photos??[]}/></SelectedDetailMediaProvider></div>
        </>;
      }
      const root=createRoot(document.getElementById('app'));
      function render(initial){root.render(<PublicCacheProvider initial={initial}><OfflineProvider><App/></OfflineProvider></PublicCacheProvider>);}
      window.fixtureDetailNullInitial=()=>render(null);render(window.fixtureDetailView);
    ` } })).outputFiles[0].text;
  const source = view(); source.rows.item_updates = []; source.rows.photos = [];
  source.rows.items.push({ ...source.rows.items[0], id: secondItem, name: 'Second public marker' });
  const image = await readFile(join(repo, 'public/defaults/logos/icon-192.png')), imagePath = '/public/ui/media/' + createHash('sha256').update(image).digest('hex');
  source.photoUrls = { fixture: imagePath };
  const initialPublic = JSON.stringify(source), initialAliases = JSON.stringify(source.photoUrls);
  const dataHeld = new Set<string>(), imageHeld = new Set<string>(), pending: Held[] = [], requests: Array<{ path: string; actor: string | null }> = [];
  const rpcRequests: Array<{ name: string; method: string; fenced: boolean }> = [];
  const commands: Array<{ path: string; method: string | undefined; type: string | undefined; origin: string | undefined; cookie: boolean; action: boolean; rsc: boolean; actor: unknown }> = [];
  let scopeExpiresAt = Date.now() + 3_600_000, documentReads = 0, currentStatus = 200;
  const actorLabel = (actor: string) => actor === actorA ? 'A' : 'B';
  const history = (actor: string, item: string) => 'PRIVATE RLS HISTORY ' + actorLabel(actor) + ' ' + item;
  const heldKey = (actor: string, item: string) => actor + ':' + item;
  const json = (res: ServerResponse, body: unknown) => {
    if (!res.headersSent) res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  function deliver(held: Held) {
    if (held.response.destroyed) return;
    if (held.image) held.response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(image);
    else json(held.response, held.body);
  }
  function release(key: string, images = false) {
    (images ? imageHeld : dataHeld).delete(key);
    for (let index = pending.length - 1; index >= 0; index--) if (pending[index].key === key && pending[index].image === images) deliver(pending.splice(index, 1)[0]);
  }
  function subject(header: string | undefined): string | null {
    try { const claims = JSON.parse(Buffer.from(header?.replace(/^Bearer /, '').split('.')[1] ?? '', 'base64url').toString());
      return claims.sub === actorA || claims.sub === actorB ? claims.sub : null; } catch { return null; }
  }
  const filter = (value: string | null) => value?.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/)?.[0] ?? null;
  const html = () => '<!doctype html><html lang="en" data-native-public="' + source.build + '"><head><meta charset="utf-8"></head><body><div id="app"></div><script>window.fixtureDetailView=' + initialPublic +
    ';window.fixtureDetailImage=' + JSON.stringify(imagePath) + ';window.fixtureDetailDbOpens=[];const fixtureOpen=indexedDB.open.bind(indexedDB);' +
    'indexedDB.open=(...args)=>{window.fixtureDetailDbOpens.push(args[0]);return fixtureOpen(...args)};</script><script src="/_next/static/chunks/detail-fixture.js"></script></body></html>';
  const server = createServer({ key: await readFile(keyFile), cert: await readFile(certFile) }, (req, res) => {
    res.setHeader('access-control-allow-origin', origin); res.setHeader('access-control-allow-headers', 'authorization,apikey,x-client-info,content-type,accept-profile,content-profile,prefer,range,cache-control,x-supabase-api-version');
    res.setHeader('access-control-allow-methods', 'GET,HEAD,POST,OPTIONS'); res.setHeader('access-control-allow-credentials', 'true');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const url = new URL(req.url!, origin), path = url.pathname, actor = subject(req.headers.authorization); requests.push({ path, actor });
    if (path === '/_next/static/chunks/detail-fixture.js') { res.writeHead(200, { 'content-type': 'application/javascript' }).end(js); return; }
    if (path === '/public/ui/current.json') {
      res.setHeader('x-public-revision', source.revision);
      if (currentStatus !== 200) { res.writeHead(currentStatus, { 'cache-control': 'no-store' }).end(); return; }
      json(res, source); return;
    }
    if (path === imagePath) { res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(image); return; }
    if (path === '/map' || path === '/public/ui/document') {
      if (path === '/map') documentReads++;
      const body = html(); res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'private, no-store', 'x-public-prepared': 'native',
        'x-public-revision': source.revision, 'x-public-build': source.build, 'x-public-document-sha256': createHash('sha256').update(body).digest('hex') }).end(body); return;
    }
    if (path === '/auth/v1/user') { if (!actor) { res.writeHead(401).end(); return; }
      json(res, { id: actor, email: actor + '@fixture.invalid', aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-11-28T12:00:00Z' }); return; }
    if (path === '/api/item-updates/delete' || path === '/api/item-updates/undo') {
      const chunks: Buffer[] = []; req.on('data', (chunk: Buffer) => chunks.push(chunk)); req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
        commands.push({ path, method: req.method, type: req.headers['content-type'], origin: req.headers.origin,
          cookie: !!req.headers.cookie, action: !!req.headers['next-action'], rsc: !!req.headers.rsc, actor: body.expectedActorId });
        // A harmless cookie change exercises the real account recheck without
        // turning JSON into a Next action/Flight response or changing document mode.
        res.setHeader('set-cookie', 'fixture_auth_refresh=' + commands.length + '; Path=/; Secure; SameSite=Lax');
        json(res, path.endsWith('/delete') ? { undoToken: 'fixture-undo-token', expiresAtMs: Date.now() + 8000, deletedAt: new Date().toISOString() } : { success: true });
      }); return;
    }
    if (path.startsWith('/rest/v1/rpc/')) {
      const name = path.split('/').at(-1)!, fenced = needsPublicationFence(req.url, req.method); rpcRequests.push({ name, method: req.method!, fenced });
      if (fenced || !actor) { res.writeHead(403).end(); return; }
      const chunks: Buffer[] = []; req.on('data', (chunk: Buffer) => chunks.push(chunk)); req.on('end', () => {
        const args = JSON.parse(Buffer.concat(chunks).toString() || '{}') as Record<string, unknown>;
        if (name === 'offline_field_scope') { json(res, args.p_property_id === source.property.id ? { canSave: true, expiresAt: scopeExpiresAt } : null); return; }
        if (name === 'check_permission') { json(res, args.p_user_id === actor && args.p_property_id === source.property.id); return; }
        if (name === 'get_author_cards') { json(res, []); return; }
        res.writeHead(404).end();
      }); return;
    }
    if (path.startsWith('/storage/v1/object/')) {
      const parts = path.split('/'), objectActor = parts.at(-2), item = parts.at(-1)?.replace(/\.png$/, '');
      if (!actor || actor !== objectActor || !item) { res.writeHead(403).end(); return; }
      const held: Held = { key: heldKey(actor, item), response: res, body: null, image: true };
      if (imageHeld.has(held.key)) pending.push(held); else deliver(held); return;
    }
    if (path.startsWith('/rest/v1/')) {
      if (!actor) { res.writeHead(403).end(); return; }
      const table = path.slice('/rest/v1/'.length), itemId = filter(url.searchParams.get(table === 'items' ? 'id' : 'item_id')) ?? source.rows.items[0].id;
      const selected = source.rows.items.find(item => item.id === itemId)!;
      const updateId = actor === actorA ? '99999999-9999-4999-8999-999999999999' : 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const rows = table === 'users' ? [{ id: actor, is_platform_admin: false, deleted_at: null, is_temporary: false, session_expires_at: null }] :
        table === 'org_memberships' ? [{ roles: { base_role: 'member' } }] :
        table === 'items' ? [selected] : table === 'item_types' ? source.rows.item_types :
        table === 'item_updates' ? [{ id: updateId, org_id: source.property.org_id, property_id: source.property.id, item_id: itemId, update_type_id: updateType,
          content: history(actor, itemId), update_date: '2026-11-28', created_at: '2026-11-28T12:00:00Z', created_by: actor, anon_name: null, custom_field_values: {} }] :
        table === 'update_types' ? [{ id: updateType, org_id: source.property.org_id, name: 'Signed observation', icon: '📝', is_global: true, item_type_id: null,
          sort_order: 0, min_role_create: null, min_role_edit: null, min_role_delete: null }] :
        table === 'photos' ? [{ id: actor === actorA ? 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' : 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          org_id: source.property.org_id, property_id: source.property.id, item_id: itemId, update_id: updateId, storage_path: 'private/' + actor + '/' + itemId + '.png',
          caption: 'Private photograph ' + actorLabel(actor), is_primary: true, created_at: '2026-11-28T12:00:00Z' }] : [];
      const body = req.headers.accept?.includes('application/vnd.pgrst.object') ? rows[0] ?? null : rows;
      const held: Held = { key: heldKey(actor, itemId), response: res, body, image: false };
      if (table === 'item_updates' && dataHeld.has(held.key)) {
        // Delay the body while exposing the real gateway's no-store policy.
        // Otherwise Chromium serializes another actor's identical URL behind
        // this intentionally held response's unknown HTTP cache eligibility.
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.flushHeaders(); pending.push(held);
      } else json(res, body); return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); if (!address || typeof address === 'string') throw Error('Missing fixture port');
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP ' + host + ' 127.0.0.1:' + address.port + ', MAP ' + apiHost + ' 127.0.0.1:' + address.port + ', MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--ignore-certificate-errors-spki-list=' + spki] });
  const context = await browser.newContext(); context.setDefaultTimeout(8000);
  const setActor = async (page: Page | null, actor: string | null, ctx: BrowserContext = context) => {
    if (actor) await ctx.addCookies([{ name: cookieName, value: session(actor), url: origin, secure: true, sameSite: 'Lax' }]); else await ctx.clearCookies();
    if (page) await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  try {
    await setActor(null, actorA); const page = await context.newPage(), errors: string[] = [], flightRequests: string[] = [];
    page.on('request', request => { if (request.headers().rsc || request.headers()['next-action'] || request.headers()['next-router-prefetch']) flightRequests.push(new URL(request.url()).pathname); });
    page.on('pageerror', error => errors.push(error.message)); await page.goto(origin + '/map');
    await expect.poll(() => page.locator('#state').textContent()).toBe('current');
    await expect.poll(() => page.locator('#actor').textContent(), { timeout: 8000 }).toBe(actorA);
    expect(await page.locator('#public-count').textContent()).toBe('0'); expect(await page.locator('main').textContent()).toBe('Public marker 42');
    expect(requests.some(request => request.path === '/rest/v1/item_updates')).toBe(false);
    dataHeld.add(heldKey(actorA, source.rows.items[0].id)); await page.locator('#select-first').click();
    await expect.poll(() => pending.some(held => !held.image && held.key === heldKey(actorA, source.rows.items[0].id))).toBe(true);
    expect(await page.locator('#history').textContent()).toBe(''); expect(await page.locator('main').isVisible()).toBe(true);
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="Public map image"]')!.naturalWidth > 0);
    release(heldKey(actorA, source.rows.items[0].id));
    await expect.poll(() => page.locator('#history').textContent()).toBe(history(actorA, source.rows.items[0].id));
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#private-photos img')?.naturalWidth! > 0);
    const firstImage = await page.locator('#private-photos img').getAttribute('src');
    expect(firstImage).toMatch(/^blob:/);
    dataHeld.add(heldKey(actorA, secondItem)); await page.locator('#select-second').click();
    await expect.poll(() => pending.some(held => !held.image && held.key === heldKey(actorA, secondItem))).toBe(true);
    expect(await page.locator('#history').textContent()).toBe('');
    expect(await page.evaluate(async url => { try { await fetch(url!); return false; } catch { return true; } }, firstImage)).toBe(true);
    imageHeld.add(heldKey(actorA, source.rows.items[0].id)); await page.locator('#select-first').click();
    await expect.poll(() => page.locator('#history').textContent()).toBe(history(actorA, source.rows.items[0].id));
    await expect.poll(() => pending.some(held => held.image && held.key === heldKey(actorA, source.rows.items[0].id))).toBe(true);
    release(heldKey(actorA, secondItem));
    expect(await page.locator('#history').textContent()).toBe(history(actorA, source.rows.items[0].id));
    dataHeld.add(heldKey(actorA, secondItem)); await page.locator('#select-second').click();
    await expect.poll(() => pending.some(held => !held.image && held.key === heldKey(actorA, secondItem))).toBe(true);
    imageHeld.add(heldKey(actorB, secondItem)); await setActor(page, actorB);
    await expect.poll(() => page.locator('#history').textContent(), { timeout: 8000 }).toBe(history(actorB, secondItem));
    await expect.poll(() => pending.some(held => held.image && held.key === heldKey(actorB, secondItem))).toBe(true);
    release(heldKey(actorA, secondItem)); release(heldKey(actorB, secondItem), true);
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#private-photos img')?.naturalWidth! > 0);
    const secondImage = await page.locator('#private-photos img').getAttribute('src');
    release(heldKey(actorA, source.rows.items[0].id), true); await page.waitForLoadState('networkidle');
    expect(await page.locator('#private-photos img').getAttribute('src')).toBe(secondImage);
    expect(await page.locator('#private-photos img').getAttribute('alt')).toBe('Private photograph B');
    expect(await page.locator('#history').textContent()).toBe(history(actorB, secondItem));
    // A real publication fences the detail tree for longer than the Undo
    // window. The actual toast alone overrides inherited CSS visibility.
    const beforeCommandMount = await page.locator('#mount-key').textContent();
    await page.locator('#prepare-undo').click(); await expect.poll(() => commands.length).toBe(1); currentStatus = 503;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => page.locator('#state').textContent()).toBe('pending');
    expect(await page.locator('main').isVisible()).toBe(false);
    expect(await page.locator('#history').evaluate(node => getComputedStyle(node).visibility)).toBe('hidden');
    await expect.poll(() => page.getByRole('button', { name: 'Undo', exact: true }).isVisible()).toBe(true);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => page.locator('#undo-result').textContent()).toBe('undone');
    currentStatus = 200; await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => page.locator('#state').textContent()).toBe('current');
    await expect.poll(() => page.locator('#history').textContent()).toBe(history(actorB, secondItem));
    expect(await page.locator('#mount-key').textContent()).toBe(beforeCommandMount); expect(await page.locator('#prepared').textContent()).toBe('true');
    expect(commands).toEqual(['/api/item-updates/delete', '/api/item-updates/undo'].map(path => ({
      path, method: 'POST', type: 'application/json', origin, cookie: true, action: false, rsc: false, actor: actorB,
    })));
    imageHeld.add(heldKey(actorB, source.rows.items[0].id)); await page.locator('#select-first').click();
    await expect.poll(() => pending.some(held => held.image && held.key === heldKey(actorB, source.rows.items[0].id))).toBe(true);
    await setActor(page, null); await expect.poll(() => page.locator('#history').textContent()).toBe('');
    release(heldKey(actorB, source.rows.items[0].id), true); await page.waitForLoadState('networkidle');
    expect(await page.locator('#private-photos img').count()).toBe(0);
    await setActor(page, actorA); await expect.poll(() => page.locator('#history').textContent()).toBe(history(actorA, source.rows.items[0].id));
    await context.setOffline(true); await expect.poll(() => page.locator('#history').textContent()).toBe('');
    expect(await page.locator('#private-photos img').count()).toBe(0); expect(await page.locator('main').isVisible()).toBe(true);
    scopeExpiresAt = Date.now() + 1600; await context.setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => page.locator('#history').textContent()).toBe(history(actorA, source.rows.items[0].id));
    await expect.poll(() => page.locator('#history').textContent(), { timeout: 6000 }).toBe('');
    expect(await page.locator('#private-photos img').count()).toBe(0);
    const publicState = await page.evaluate(() => ({ initial: JSON.stringify(window.fixtureDetailView), view: JSON.stringify(window.fixtureDetailCurrent), aliases: JSON.stringify(window.__fieldmapperPublicPhotos), opens: window.fixtureDetailDbOpens }));
    expect(publicState.initial).toBe(initialPublic); expect(publicState.view).toBe(initialPublic); expect(publicState.aliases).toBe(initialAliases); expect(publicState.opens).toEqual([]);
    expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).toEqual([]);
    const cacheState = await page.evaluate(async () => {
      const out: Array<{ url: string; body: string }> = [];
      for (const name of await caches.keys()) { const cache = await caches.open(name); for (const request of await cache.keys()) out.push({ url: request.url, body: await (await cache.match(request))!.text() }); }
      return out;
    });
    expect(cacheState.some(entry => entry.url.includes('/storage/') || entry.url.includes('/rest/') || entry.url.includes('/api/item-updates/') || entry.body.includes('PRIVATE RLS HISTORY'))).toBe(false);
    expect(rpcRequests.length).toBeGreaterThan(0); expect(rpcRequests.every(request => request.method === 'POST' && !request.fenced)).toBe(true);
    expect(requests.some(request => request.path.startsWith('/storage/v1/object/') && request.actor === actorA)).toBe(true);
    expect(requests.some(request => request.path.startsWith('/storage/v1/object/') && request.actor === actorB)).toBe(true);
    // A patched null prop on this same document cannot replace the prepared
    // offline branch with an account database or retain live-layout children.
    await page.evaluate(() => window.fixtureDetailNullInitial());
    await expect.poll(() => page.locator('main').count()).toBe(0);
    expect(await page.getByRole('link', { name: 'Reload page' }).getAttribute('href')).toBe(origin + '/map');
    expect(await page.evaluate(() => window.fixtureDetailDbOpens)).toEqual([]);
    expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).toEqual([]);
    expect(flightRequests).toEqual([]); expect(documentReads).toBe(1); expect(errors).toEqual([]);
  } finally {
    for (const held of pending.splice(0)) held.response.destroy();
    await context.close(); await browser.close(); await new Promise<void>(done => server.close(() => done())); await rm(dir, { recursive: true, force: true });
  }
}, 40_000);
