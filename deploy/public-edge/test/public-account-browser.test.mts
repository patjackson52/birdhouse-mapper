// @vitest-environment node
import { expect, it } from 'vitest';
import { createServer } from 'node:https';
import type { ServerResponse as HttpResponse } from 'node:http';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { view } from '../../../src/lib/public-cache/__tests__/fixture';
import { needsPublicationFence } from '../../compat/gateway.mjs';

declare global {
  interface Window { fixtureAuthEvent: (event: string) => void; fixtureDbOpens: string[] }
}

const actorA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const session = (subject: string) => JSON.stringify({ access_token: 'header.' + Buffer.from(JSON.stringify({ sub: subject })).toString('base64url') + '.fixture' });
type HeldAuth = { subject: string | null; response: HttpResponse };

it.each([
  ['fairbanks-eagle-update-cache.patjackson52.workers.dev', 'false', 'sb-fairbanks-compat-cache-89400879355-auth-token'],
  ['www.fairbankseagle.org', 'true', 'sb-fairbanks-compat-production-89400879355-auth-token'],
])('shows public content before cold account auth on %s and isolates subsequent account transitions', async (host, productionFlag, cookieName) => {
  const origin = 'https://' + host;
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const dir = await mkdtemp(join(tmpdir(), 'public-account-browser-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + host,
    '-addext', 'subjectAltName=DNS:' + host, '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const spki = createHash('sha256').update(new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  // Only the external auth transport is replaced. The actual public/account
  // providers, cookie identity binding, IndexedDB, offline provider and stores run.
  const authTransport = `
    const callbacks = new Set();
    window.fixtureAuthEvent = event => callbacks.forEach(callback => callback(event, null));
    const client = {
      auth: {
        getUser: async () => (await fetch('/fixture/auth', {credentials:'same-origin',cache:'no-store'})).json(),
        getSession: async () => (await fetch('/fixture/session', {credentials:'same-origin',cache:'no-store'})).json(),
        onAuthStateChange: callback => {callbacks.add(callback);return {data:{subscription:{unsubscribe:()=>callbacks.delete(callback)}}};}
      },
      rpc: async (name,args,options) => {
        const method=options?.head?'HEAD':options?.get?'GET':'POST', path='/rest/v1/rpc/'+name;
        const query=method!=='POST'?'?'+new URLSearchParams(args):'';
        return (await fetch(path+query, {method,credentials:'same-origin',cache:'no-store',
          headers:{'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(args)}:{})})).json();
      },
      from: table => {
        const filters = new URLSearchParams({table});
        const read=async()=> (await fetch('/fixture/query?'+filters,{credentials:'same-origin',cache:'no-store'})).json();
        const query = {select:()=>query,eq:(key,value)=>{filters.set(key,value);return query;},
          is:(key,value)=>{filters.set(key,'is.'+String(value));return query;},
          maybeSingle:read,then:(fulfilled,rejected)=>read().then(fulfilled,rejected)};
        return query;
      }
    };
    export function createClient(){return client;}
  `;
  const js = (await build({ absWorkingDir: repo, bundle: true, format: 'iife', write: false, jsx: 'automatic',
    tsconfig: join(repo, 'tsconfig.json'), define: { 'process.env.NODE_ENV': '"production"',
      'process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE': JSON.stringify(productionFlag) },
    plugins: [{ name: 'fixture-auth-transport', setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/supabase\/client$/ }, () => ({ path: 'auth-transport', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: authTransport, loader: 'js' }));
    } }],
    stdin: { resolveDir: repo, loader: 'tsx', contents: `
      import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';
      import {PublicCacheProvider,usePublicCache} from './src/lib/public-cache/client';
      import {usePublicAccount} from './src/lib/public-cache/account';
      import {OfflineProvider,useOfflineStore} from './src/lib/offline/provider';
      function App(){
        const publicState=usePublicCache(),account=usePublicAccount(),offline=useOfflineStore();
        const [names,setNames]=useState('');
        useEffect(()=>{void offline.getItems(window.fixtureView.property.id).then(items=>setNames(items.map(item=>item.name).join(',')));},[offline]);
        return <><main>{names}</main><p id="state">{publicState.freshness}</p>
          <p id="actor">{account?.user?.id??'anonymous'}</p><p id="account-loading">{String(account?.loading??false)}</p>
          <p id="offline">{offline.db.name}:{offline.pendingCount}:{String(offline.isSyncing)}</p>
          {account?.permissions.items.create&&<button id="create">Create as {account.user?.id}</button>}
          {account?.permissions.items.delete&&<button id="delete">Delete as {account.user?.id}</button>}
          <button id="sync" onClick={()=>{void offline.triggerSync();void offline.syncProperty(window.fixtureView.property.id,window.fixtureView.property.org_id);}}>Sync</button>
          <img alt="Published public image" src={window.fixtureImage}/></>;
      }
      createRoot(document.getElementById('app')).render(<PublicCacheProvider initial={window.fixtureView}><OfflineProvider><App/></OfflineProvider></PublicCacheProvider>);
    ` } })).outputFiles[0].text;
  const scriptPath = '/_next/static/chunks/public-account-fixture.js';
  const image = await readFile(join(repo, 'public/defaults/logos/icon-192.png'));
  const imagePath = '/public/ui/media/' + createHash('sha256').update(image).digest('hex');
  const source = view(); source.rows.photos = []; source.photoUrls = { fixture: imagePath };
  const authModes = new Map<string, 'hold' | 'allow'>([[actorA, 'hold'], [actorB, 'hold']]);
  const pending: HeldAuth[] = [], authReads: Array<string | null> = [], queryTables: string[] = [], paths: string[] = [];
  const accountRequests: Array<{ name: string; method: string; fenced: boolean }> = [];
  let documentReads = 0;
  const json = (response: HttpResponse, body: unknown) => response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  const authReply = (held: HeldAuth) => json(held.response, { data: { user: held.subject ? { id: held.subject, email: held.subject + '@fixture.invalid' } : null }, error: null });
  function release(subject: string) {
    authModes.set(subject, 'allow');
    for (let index = pending.length - 1; index >= 0; index--) if (pending[index].subject === subject) authReply(pending.splice(index, 1)[0]);
  }
  function subject(cookie: string | undefined): string | null {
    const pair = cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
    if (!pair) return null;
    try {
      const token = JSON.parse(decodeURIComponent(pair.slice(cookieName.length + 1))).access_token;
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
      return claims.sub === actorA || claims.sub === actorB ? claims.sub : null;
    } catch { return null; }
  }
  const html = () => '<!doctype html><html lang="en" data-native-public="native-test-build"><body><div id="app"></div>' +
    '<script>window.fixtureView=' + JSON.stringify(source) + ';window.fixtureImage=' + JSON.stringify(imagePath) +
    ';window.fixtureDbOpens=[];const fixtureOpen=indexedDB.open.bind(indexedDB);indexedDB.open=(...args)=>{window.fixtureDbOpens.push(args[0]);return fixtureOpen(...args)};</script>' +
    '<script src="' + scriptPath + '"></script></body></html>';
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
    const url = new URL(req.url!, origin), path = url.pathname; paths.push(path);
    if (path === scriptPath) { res.writeHead(200, { 'content-type': 'application/javascript' }).end(js); return; }
    if (path === imagePath) { res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(image); return; }
    if (path === '/public/ui/current.json') { res.setHeader('x-public-revision', source.revision); json(res, source); return; }
    if (path === '/fixture/auth') {
      const actor = subject(req.headers.cookie); authReads.push(actor);
      const held = { subject: actor, response: res };
      if (actor && authModes.get(actor) === 'hold') pending.push(held); else authReply(held);
      return;
    }
    if (path === '/fixture/session') {
      const actor = subject(req.headers.cookie);
      json(res, { data: { session: actor ? { user: { id: actor }, expires_at: Math.floor(Date.now() / 1000) + 3600 } : null }, error: null }); return;
    }
    if (path === '/rest/v1/rpc/check_permission' || path === '/rest/v1/rpc/offline_field_scope') {
      const fenced = needsPublicationFence(req.url, req.method);
      accountRequests.push({ name: path.split('/').at(-1)!, method: req.method!, fenced });
      // Model the real gateway admission before the fake database response.
      // A queried GET RPC would fence/hide the public view on the hosted app.
      if (fenced) { json(res, { data: null, error: { message: 'Unexpected publication fence for account rights' } }); return; }
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const actor = subject(req.headers.cookie);
        const args = JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>;
        if (path === '/rest/v1/rpc/offline_field_scope') {
          // Scope is fresh caller-bound authority consumed in memory. The real
          // prepared offline provider below must still open no IndexedDB store.
          json(res, { data: actor && args.p_property_id === source.property.id
            ? { canSave: true, expiresAt: Date.now() + 3_600_000 } : null, error: null }); return;
        }
        const scoped = actor && args.p_user_id === actor && args.p_property_id === source.property.id;
        const allowed = scoped && args.p_category === 'items' && (args.p_action === 'view' ||
          actor === actorA && args.p_action === 'create' || actor === actorB && args.p_action === 'delete');
        json(res, { data: !!allowed, error: null });
      });
      return;
    }
    if (path === '/fixture/query') {
      const actor = subject(req.headers.cookie), table = url.searchParams.get('table')!; queryTables.push(table);
      if (table === 'users') { json(res, { data: { is_platform_admin: false, deleted_at: null, is_temporary: false, session_expires_at: null }, error: null }); return; }
      if (table === 'org_memberships' && actor === url.searchParams.get('user_id') && url.searchParams.get('org_id') === source.property.org_id) {
        json(res, { data: { roles: { base_role: 'member', permissions: { items: { create: actor === actorA, delete: actor === actorB } } } }, error: null }); return;
      }
      if (table === 'temporary_access_grants' && actor === url.searchParams.get('user_id') && url.searchParams.get('property_id') === 'is.null') {
        json(res, { data: [], error: null }); return;
      }
      json(res, { data: null, error: { message: 'No fresh account authority' } }); return;
    }
    if (path === '/map' || path === '/' || path === '/public/ui/document') {
      if (path !== '/public/ui/document') documentReads++;
      const body = html(); res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'private, no-store', 'x-public-prepared': 'native',
        'x-public-revision': source.revision, 'x-public-build': source.build, 'x-public-document-sha256': createHash('sha256').update(body).digest('hex') }).end(body); return;
    }
    res.writeHead(404, { 'cache-control': 'no-store' }).end();
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address(); if (!address || typeof address === 'string') throw Error('Missing fixture port');
  const browser = await chromium.launch({ headless: true, args: ['--no-proxy-server', '--host-resolver-rules=MAP ' + host + ' 127.0.0.1:' + address.port + ', MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--ignore-certificate-errors-spki-list=' + spki] });
  const context = await browser.newContext(); context.setDefaultTimeout(8000);
  try {
    await context.addCookies([{ name: cookieName, value: encodeURIComponent(session(actorA)), url: origin, secure: true, sameSite: 'Lax' }]);
    const page = await context.newPage(), errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/map');
    await expect.poll(() => authReads.includes(actorA)).toBe(true);
    await expect.poll(() => page.locator('#state').textContent()).toBe('current');
    expect(await page.locator('main').textContent()).toBe('Public marker 42');
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img')!.naturalWidth > 0);
    expect(await page.locator('#actor').textContent()).toBe('anonymous');
    expect(await page.locator('#create,#delete').count()).toBe(0);
    expect(pending.some(request => request.subject === actorA)).toBe(true);
    expect(documentReads).toBe(1); expect(queryTables).toEqual([]);
    // The auth gate models a cold backend without a wall-clock sleep. Public
    // current data and decoded media have completed while it remains unresolved.
    release(actorA);
    await expect.poll(() => accountRequests.length).toBeGreaterThan(0);
    expect(accountRequests.every(request => request.method === 'POST' && !request.fenced)).toBe(true);
    await expect.poll(() => page.locator('#actor').textContent()).toBe(actorA);
    expect(await page.locator('#create').textContent()).toContain(actorA); expect(await page.locator('#delete').count()).toBe(0);
    authModes.set(actorA, 'hold');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => pending.some(request => request.subject === actorA)).toBe(true);
    expect(await page.locator('#create,#delete').count()).toBe(0);
    await context.addCookies([{ name: cookieName, value: encodeURIComponent(session(actorB)), url: origin, secure: true, sameSite: 'Lax' }]);
    await page.evaluate(() => { window.fixtureAuthEvent('SIGNED_IN'); window.dispatchEvent(new Event('focus')); });
    await expect.poll(() => pending.some(request => request.subject === actorB)).toBe(true);
    expect(await page.locator('#create,#delete').count()).toBe(0);
    release(actorB);
    await expect.poll(() => page.locator('#actor').textContent()).toBe(actorB);
    expect(await page.locator('#delete').textContent()).toContain(actorB); expect(await page.locator('#create').count()).toBe(0);
    release(actorA);
    await page.waitForLoadState('networkidle');
    expect(await page.locator('#actor').textContent()).toBe(actorB);
    expect(await page.locator('#create').count()).toBe(0);
    authModes.set(actorB, 'hold');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => pending.some(request => request.subject === actorB)).toBe(true);
    await context.clearCookies();
    await page.evaluate(() => { window.fixtureAuthEvent('SIGNED_OUT'); window.dispatchEvent(new Event('focus')); });
    await expect.poll(() => page.locator('#actor').textContent()).toBe('anonymous');
    release(actorB); await page.waitForLoadState('networkidle');
    expect(await page.locator('#actor').textContent()).toBe('anonymous'); expect(await page.locator('#create,#delete').count()).toBe(0);
    await page.locator('#sync').click();
    expect(await page.locator('#state').textContent()).toBe('current'); expect(await page.locator('main').textContent()).toBe('Public marker 42');
    expect(await page.locator('#offline').textContent()).toBe('birdhousemapper-public-' + source.property.id + ':0:false');
    expect(await page.evaluate(() => window.fixtureDbOpens)).toEqual([]);
    expect(await page.evaluate(async () => (await indexedDB.databases()).map(db => db.name))).toEqual([]);
    expect(queryTables.every(table => ['users', 'org_memberships', 'temporary_access_grants'].includes(table))).toBe(true);
    expect(queryTables).toContain('temporary_access_grants');
    expect(new Set(accountRequests.map(request => request.name))).toEqual(new Set(['offline_field_scope', 'check_permission']));
    expect(accountRequests.every(request => request.method === 'POST' && !request.fenced)).toBe(true);
    expect(paths).not.toContain('/api/offline-capability'); expect(documentReads).toBe(1); expect(errors).toEqual([]);
  } finally {
    for (const held of pending.splice(0)) held.response.destroy();
    await context.close(); await browser.close(); await new Promise<void>(done => server.close(() => done())); await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
