import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createInterface} from 'node:readline/promises';
import {chromium} from '@playwright/test';
const directory=process.argv[2],config=JSON.parse(await readFile(join(directory,'config.json'),'utf8'));
const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
if('https://'+config.host!==origin)throw Error('Target');
const input=createInterface({input:process.stdin,terminal:false}),lines=input[Symbol.asyncIterator]();
const contexts=[],colos=new Set();let browser,phase='launch',oldOriginRequests=0;
const check=(value)=>{if(!value)throw Error('Declared check failed');};
async function gate(name){console.log(JSON.stringify({gate:name}));const line=await lines.next();check(!line.done);return JSON.parse(line.value);}
async function until(checker,timeout=45000){const end=Date.now()+timeout;while(Date.now()<end){if(await checker())return;await new Promise(r=>setTimeout(r,150));}throw Error('Deadline');}
async function context(options={}){
 const c=await browser.newContext({viewport:{width:1200,height:850},...options});contexts.push(c);
 await c.addInitScript(()=>{window.__cacheReview={privateOpens:0,currentModes:[]};
  const open=IDBFactory.prototype.open;IDBFactory.prototype.open=function(name,...args){if(name==='birdhousemapper-offline'||name.startsWith('birdhousemapper-account-'))window.__cacheReview.privateOpens++;return open.call(this,name,...args);};
  const original=window.fetch;window.fetch=function(request,init){const url=new URL(typeof request==='string'?request:request.url,location.href);
   if(url.pathname==='/public/map/current.json')window.__cacheReview.currentModes.push(init?.cache);return original.call(this,request,init);};
 });
 c.on('request',request=>{const u=new URL(request.url());if(/supabase\.co$|fairbankseagle\.org$|fairbanks-eagle-(?:staging|performance)|fairbanks-(?:compat-)?(?:staging|perf)-/i.test(u.hostname))oldOriginRequests++;});
 c.on('response',async response=>{if(new URL(response.url()).origin!==origin)return;try{const value=await response.headerValue('cf-ray'),suffix=value?.split('-').at(-1);if(/^[A-Z]{3}$/.test(suffix??''))colos.add(suffix);}catch{}});
 await c.route('**/*',route=>{const u=new URL(route.request().url());
  if(u.origin===origin||/^(?:[abc]\.)?tile\.openstreetmap\.org$/.test(u.hostname))return route.continue();return route.abort();});
 return c;
}
async function ready(page,name){await until(()=>page.evaluate(({item,name})=>document.documentElement.dataset.publicVerified==='true'&&
 document.querySelectorAll('[data-public-item]').length===8&&(!name||document.querySelector('[data-public-item="'+item+'"]')?.title===name),{item:config.item,name}));}
async function pointer(page){return page.evaluate(async()=>{const r=await fetch('/public/map/current.json',{cache:'no-store',credentials:'omit'});if(!r.ok)throw Error('Current');return r.json();});}
async function popup(page){return page.locator('.leaflet-popup-content a[href*="'+config.item+'"]').count().then(n=>n===1);}
async function settledPopup(page){try{await until(()=>popup(page),1800);return true;}catch{return false;}}
async function inert(c){const page=await c.newPage();const url=origin+'/_edge/cache-acceptance-local-monitor';
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Review storage observer</title>'}));
 await page.goto(url);return page;}
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.REVIEW_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const c=await context(),before=await c.newPage();
 phase='before_client';const oldResponse=await before.goto(origin+'/map',{waitUntil:'domcontentloaded'});check(oldResponse?.status()===200);await ready(before);
 const oldHTML=await oldResponse.text(),oldHeaders=await oldResponse.allHeaders(),oldPointer=await pointer(before);
 const initialName=await before.locator('[data-public-item="'+config.item+'"]').getAttribute('title');
 const oldBodies=await before.evaluate(async p=>Object.fromEntries(await Promise.all([...new Set([p.manifest,...Object.values(p.components)])].map(async hash=>{
  const r=await fetch('/public/map/body/'+hash+'.json',{credentials:'omit'});if(!r.ok)throw Error('Old body');return [hash,await r.text()];}))),oldPointer);
 phase='during_clients';const next=await gate('begin-held');
 const duringContext=await context(),during=await duringContext.newPage(),deepDuring=await duringContext.newPage();
 const dr=await during.goto(origin+'/map',{waitUntil:'domcontentloaded'}),dd=await deepDuring.goto(origin+'/map?item='+config.item,{waitUntil:'domcontentloaded'});
 check(dr?.status()===503&&dd?.status()===503);
 check(await during.locator('[data-public-item]').count()===0);
 await gate('finish-held');
 await ready(before,next.name);await ready(during,next.name);await ready(deepDuring,next.name);
 const duringDeepPopup=await settledPopup(deepDuring);
 phase='after_direct_deep_link';const afterContext=await context(),after=await afterContext.newPage();
 const ar=await after.goto(origin+'/map?item='+config.item,{waitUntil:'domcontentloaded'});check(ar?.status()===200);await ready(after,next.name);
 const afterDeepPopup=await settledPopup(after);
 phase='viewport_popup';await before.bringToFront();
 await before.locator('.leaflet-control-zoom-in').click();
 const box=await before.locator('#public-map').boundingBox();check(box);
 await before.mouse.move(box.x+box.width*.3,box.y+box.height*.7);await before.mouse.down();await before.mouse.move(box.x+box.width*.3+42,box.y+box.height*.7+24,{steps:10});await before.mouse.up();
 await before.locator('[data-public-item="'+config.item+'"]').focus();await before.keyboard.press('Enter');await until(()=>popup(before));
 await new Promise(r=>setTimeout(r,350));
 const view=await before.locator('#public-map').evaluate(node=>({lat:node.dataset.publicCenterLatitude,lng:node.dataset.publicCenterLongitude,zoom:node.dataset.publicZoom}));
 await before.evaluate(()=>{window.__cacheLayerNodes=[...document.querySelectorAll('.leaflet-overlay-pane path')];});
 const geometryURL=origin+'/public/map/body/'+oldPointer.components.geometry+'.json';let geometryRequests=0;
 const watch=request=>{if(request.url()===geometryURL)geometryRequests++;};c.on('request',watch);
 const changed=await gate('viewport-edit');await ready(before,changed.name);await until(()=>popup(before));
 await new Promise(r=>setTimeout(r,350));c.off('request',watch);
 const newView=await before.locator('#public-map').evaluate(node=>({lat:node.dataset.publicCenterLatitude,lng:node.dataset.publicCenterLongitude,zoom:node.dataset.publicZoom}));
 check(JSON.stringify(view)===JSON.stringify(newView));
 check(await before.locator('.leaflet-popup-content strong').textContent()===changed.name);
 check((await pointer(before)).components.geometry===oldPointer.components.geometry);
 check(geometryRequests===0&&await before.evaluate(()=>window.__cacheLayerNodes.length>0&&window.__cacheLayerNodes.every(n=>n.isConnected)));
 phase='installed_sw_stale_cache';const staleContext=await context(),monitor=await inert(staleContext),installed=await staleContext.newPage();
 await installed.goto(origin+'/map',{waitUntil:'domcontentloaded'});await ready(installed,changed.name);
 await until(()=>installed.evaluate(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js'));
 await monitor.evaluate(async ({oldPointer,oldHTML,oldBodies,item,name})=>{
  const cache=await caches.open('review-stale-public-v1');
  await cache.put('/public/map/current.json',new Response(JSON.stringify(oldPointer),{headers:{'content-type':'application/json','cache-control':'public,max-age=3600'}}));
  for(const [hash,text]of Object.entries(oldBodies))await cache.put('/public/map/body/'+hash+'.json',new Response(text,{headers:{'content-type':'application/json','cache-control':'public,max-age=31536000,immutable'}}));
  await(await caches.open('fairbanks-public-prepared-v1')).put('/map',new Response(oldHTML,{headers:{'content-type':'text/html','x-public-prepared':'1','x-public-revision':oldPointer.revision}}));
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('birdhousemapper-offline',1);r.onupgradeneeded=()=>r.result.createObjectStore('items',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
  try{const tx=db.transaction('items','readwrite');tx.objectStore('items').put({id:item,name,_synced_at:new Date().toISOString()});await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=reject;});}finally{db.close();}
 },{oldPointer,oldHTML,oldBodies,item:config.item,name:initialName});
 const recovered=await staleContext.newPage();await recovered.goto(origin+'/map',{waitUntil:'domcontentloaded'});await ready(recovered,changed.name);
 const current=await pointer(recovered);check(BigInt(current.revision)>BigInt(oldPointer.revision));
 check(await recovered.evaluate(()=>window.__cacheReview.privateOpens===0&&window.__cacheReview.currentModes.length>0&&window.__cacheReview.currentModes.every(mode=>mode==='no-store')));
 check(await monitor.evaluate(async revision=>{const r=await(await caches.open('review-stale-public-v1')).match('/public/map/current.json');return(await r.json()).revision===revision;},oldPointer.revision));
 phase='old_real_html_bootstrap';const htmlContext=await context({serviceWorkers:'block'}),oldPage=await htmlContext.newPage();let replaced=false;
 await oldPage.route(origin+'/map',async route=>{if(!replaced&&route.request().isNavigationRequest()){
  replaced=true;const headers={...oldHeaders};for(const h of ['content-length','content-encoding','transfer-encoding','set-cookie'])delete headers[h];
  return route.fulfill({status:200,headers,body:oldHTML});}return route.continue();});
 await oldPage.goto(origin+'/map',{waitUntil:'domcontentloaded'});await ready(oldPage,changed.name);
 check(replaced&&await oldPage.locator('#public-pointer').textContent().then(text=>JSON.parse(text).revision===oldPointer.revision));
 check((await pointer(oldPage)).revision===current.revision);
 check(await oldPage.evaluate(()=>window.__cacheReview.privateOpens===0&&window.__cacheReview.currentModes.every(mode=>mode==='no-store')));
 check(oldOriginRequests===0);
 console.log(JSON.stringify({completed:true,passed:duringDeepPopup&&afterDeepPopup,before_client_caught_up:true,during_neutral_shell_clients:2,during_clients_caught_up:true,
  during_deep_link_popup_preserved:duringDeepPopup,after_direct_deep_link_popup:afterDeepPopup,viewport_and_zoom_preserved:true,popup_selection_and_value_preserved:true,
  unchanged_geometry_requests:geometryRequests,unchanged_geometry_layer_nodes_preserved:true,installed_worker_stale_pointer_html_bodies_ignored:true,
  stale_legacy_idb_ignored:true,anonymous_private_database_opens:0,network_current_no_store:true,previous_downloaded_html_bootstrap_caught_up:true,
  old_html_delivery_synthetic_context_only:true,previous_origin_requests:0,observedColos:[...colos].sort()}));
}catch{console.log(JSON.stringify({failed:phase}));process.exitCode=1;}
finally{await Promise.allSettled(contexts.map(c=>c.close()));await browser?.close();input.close();}
