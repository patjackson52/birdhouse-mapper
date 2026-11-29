import {chromium,devices} from '@playwright/test';
import ts from 'typescript';import{readFile,writeFile}from'node:fs/promises';
process.umask(0o077);
const target=process.env.NATIVE_LOAD_TARGET??'native';if(!['native','production'].includes(target))throw Error('Invalid target');
const origin=target==='native'?'https://fairbanks-eagle-update-cache.patjackson52.workers.dev':'https://www.fairbankseagle.org';
const sampler=ts.transpileModule(await readFile('scripts/performance/browser-sampler.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const stage=process.env.NATIVE_LOAD_STAGE??'warm-uncontrolled';if(!['warm-uncontrolled','asleep'].includes(stage))throw Error('Invalid stage');
const results=[];const trials=Number(process.env.NATIVE_LOAD_TRIALS??3);if(![1,3].includes(trials))throw Error('Invalid sample count');
if(stage==='asleep'){
 const proofPath=process.env.PERF_COLD_PROOF_FILE;if(target!=='native'||trials!==1||!proofPath?.startsWith('/Volumes/FairbanksMigration/ui-cache/'))throw Error('Scoped asleep proof required');
 const proof=JSON.parse(await readFile(proofPath,'utf8')),age=Date.now()-Date.parse(proof.observedAtUtc);
 if(proof.target!=='update-cache'||proof.branchNameVerified!==true||proof.coldReady!==true||proof.databaseIdle!==true||proof.servicesAtZero!==true||![proof.appActive,proof.appIdle,proof.apiActive,proof.apiIdle].every(v=>v===0)||!Number.isFinite(age)||age<0||age>120000)throw Error('Providers not proven asleep');
}
const suffix=stage==='asleep'?'-asleep':'';
function probe(){
 const w=window,fetchOriginal=w.fetch;let current=null,currentAt=null;
 w.fetch=function(input,init){const p=fetchOriginal.call(this,input,init);const url=new URL(input instanceof Request?input.url:String(input),location.href);
  if(url.origin===location.origin&&url.pathname==='/public/ui/current.json'&&init?.cache==='no-store')void p.then(async r=>{
   if(r.status===200&&r.headers.get('cache-control')?.includes('no-store')){const value=await r.clone().json();if(r.headers.get('x-public-revision')===value.revision){current=value;currentAt=performance.now();}}
  }).catch(()=>{});return p;};
 const canon=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canon).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canon(value[key])).join(',')+'}';
 function applied(){
  if(!current||document.documentElement.getAttribute('data-native-public')!==current.build)return false;
  for(const node of document.querySelectorAll('div.contents')){
   const key=Object.keys(node).find(k=>k.startsWith('__reactFiber$'));let fiber=key&&node[key];
   for(let i=0;fiber&&i<15;i++,fiber=fiber.return){let hook=fiber.memoizedState;
    for(let j=0;hook&&j<12;j++,hook=hook.next){const value=hook.memoizedState;
     if(value?.protocol===1&&value?.rows?.items&&value.photoUrls&&value.revision===current.revision&&value.build===current.build&&
        value.property?.id===current.property?.id&&canon(value.rows.items)===canon(current.rows.items)&&hook.next?.memoizedState==='current'&&hook.next.next?.memoizedState===false)return true;
    }
   }
  }return false;
 }
 w.__nativeLoad={currentAt:null,appliedAt:null,readyAt:null,matched:false};
 function frame(){const state=w.__nativeLoad;state.currentAt=currentAt;
  if(applied()){state.appliedAt??=performance.now();state.matched=true;
   const read=w.__perfRead?.();const key=location.pathname==='/map'?'mapReady':'landing';
   if(read?.marks[key]){requestAnimationFrame(()=>requestAnimationFrame(()=>{state.readyAt=performance.now();}));return;}
  }requestAnimationFrame(frame);
 }requestAnimationFrame(frame);
}
const browser=await chromium.launch({headless:true,args:target==='native'?['--host-resolver-rules=MAP *supabase.co ~NOTFOUND, MAP *vercel.app ~NOTFOUND, MAP fairbankseagle.org ~NOTFOUND, MAP www.fairbankseagle.org ~NOTFOUND']:[]});
try{
 for(const profile of stage==='asleep'?['desktop']:['desktop','mobile4g'])for(const route of ['/','/map'])for(let trial=1;trial<=trials;trial++){
  const mobile=profile==='mobile4g';const context=await browser.newContext(mobile?{...devices['Pixel 7'],viewport:{width:393,height:851}}:{viewport:{width:1150,height:850},deviceScaleFactor:1});
  let api=0,rsc=0;context.on('request',r=>{if(new URL(r.url()).hostname.endsWith('.run.app'))api++;if(r.headers()['rsc']||r.headers()['next-router-prefetch']||r.headers()['next-action'])rsc++;});
  await context.addInitScript({content:'window.__perfSettings='+JSON.stringify({expected:7,member:'',headline:'main h1,h1',nav:'a[href="/map"],a[href^="/map?"]',visual:'main [style*="background-image"],main section[class*="hero"] img,main img[fetchpriority="high"]',visualCriterion:'lcp-paint-v1'})+';'+sampler});
  if(target==='native')await context.addInitScript(probe);
  const page=await context.newPage();page.setDefaultTimeout(60_000);const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');
  if(mobile){await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1600000/8,uploadThroughput:750000/8,connectionType:'cellular4g'});await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});}
  try{for(const cache of ['fresh','cached']){
   if(cache==='cached')await page.goto('about:blank');const beforeApi=api,beforeRsc=rsc;
   const response=await page.goto(origin+route,{waitUntil:'commit'});if(!response||response.status()!==200)throw Error('Unexpected public status');
   if(target==='native'&&response.headers()['x-public-prepared']!=='native')throw Error('Wrong native mode');
   const deadline=Date.now()+30000;let ready=false;
   while(Date.now()<deadline){const state=await page.evaluate(({native,key})=>({ready:native?!!window.__nativeLoad?.readyAt:!!window.__perfRead?.().marks[key],read:window.__perfRead?.(),native:window.__nativeLoad}),{native:target==='native',key:route==='/map'?'mapReady':'landing'});
    if(state.ready){ready=true;break;}await new Promise(r=>setTimeout(r,30));}
   if(!ready){const diagnostic=await page.evaluate(()=>({read:window.__perfRead?.(),native:window.__nativeLoad,h1:document.querySelectorAll('main h1').length,visuals:document.querySelectorAll('main [style*=\"background-image\"],main section[class*=\"hero\"] img,main img[fetchpriority=\"high\"]').length}));results.push({target,profile,route,trial,cache,failed:true,diagnostic});break;}
   const value=await page.evaluate(()=>{const r=window.__perfRead(),n=performance.getEntriesByType('navigation')[0];return{firstRequestUtc:new Date(performance.timeOrigin).toISOString(),marksMs:Object.fromEntries(Object.entries(r.marks).map(([k,v])=>[k,Math.round(v-performance.timeOrigin)])),markerCount:r.markerCount,tileCoverageOf9:r.tileCoverage,native:window.__nativeLoad??null,documentTtfbMs:Math.round(n.responseStart),serviceWorkerControlled:!!navigator.serviceWorker.controller,paint:r.visualPaint??null};});
   await page.waitForTimeout(2000);
   results.push({target,profile,route,trial,cache,...value,directApiRequests:api-beforeApi,rscRequests:rsc-beforeRsc,chromium:browser.version()});
  }}catch(e){results.push({target,profile,route,trial,failed:true,error:String(e)});}
  finally{await context.close();await writeFile('/Volumes/FairbanksMigration/ui-cache/native-load-'+target+suffix+'-partial.json',JSON.stringify(results));}
 }
}finally{await browser.close();}
const out='/Volumes/FairbanksMigration/ui-cache/native-load-'+target+suffix+'.json';await writeFile(out,JSON.stringify({method:'original-ui-physical-and-native-react-current-v1',observedAt:new Date().toISOString(),providerWarmthControlled:stage==='asleep',networkLocations:1,results}));
const stats=values=>{const a=values.filter(Number.isFinite).sort((a,b)=>a-b);return a.length?{samples:a.length,p50Ms:a[Math.ceil(a.length*.5)-1],p95Ms:a[Math.ceil(a.length*.95)-1],maxMs:a.at(-1)}:null;};
const summary=[];for(const profile of ['desktop','mobile4g'])for(const route of ['/','/map'])for(const cache of ['fresh','cached']){const rows=results.filter(r=>r.profile===profile&&r.route===route&&r.cache===cache);summary.push({profile,route,cache,physicalReady:stats(rows.map(r=>r.marksMs?.[route==='/map'?'mapReady':'landing'])),nativeCurrentAppliedReady:stats(rows.map(r=>r.native?.readyAt)),directApiRequests:rows.reduce((s,r)=>s+r.directApiRequests,0),rscRequests:rows.reduce((s,r)=>s+r.rscRequests,0)});}
await writeFile('/Volumes/FairbanksMigration/ui-cache/native-load-'+target+suffix+'-summary.json',JSON.stringify({target,summary,failures:results.filter(r=>r.failed).length}));console.log(JSON.stringify({target,summary,failures:results.filter(r=>r.failed).length}));

if(results.some(row=>row.failed))process.exitCode=1;
