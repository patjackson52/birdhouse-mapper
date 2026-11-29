// Loopback-only real-Chromium proof of authority/data/DOM matching. No hosted traffic.
import http from 'node:http';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {launchPreparedBrowser,PreparedClient,type Probe,type ExpectedMarker} from './prepared-client';
const property='11111111-1111-4111-8111-111111111111';
const canonical=(v:unknown):string=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':
  '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';
const digest=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
async function main() {
  let revision=1,currentRequests=0,mode='correct';
  const markers=Array.from({length:8},(_,i)=>({id:String(i+2).padStart(8,'0')+'-1111-4111-8111-111111111111',name:'Synthetic '+i,
    status:'active',latitude:50+i/1000,longitude:-100,item_type_id:'22222222-2222-4222-8222-222222222222'}));
  const data={property:{id:property,mapAllowed:true,name:'Synthetic property',lat:50,lng:-100,zoom:12},
    landing:{title:'Synthetic headline'},markers,types:[],media:[]};
  let pointer:unknown;
  const publish=()=>{const{mapAllowed,...p}=data.property;
    const values={markers:data.markers,types:data.types,property:p,settings:{mapAllowed},branding:{landing:data.landing},media:data.media,geometry:[],redirects:[]};
    const components=Object.fromEntries(Object.entries(values).map(([k,v])=>[k,digest(v)]));
    const manifest={protocol:1,revision:String(revision),property,components};
    pointer={...manifest,manifest:digest(manifest),binding:{epoch:1,property,sourceRevision:String(revision)}};};publish();
  const server=http.createServer((req,res)=>{
    if(req.url==='/public/map/current.json') {currentRequests++;res.writeHead(200,{'content-type':'application/json','cache-control':'no-store','cf-ray':'synthetic-SJC'});res.end(JSON.stringify(pointer));return;}
    if(req.url==='/tile.svg'){res.writeHead(200,{'content-type':'image/svg+xml','cache-control':'public, max-age=86400, immutable'});res.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300"><rect width="600" height="300" fill="green"/></svg>');return;}
    if(req.url==='/hero.png'){res.writeHead(200,{'content-type':'image/png'});res.end(fs.readFileSync(path.join(__dirname,'fixtures/css-hero.png')));return;}
    if(req.url==='/sw.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});res.end(`let last,stale=false;self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));self.addEventListener('message',event=>{stale=true;event.ports[0]?.postMessage('ack');});self.addEventListener('fetch',event=>{if(new URL(event.request.url).pathname==='/public/map/current.json')event.respondWith(stale&&last?last.clone():fetch(event.request,{cache:'no-store'}).then(response=>{last=response.clone();return response;}));});`);return;}
    if(req.url==='/app.js') {res.writeHead(200,{'content-type':'text/javascript'});res.end(`
      ${mode==='service-worker'?"void navigator.serviceWorker.register('/sw.js');":''}
      window.applyFixture=async()=>{
        const p=await(await fetch('/public/map/current.json',{cache:'no-store'})).json();
        const d=${JSON.stringify(data)};
        const root=document.querySelector('[data-perf-map]');if(root){root.innerHTML='<img class="leaflet-tile-loaded" src="/tile.svg" style="position:absolute;width:100%;height:100%">';
        for(const m of d.markers){const pin=document.createElement('div');pin.className='leaflet-marker-icon leaflet-interactive';
          pin.style.cssText='position:relative;width:30px;height:35px;display:inline-block';pin.title=m.name;
          pin.dataset.publicItem=m.id;pin.dataset.publicLatitude=String(m.latitude);pin.dataset.publicLongitude=String(m.longitude);
          const child=document.createElement('div');child.className='pin '+m.status;pin.append(child);root.append(pin);}
        ${mode==='wrong-dom'?'root.lastElementChild.dataset.publicLatitude="0";':''}}
        document.dispatchEvent(new CustomEvent('public-data',{detail:{pointer:p,data:d,geometry:[]}}));
        document.documentElement.dataset.publicVerified='true';document.documentElement.dataset.publicVersion=p.revision;document.documentElement.dataset.publicBinding=String(p.binding.epoch);
      };void window.applyFixture();`);return;}
    res.writeHead(200,{'content-type':'text/html','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'unsafe-inline'"});
    res.end('<!doctype html><main><h1>'+(req.url==='/'?'Synthetic headline':'Synthetic property')+'</h1><a href="/map">Map</a>'+
      (req.url==='/'?'<div id="hero" style="width:600px;height:300px;background-image:url(/hero.png);background-size:cover"></div>':'<div data-perf-map style="position:relative;width:600px;height:300px"></div>')+'</main><script src="/app.js"></script>');
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert.ok(address&&typeof address==='object');const origin='http://127.0.0.1:'+address.port;
  const browser=await launchPreparedBrowser();let client:PreparedClient|undefined;
  try {
    client=await PreparedClient.create(browser,origin,property,'desktop');await client.goto('/map');
    const expected=()=>({marker:{...markers[7]} as ExpectedMarker,markers:markers.map(m=>({...m})),markerNames:markers.map(m=>m.name)});
    await client.arm(expected());assert.equal((await client.wait(5000)).timedOut,false);
    assert.equal(client.locationColo(),'SJC');assert.equal(currentRequests,1,'observer issued no current request');
    const good=await client.reading();assert.ok(good.visibleAt!==null);assert.equal(await client.receiptMatches('1',good.visibleAt),true);
    assert.equal(await client.receiptMatches('2',good.visibleAt),false);
    // A badge and correct event data cannot excuse a wrong actual Leaflet coordinate.
    await client.page.evaluate(()=>{const pin=document.querySelector<HTMLElement>('.leaflet-marker-icon:last-child');if(pin)pin.dataset.publicLatitude='0';});
    await client.arm(expected());assert.equal((await client.wait(250)).timedOut,true);
    await client.close();client=undefined;
    // A changed authoritative current pointer with an old component payload cannot become ready.
    revision=2;markers[7].status='planned';markers[7].latitude=50.01;publish();
    mode='wrong-dom';client=await PreparedClient.create(browser,origin,property,'desktop');await client.goto('/map');await client.arm(expected());
    assert.equal((await client.wait(500)).timedOut,true);
    await client.close();client=undefined;
    mode='correct';client=await PreparedClient.create(browser,origin,property,'desktop');await client.goto('/map');await client.arm(expected());
    assert.equal((await client.wait(5000)).timedOut,false);
    // New-version/expected-field readiness still fails when required push is absent.
    await client.arm(expected(),false,true);assert.equal((await client.wait(250)).timedOut,true);
    const isolated=JSON.stringify(await client.reading());
    assert.ok(!isolated.includes(property)&&!isolated.includes('Synthetic')&&!isolated.includes(origin));
    console.log('Prepared public authority, payload hashes, actual coordinate/status, receipt, missing-push and aggregate privacy checks passed.');
    await client.close();client=undefined;
    mode='service-worker';client=await PreparedClient.create(browser,origin,property,'desktop');await client.goto('/map');await client.arm(expected());
    assert.equal((await client.wait(5000)).timedOut,false);
    await client.page.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise<void>(resolve=>navigator.serviceWorker.addEventListener('controllerchange',()=>resolve(),{once:true}));});
    await client.page.evaluate('window.applyFixture()');await client.arm(expected());
    assert.equal((await client.wait(5000)).timedOut,false,'SW native no-store response was actually observed');
    const beforeCached=currentRequests;
    await client.page.evaluate(()=>new Promise<void>(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=()=>resolve();navigator.serviceWorker.controller!.postMessage('cache-only',[channel.port2]);}));
    await client.page.evaluate('window.applyFixture()');await client.arm(expected());
    const stale=await client.wait(400);assert.equal(stale.timedOut,true,'a prior matching pointer cannot authorize a new cached-only check');
    assert.equal(stale.reading.checks.currentChecked,false);assert.equal(currentRequests,beforeCached,'observer added no network fetch');
    await client.close();client=undefined;mode='correct';
    console.log('Real service-worker native no-store forwarding passed; same-version cached-only response failed closed.');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prepared-public-fixture-'));
    try {
      const filename=path.join(dir,'config.json');
      fs.writeFileSync(filename,JSON.stringify({target:'fixture',series:'update-cache-final',origin,expectedMarkers:8,
        expectedProperty:property,publicCriterion:'current-fields-v1',visualSelector:'#hero'}),{mode:0o600});
      for(const scenario of ['direct-map','landing']) {
        const child=spawn(process.execPath,['--import','tsx',path.join(__dirname,'measure.ts'),'scenario='+scenario,
          'profile=desktop','infra=warm','runs=1','pair=yes',...(scenario==='landing'?['visualCriterion=lcp-paint-v1']:[])],
          {env:{...process.env,PERF_CONFIG_FILE:filename,DEBUG:'',PWDEBUG:'0'},stdio:['ignore','pipe','pipe']});
        let out='';child.stdout.setEncoding('utf8').on('data',s=>{out+=s;});child.stderr.resume();
        const [code]=await once(child,'exit');assert.equal(code,0,'prepared CLI '+scenario);
        const rows=out.trim().split('\n').map(s=>JSON.parse(s));assert.equal(rows.length,2);
        assert.ok(rows.every(r=>r.ready&&r.series==='update-cache-final'&&r.publicCriterion==='current-fields-v1'&&
          Object.values(r.publicReadiness).every(Boolean)&&r.milestonesMs.publicCurrent>=0));
        assert.ok(!out.includes(property)&&!out.includes('Synthetic')&&!out.includes(origin));
      }
      console.log('Final CLI fresh/cached map and LCP landing preserved physical criteria and required authoritative fields.');
    } finally {fs.rmSync(dir,{recursive:true,force:true});}

  } finally {await client?.close();await browser.close();server.close();}
}
main().catch(()=>{process.stderr.write('Local prepared-public browser checks did not pass.\n');process.exitCode=1;});
