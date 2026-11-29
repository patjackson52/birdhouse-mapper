// @vitest-environment node
import { expect, it } from 'vitest';
import { createServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { view } from '../../../src/lib/public-cache/__tests__/fixture';

it.each([
  ['fairbanks-eagle-update-cache.patjackson52.workers.dev','false'],
  ['www.fairbankseagle.org','true'],
])('reopens native public React documents offline on %s, keeps current authority online-only, and never substitutes denied media', async (host,productionFlag) => {
  const origin = 'https://' + host;
  const repo = fileURLToPath(new URL('../../../', import.meta.url)), dir = await mkdtemp(join(tmpdir(), 'native-public-offline-'));
  const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',key,'-out',cert], { stdio: 'ignore' });
  const spki = createHash('sha256').update(new X509Certificate(await readFile(cert)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  const bundle = async (entry: string | undefined, contents?: string) => (await build({ absWorkingDir: repo, bundle: true, format: 'iife', write: false, jsx: 'automatic',
    tsconfig: join(repo,'tsconfig.json'), define: { 'process.env.NODE_ENV': '"production"', 'self.__SW_MANIFEST':'[]',
      'process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE':JSON.stringify(productionFlag) },
    ...(entry ? { entryPoints:[entry] } : { stdin: { contents: contents!, resolveDir: repo, loader: 'tsx' as const } }) })).outputFiles[0].text;
  const sw = await bundle('src/app/sw.ts');
  const js = await bundle(undefined, `import React from 'react';import {createRoot} from 'react-dom/client';import {PublicCacheProvider,usePublicCache} from './src/lib/public-cache/client';
    function App(){const s=usePublicCache();return <><main>{s.view?.rows.items[0]?.name}</main><p id="state">{s.freshness}</p>{Object.values(s.view?.photoUrls??{}).includes(window.fixtureImage)&&<img alt="Public fixture" src={window.fixtureImage}/>}</>}
    createRoot(document.getElementById('app')).render(<PublicCacheProvider initial={window.fixtureView}><App/></PublicCacheProvider>);`);
  const scriptPath = '/_next/static/chunks/native-offline-fixture.js';
  const image = await readFile(join(repo, 'public/defaults/logos/icon-192.png')), hash = createHash('sha256').update(image).digest('hex');
  const imagePath = '/public/ui/media/' + hash;
  const source = view('42'); source.rows.photos = []; source.photoUrls = {fixture:imagePath};
  let imageStatus = 200, dataStatus = 200, documentStatus = 200, dataReads = 0, documentReads = 0, disconnected = false;
  const html = () => '<!doctype html><html lang="en" data-native-public="native-test-build"><body><div id="app"></div>' +
    '<script>window.fixtureView='+JSON.stringify(source)+';window.fixtureImage='+JSON.stringify(imagePath)+'</script><script src="'+scriptPath+'"></script></body></html>';
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (req,res) => {
    // Chromium's offline emulation does not reliably cover service-worker
    // navigation preloads. Cut the fixture transport too, proving real fallback.
    if (disconnected) { req.socket.destroy(); return; }
    const path = new URL(req.url!,origin).pathname;
    if(path==='/sw.js') { res.writeHead(200,{'content-type':'application/javascript','cache-control':'no-store'}).end(sw); return; }
    if(path===scriptPath) { res.writeHead(200,{'content-type':'application/javascript','cache-control':'public, max-age=31536000, immutable'}).end(js); return; }
    if(path===imagePath) { res.writeHead(imageStatus,{'content-type':'image/png','cache-control':'no-store','x-public-media':'native','x-public-revision':source.revision}).end(imageStatus===200?image:undefined); return; }
    if(path==='/public/ui/current.json') { dataReads++; res.writeHead(dataStatus,{'content-type':'application/json','cache-control':'no-store','x-public-revision':dataStatus===200?source.revision:'44'}).end(dataStatus===200?JSON.stringify(source):undefined); return; }
    if(path==='/'||path==='/map'||path==='/public/ui/document') {
      if(path!=='/public/ui/document')documentReads++;
      if(documentStatus!==200) {res.writeHead(documentStatus,{'content-type':'text/html','cache-control':'no-store','x-public-revision':source.revision}).end('<!doctype html><html><body><p id="pending">Publishing</p></body></html>');return;}
      const body=html();res.writeHead(200,{'content-type':'text/html','cache-control':'private, no-store','x-public-prepared':'native',
        'x-public-revision':source.revision,'x-public-build':source.build,'x-public-document-sha256':createHash('sha256').update(body).digest('hex')}).end(body); return;
    }
    res.writeHead(404,{'cache-control':'no-store'}).end();
  });
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const address = server.address(); if (!address || typeof address==='string') throw Error('Missing fixture port');
  const browser = await chromium.launch({headless:true,args:['--no-proxy-server','--host-resolver-rules=MAP '+host+' 127.0.0.1:'+address.port+', MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--ignore-certificate-errors-spki-list='+spki]});
  const context = await browser.newContext({serviceWorkers:'allow'}); context.setDefaultTimeout(8000);
  try {
    const errors: string[] = [];
    let page = await context.newPage(); page.on('pageerror',error=>errors.push(error.message)); await page.goto(origin+'/map');
    expect(errors).toEqual([]);
    await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.reload(); await expect.poll(()=>page.locator('#state').textContent()).toBe('current');
    await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('img')?.naturalWidth!>0);
    await expect.poll(()=>page.evaluate(async()=>!!(await (await caches.open('fairbanks-public-prepared-v1')).match(location.origin+'/map')))).toBe(true);
    await expect.poll(()=>page.evaluate(async path=>!!(await (await caches.open('fairbanks-native-public-media-v1')).match(path)),imagePath)).toBe(true);
    // An intentionally seeded stale pointer may never replace a network check.
    await page.evaluate(async()=>{await (await caches.open('stale-pointer-fixture')).put('/public/ui/current.json',Response.json({revision:'1'}));});
    const reads = dataReads; const pointer = await page.evaluate(async()=>await (await fetch('/public/ui/current.json',{cache:'no-store'})).json());
    expect(pointer.revision).toBe('42'); expect(dataReads).toBeGreaterThan(reads);
    const beforeOffline = documentReads;
    disconnected = true; await context.setOffline(true); await page.close(); page = await context.newPage();
    await page.goto(origin+'/map'); await expect.poll(()=>page.locator('#state').textContent()).toBe('offline');
    expect(await page.locator('main').textContent()).toBe('Public marker 42');
    await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('img')?.naturalWidth!>0);
    expect(documentReads).toBe(beforeOffline);
    expect(await page.evaluate(async()=>{try{await fetch('/public/ui/current.json',{cache:'no-store'});return false;}catch{return true;}})).toBe(true);
    disconnected = false; await context.setOffline(false); await expect.poll(()=>page.locator('#state').textContent()).toBe('current');
    source.revision='43';source.rows.items[0].name='Public marker 43';source.photoUrls={};imageStatus=410;
    expect(await page.evaluate(async path=>(await fetch(path,{cache:'no-store'})).status,imagePath)).toBe(410);
    await expect.poll(()=>page.evaluate(async path=>!!(await (await caches.open('fairbanks-native-public-media-v1')).match(path)),imagePath)).toBe(false);
    await expect.poll(()=>page.locator('main').textContent()).toBe('Public marker 43');
    await expect.poll(()=>page.evaluate(async()=>(await (await caches.open('fairbanks-public-prepared-v1')).match(location.origin+'/map'))?.headers.get('x-public-revision')),{timeout:6000}).toBe('43');
    disconnected=true;await context.setOffline(true);await page.close();page=await context.newPage();await page.goto(origin+'/map');
    await expect.poll(()=>page.locator('#state').textContent()).toBe('offline');
    expect(await page.locator('main').textContent()).toBe('Public marker 43');expect(await page.locator('img').count()).toBe(0);
    disconnected=false;await context.setOffline(false);await expect.poll(()=>page.locator('#state').textContent()).toBe('current');
    // A neutral document mounts no provider. The service worker itself must
    // remember known pending before an offline navigation could reopen43.
    documentStatus=503;await page.goto(origin+'/map');expect(await page.locator('#pending').textContent()).toBe('Publishing');
    disconnected=true;await context.setOffline(true);await page.close();page=await context.newPage();
    await expect(page.goto(origin+'/map')).rejects.toThrow();expect(await page.locator('main').count()).toBe(0);
    documentStatus=200;disconnected=false;await context.setOffline(false);await page.goto(origin+'/map');
    await expect.poll(()=>page.locator('#state').textContent()).toBe('current');
    dataStatus=410; await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect.poll(()=>page.locator('main').count()).toBe(0);
    await expect.poll(()=>page.evaluate(async()=>!(await caches.keys()).includes('fairbanks-public-prepared-v1'))).toBe(true);
    disconnected = true; await context.setOffline(true);
    expect(await page.evaluate(async path=>{try{await fetch(path,{cache:'no-store'});return false;}catch{return true;}},imagePath)).toBe(true);
  } finally { await context.close(); await browser.close(); await new Promise<void>(done=>server.close(()=>done())); await rm(dir,{recursive:true,force:true}); }
},30_000);
