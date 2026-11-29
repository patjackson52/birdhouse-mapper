// @vitest-environment node
import { it, expect } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { input, id, mediaId } from './fixtures.mjs';
import { assets } from '../dist/manifest.mts';
const root=fileURLToPath(new URL('..',import.meta.url));
const origin='https://fixture.invalid',secret='F'.repeat(40);
const pause=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function eventually(check:()=>Promise<boolean>){for(let i=0;i<100;i++){if(await check())return;await pause(100);}throw Error('Runtime publication did not settle');}
it('recovers durable publication, misses and real hibernating sockets without a read-triggered SQL refresh',async()=>{
 await build({entryPoints:[root+'/src/entry.ts'],bundle:true,format:'esm',platform:'browser',external:['cloudflare:workers','node:*'],outfile:root+'/dist/test-worker.mjs'});
 let sourceReads=0,failSource=0,rev=1,encoderCalls=0,encoderRedirects=1,foreignCalls=0;const snapshot=input();
 const pg=(name:string,oid:number,value:string)=>Response.json({fields:[{name,dataTypeID:oid}],rows:[[value]]});
 const mf=new Miniflare(convertV4MiniflareOptions({name:'publication-fixture',unsafeInspectDurableObjects:true,cf:false,modules:true,scriptPath:root+'/dist/test-worker.mjs',compatibilityFlags:['nodejs_compat'],compatibilityDate:'2026-11-28',
  durableObjects:{DIRECTORY:{className:'SiteDirectory',useSQLite:true},PROPERTIES:{className:'PropertyPublication',useSQLite:true}},r2Buckets:['MEDIA'],
  bindings:{PUBLICATION_TESTS_ENABLED:'true',PUBLIC_HOST:'fixture.invalid',CLOUD_RUN_ORIGIN:'https://web-fixture.run.app',COMPAT_API_URL:'https://api-fixture.run.app',PUBLIC_ANON_KEY:'fixture',EDGE_FENCE_SECRET:secret,PAGES_ORIGIN_SECRET:'P'.repeat(40),EDGE_DATABASE_URL:'postgresql://fixture:fixture@fixture.neon.tech/test'},
  serviceBindings:{ASSETS:async(req:Request)=>{const path=new URL(req.url).pathname;return Object.values(assets).includes(path as never)?new Response(readFileSync(root+'/dist/static'+path),{headers:{'content-type':path.endsWith('.js')?'text/javascript':'text/css'}}):new Response(null,{status:404});}},
  outboundService:async(req:Request)=>{
   if(new URL(req.url).origin==='https://web-fixture.run.app'){
    encoderCalls++;
    if(encoderRedirects-->0)return new Response(null,{status:302,headers:{location:'https://unapproved.invalid/encoder'}});
    // Reaching this actual outbound handler proves Request construction succeeded.
    const bytes=Buffer.from('UklGRjIAAABXRUJQVlA4ICYAAABQAQCdASoBAAEAAUAmJQBOgCgAAP7tBy+hXrL76bH69Utcm4AAAA==','base64');
    const uploaded=await mf.dispatchFetch(origin+'/_edge/media/'+mediaId,{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'image/webp'},body:bytes});
    expect(uploaded.status).toBe(204);
    return Response.json({stored:1,skipped:0,failed:0});
   }
   if(!new URL(req.url).hostname.endsWith('.neon.tech')){foreignCalls++;return new Response(null,{status:503});}
   const payload=await req.json() as {query:string};
   if(payload.query.includes('register_intent')||payload.query.includes('close_intents'))return pg('ok',16,'t');
   if(payload.query.includes('capture_publication')){sourceReads++;if(failSource-->0)return new Response(null,{status:503});return pg('publication',3802,JSON.stringify({revision:String(rev),snapshot,geometry:[],redirects:[],openIntents:0}));}
   return new Response(null,{status:503});
  }}));
 const call=(path:string,nonce?:string,action?:string)=>mf.dispatchFetch(origin+path,{method:'POST',headers:{authorization:'Bearer '+secret,...nonce?{'x-fence-nonce':nonce,'x-fence-action':action!}:{}}});
 const current=async()=>{const r=await mf.dispatchFetch(origin+'/public/map/current.json');return r.status===200?r.json() as Promise<{revision:string;manifest:string;components:Record<string,string>;publishedAt:number;readyAt:number}>:null;};
 try{
  expect((await mf.dispatchFetch(origin+'/map')).status).toBe(503);
  expect((await call('/_edge/publish')).status).toBe(200);
  await eventually(async()=>(await current())?.revision==='1');
  const first=(await current())!;expect(first.publishedAt).toBeGreaterThanOrEqual(first.readyAt);
  const beforeReads=sourceReads;
  const pointer=await mf.dispatchFetch(origin+'/public/map/current.json',{headers:{cookie:'private=fixture',authorization:'Bearer private'}});
  expect(pointer.headers.get('cache-control')).toBe('no-store');
  const bodyUrl=origin+'/public/map/body/'+first.components.markers+'.json';
  expect((await mf.dispatchFetch(bodyUrl)).headers.get('cache-control')).toContain('immutable');
  await pause(50);expect((await mf.dispatchFetch(bodyUrl)).headers.get('x-public-body-cache')).toBe('HIT');
  await mf.purgeCache();expect((await mf.dispatchFetch(bodyUrl)).headers.get('x-public-body-cache')).toBe('MISS');
  expect(sourceReads).toBe(beforeReads);
  const response=await mf.dispatchFetch(origin+'/public/map/events?last=0',{headers:{upgrade:'websocket',origin}});expect(response.status).toBe(101);
  const ws=response.webSocket!;ws.accept();const messages:Record<string,unknown>[]=[];ws.addEventListener('message',e=>messages.push(JSON.parse(String(e.data))));
  ws.send(JSON.stringify({type:'check',last:'0'}));await eventually(async()=>messages.some(m=>typeof m.incarnation==='string'));
  const oldIncarnation=messages.find(m=>typeof m.incarnation==='string')!.incarnation;messages.length=0;
  await mf.unsafeEvictDurableObject('publication-fixture','PropertyPublication',{name:id,webSockets:'hibernate'});
  ws.send(JSON.stringify({type:'check',last:'1'}));await eventually(async()=>messages.some(m=>typeof m.incarnation==='string'));
  expect(messages.find(m=>typeof m.incarnation==='string')!.incarnation).not.toBe(oldIncarnation);
  expect((await current())!.revision).toBe('1');expect((await current())!.publishedAt).toBe(first.publishedAt);expect(sourceReads).toBe(beforeReads);
  // A committed source edit plus a missed/failed build remains queued; read
  // traffic never performs source refresh. The alarm alone recovers publication.
  const nonce=crypto.randomUUID();await call('/_edge/fence',nonce,'begin');rev=2;snapshot.markers[0].name='Canonical second';failSource=1;
  await call('/_edge/fence',nonce,'end');
  await eventually(async()=>(await current())?.revision==='2');
  expect((await mf.dispatchFetch(bodyUrl)).status).toBe(410);
  expect((await call('/_edge/fence',nonce,'end')).status).toBe(204);
  // A completed begin cannot reblock publication.
  expect((await call('/_edge/fence',nonce,'begin')).status).toBe(503);expect((await current())!.revision).toBe('2');
  // Fail each durable phase once. The real alarm retries only publication;
  // no current pointer advertises a partially stored body set.
  for(const stage of ['after-commit','body-storage','pointer-update','pointer-ack']){
   expect((await mf.dispatchFetch(origin+'/_edge/publication-test',{method:'POST',headers:{authorization:'Bearer '+secret,'x-publication-test':stage}})).status).toBe(204);
   const ticket=crypto.randomUUID();await call('/_edge/fence',ticket,'begin');rev++;snapshot.markers[0].name='Canonical '+rev;await call('/_edge/fence',ticket,'end');
   await eventually(async()=>(await current())?.revision===String(rev));
   const published=(await current())!;
   for(const hash of [published.manifest,...Object.values(published.components)])expect((await mf.dispatchFetch(origin+'/public/map/body/'+hash+'.json')).status).toBe(200);
  }
  const storage=await mf.unsafeGetDurableObjectStorage('publication-fixture','PropertyPublication',{name:id});
  // Simulate process loss immediately after pointer durability but before its
  // timing witness. Equal-version recovery finalizes metadata, preserving data.
  await storage.exec('UPDATE state SET pointer_ack=NULL WHERE id=1');
  await mf.unsafeEvictDurableObject('publication-fixture','PropertyPublication',{name:id,webSockets:'hibernate'});
  await call('/_edge/publish');await eventually(async()=>!!(await current())?.publishedAt);
  expect((await current())!.revision).toBe(String(rev));
  // Exercise real Worker fetch construction on the previously untested media
  // path. Browser/Node redirect:error is valid; workerd requires manual.
  async function mediaChange(present:boolean){const ticket=crypto.randomUUID();await call('/_edge/fence',ticket,'begin');rev++;snapshot.media=present?[{id:mediaId,contentType:'image/webp'}]:[];snapshot.landing.heroMediaId=present?mediaId:'';await call('/_edge/fence',ticket,'end');await eventually(async()=>(await current())?.revision===String(rev));}
  await mediaChange(true);expect(encoderCalls).toBe(2);expect(foreignCalls).toBe(0);
  expect((await mf.dispatchFetch(origin+'/_edge/asset/'+mediaId)).status).toBe(200);
  await mediaChange(false);
  const mediaBucket=await mf.getR2Bucket('MEDIA');await eventually(async()=>!(await mediaBucket.head('edge-projected/'+mediaId)));
  expect((await mf.dispatchFetch(origin+'/_edge/asset/'+mediaId)).status).toBe(410);
  await mediaChange(true);expect(encoderCalls).toBe(3);expect(foreignCalls).toBe(0);
  expect((await mf.dispatchFetch(origin+'/_edge/asset/'+mediaId)).status).toBe(200);
  ws.close();
  // A genuinely new browser arriving while publication is closed receives a
  // neutral shell and catches up automatically; no reload/manual cache clear.
  const pendingNonce=crypto.randomUUID();await call('/_edge/fence',pendingNonce,'begin');
  const browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP fixture.invalid ~NOTFOUND']});
  try{
   const page=await browser.newPage();
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.host==='tile.openstreetmap.org')return route.abort();
    if(url.host!=='fixture.invalid')return route.abort();
    const result=await mf.dispatchFetch(request.url(),{method:request.method(),headers:request.headers(),...request.postDataBuffer()?{body:request.postDataBuffer()}: {}});
    await route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
   });
   const response=await page.goto(origin+'/map?item='+snapshot.markers[0].id);expect(response!.status()).toBe(503);
   await page.waitForFunction(()=>document.documentElement.dataset.publicState==='updating');
   await call('/_edge/fence',pendingNonce,'end');
   await page.waitForFunction(()=>document.documentElement.dataset.publicVerified==='true');
   expect(await page.locator('.leaflet-marker-icon').count()).toBe(1);
   expect(await page.locator('.leaflet-marker-icon').getAttribute('title')).toBe(snapshot.markers[0].name);
   expect(await page.locator('header').isVisible()).toBe(true);
   await page.waitForFunction(name=>document.querySelectorAll('.leaflet-popup').length===1&&document.querySelector('.leaflet-popup strong')?.textContent===name,snapshot.markers[0].name);
   await page.locator('.leaflet-popup-close-button').click();
   await page.waitForFunction(()=>document.querySelectorAll('.leaflet-popup').length===0);
   const nextNonce=crypto.randomUUID();await call('/_edge/fence',nextNonce,'begin');rev++;snapshot.markers[0].name='After dismissed deep link';await call('/_edge/fence',nextNonce,'end');
   await page.waitForFunction(version=>document.documentElement.dataset.publicVerified==='true'&&document.querySelector<HTMLElement>('#public-map')?.dataset.publicVersion===version,String(rev));
   expect(await page.locator('.leaflet-marker-icon').getAttribute('title')).toBe(snapshot.markers[0].name);
   expect(await page.locator('.leaflet-popup').count()).toBe(0);
  }finally{await browser.close();}

 }finally{await mf.dispose();}
},30000);
