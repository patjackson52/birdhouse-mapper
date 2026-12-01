// Hosted original-interface regression. Session inputs and raw observations stay
// on the encrypted operator volume; stdout contains only aggregate measurements.
import { chromium, devices } from '@playwright/test';
import ts from 'typescript';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
process.umask(0o077);
const target = process.env.PUBLIC_ACCOUNT_LOAD_TARGET;
if (!['b', 'production'].includes(target)) throw Error('Exact target required');
const host = target === 'b' ? 'fairbanks-eagle-update-cache.patjackson52.workers.dev' : 'www.fairbankseagle.org';
const origin = 'https://' + host;
const api = 'https://fairbanks-compat-' + (target === 'b' ? 'cache' : 'production') + '-89400879355.us-east1.run.app';
const statePath = process.env.PUBLIC_ACCOUNT_LOAD_STATE;
const output = resolve(process.env.PUBLIC_ACCOUNT_LOAD_OUTPUT ?? '');
if (!output.startsWith('/Volumes/FairbanksMigration/')) throw Error('Private output required');
const label = process.env.PUBLIC_ACCOUNT_LOAD_CASE ?? 'anonymous';
if (!['anonymous', 'setup', 'harmless', 'expired', 'member', 'viewer', 'nonmember'].includes(label)) throw Error('Invalid case');
let cookies = [];
if (statePath) {
  if (!resolve(statePath).startsWith('/Volumes/FairbanksMigration/') || (await stat(statePath)).mode & 0o077) throw Error('Private session input required');
  cookies = JSON.parse(await readFile(statePath, 'utf8')).cookies;
  if (!cookies.length || cookies.some(c => c.domain !== host || c.path !== '/' || c.secure !== true)) throw Error('Wrong cookie scope');
} else if (label === 'setup' || label === 'harmless') {
  cookies = [{ name: label === 'setup' ? 'setup_done' : 'audit_marker', value: label === 'setup' ? 'true' : '1', domain: host, path: '/', secure: true, sameSite: 'Lax' }];
} else if (label !== 'anonymous') throw Error('Session fixture required');
const mobile = process.env.PUBLIC_ACCOUNT_LOAD_MOBILE === 'true';
const gateAuth = process.env.PUBLIC_ACCOUNT_LOAD_GATE_AUTH === 'true';
const paths = process.env.PUBLIC_ACCOUNT_LOAD_ROUTE ? [process.env.PUBLIC_ACCOUNT_LOAD_ROUTE] : ['/', '/map'];
if (paths.some(p => !['/', '/map'].includes(p))) throw Error('Public route required');
const sampler = ts.transpileModule(await readFile('scripts/performance/browser-sampler.ts', 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const path of paths) {
    const context = await browser.newContext(mobile ? { ...devices['Pixel 7'], viewport: { width: 393, height: 851 } } : { viewport: { width: 1150, height: 850 } });
    await context.addCookies(cookies);
    await context.addInitScript({ content: 'window.__perfSettings=' + JSON.stringify({ expected: 7, member: '', headline: 'main h1,h1', nav: 'a[href="/map"],a[href^="/map?"]', visual: 'main [style*="background-image"],main section[class*="hero"] img,main img[fetchpriority="high"]', visualCriterion: 'lcp-paint-v1' }) + ';' + sampler });
    await context.addInitScript(() => {
      window.__accountLoad = { opens: [], current: null, currentAt: null };
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function(name, ...args) { window.__accountLoad.opens.push(name); return open.call(this, name, ...args); };
      const original = window.fetch;
      window.fetch = function(input, init) {
        const response = original.call(this, input, init);
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        if (url.origin === location.origin && url.pathname === '/public/ui/current.json') void response.then(async r => {
          if (r.ok && r.headers.get('cache-control')?.includes('no-store')) {
            const value = await r.clone().json();
            if (r.headers.get('x-public-revision') === value.revision) { window.__accountLoad.current = { revision: value.revision, build: value.build }; window.__accountLoad.currentAt = performance.now(); }
          }
        }).catch(() => {});
        return response;
      };
    });
    let release;
    const authGate = new Promise(r => { release = r; });
    if (gateAuth) await context.route(api + '/**', async route => { await authGate; await route.continue(); });
    let documents = 0, apiRequests = 0, settledAt = 0;
    const pendingApi = new Set(), authFailures = [];
    context.on('request', r => { if (r.isNavigationRequest() && r.frame() === r.frame().page().mainFrame()) documents++; if (new URL(r.url()).origin === api) { apiRequests++; pendingApi.add(r); } });
    const settled = r => { if (pendingApi.delete(r)) settledAt = Date.now(); };
    context.on('requestfinished', settled); context.on('requestfailed', settled);
    context.on('response', r => { if (r.url().startsWith(api + '/auth/v1/') && [400, 401, 403].includes(r.status())) authFailures.push(r.status()); });
    const page = await context.newPage();
    if (mobile) {
      const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1600000 / 8, uploadThroughput: 750000 / 8, connectionType: 'cellular4g' });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    }
    try {
      const response = await page.goto(origin + path, { waitUntil: 'commit', timeout: 45000 });
      if (response?.status() !== 200 || response.headers()['x-public-prepared'] !== 'native') throw Error('Not a prepared document');
      const documentRevision = response.headers()['x-public-revision'];
      await page.waitForFunction(key => Boolean(window.__perfRead?.().marks[key] && window.__accountLoad.current && document.documentElement.dataset.nativePublic === window.__accountLoad.current.build), path === '/' ? 'landing' : 'mapReady', { timeout: 45000 });
      const beforeAuth = await page.evaluate(() => ({ userControls: !!document.querySelector('[aria-label="User menu"]') }));
      if (gateAuth && beforeAuth.userControls) throw Error('Controls before verified auth');
      const measured = await page.evaluate(() => {
        const read = window.__perfRead(), nav = performance.getEntriesByType('navigation')[0];
        return { firstRequestUtc: new Date(performance.timeOrigin).toISOString(), ttfbMs: Math.round(nav.responseStart), marksMs: Object.fromEntries(Object.entries(read.marks).map(([key, value]) => [key, Math.round(value - performance.timeOrigin)])), markerCount: read.markerCount, tileCoverage: read.tileCoverage, current: window.__accountLoad.current, currentAtMs: Math.round(window.__accountLoad.currentAt), nativeBuild: document.documentElement.dataset.nativePublic };
      });
      if (measured.current.revision !== documentRevision) throw Error('Document/current revision changed during sample');
      measured.currentMatchedDocumentReadinessMs = Math.max(measured.currentAtMs, measured.marksMs[path === '/' ? 'landing' : 'mapReady']);
      release();
      if (label === 'member' || label === 'viewer' || label === 'nonmember') await page.getByRole('button', { name: 'User menu' }).first().waitFor({ timeout: 60000 });
      else if (label === 'expired') {
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline && !(authFailures.length && pendingApi.size === 0 && Date.now() - settledAt >= 1500)) await page.waitForTimeout(100);
        if (!(authFailures.length && pendingApi.size === 0 && Date.now() - settledAt >= 1500)) throw Error('Expired auth did not finish with denial');
      } else await page.waitForTimeout(1000);
      const end = await page.evaluate(() => ({ accountDbOpens: window.__accountLoad.opens.filter(name => name === 'birdhousemapper-offline' || name.startsWith('birdhousemapper-account-')).length, userControls: !!document.querySelector('[aria-label="User menu"]') }));
      if (end.accountDbOpens || documents !== 1 || ['anonymous', 'setup', 'harmless'].includes(label) && apiRequests !== 0 || label === 'expired' && end.userControls) throw Error('Public/account isolation regression');
      results.push({ target, label, path, mobile4g: mobile, authHeldUntilPublicReady: gateAuth, ...measured, documentRevision, documents, apiRequests, authDenials: authFailures.length, authRequestsSettled: pendingApi.size === 0, ...end });
    } catch (e) { results.push({ target, label, path, failed: true, error: String(e) }); }
    finally { release(); await context.close(); await writeFile(output, JSON.stringify({ observedAtUtc: new Date().toISOString(), chromium: browser.version(), results })); }
  }
} finally { await browser.close(); }
console.log(JSON.stringify({ target, label, results }));
if (results.some(r => r.failed)) process.exitCode = 1;
