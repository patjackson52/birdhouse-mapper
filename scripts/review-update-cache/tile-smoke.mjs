// Anonymous, isolated hosted check. Requires a newly reserved review window.
import {readFile,readdir,mkdtemp,rm,chmod} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {transform} from 'esbuild';
import {inspectCacheStorage} from './cache-scan.mjs';

const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const directory=resolve(process.argv[2]??''),worker=process.argv[3];
const check=value=>{if(!value)throw Error('Declared check failed');};
check(directory==='/Volumes/FairbanksMigration/update-cache'&&/^[a-f0-9-]{36}$/.test(worker??''));
const staticDir=resolve('deploy/public-edge/dist/static/_edge/static');
const files=(await readdir(staticDir)).filter(name=>/^sw-[A-Z0-9]{8}\.js$/.test(name));check(files.length===1);
const localSWHash=createHash('sha256').update(await readFile(join(staticDir,files[0]))).digest('hex');
const sampler=(await transform(await readFile('scripts/performance/browser-sampler.ts','utf8'),{loader:'ts',format:'iife'})).code;
function tile(u){return u.protocol==='https:'&&!u.port&&!u.search&&!u.username&&!u.password&&
 /^(?:[abc]\.)?tile\.openstreetmap\.org$/.test(u.hostname)&&/^\/\d{1,2}\/\d+\/\d+\.png$/.test(u.pathname);}
async function until(fn,timeout=45000){const end=Date.now()+timeout;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,120));}throw Error('Deadline');}
const profile=await mkdtemp(join(directory,'tile-review-'));await chmod(profile,0o700);
let context,page,phase='launch',failedTiles=0,tileHeaderLeaks=0,tileHeaderReadErrors=0,unexpectedHosts=0,pageErrors=0,revisitSWResponses=0;
const headerChecks=[],colos=new Set(),tileFailures={},tileHTTP={},readinessByPhase={};let mapReadiness,nativeWorker,cacheScan;
try{
 context=await chromium.launchPersistentContext(profile,{headless:true,viewport:{width:1200,height:850},
  executablePath:process.env.REVIEW_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 await context.addInitScript(()=>{window.__tileReview={privateOpens:0,currentModes:[]};
  window.__perfSettings={expected:7,member:'',headline:'h1',visual:'img',nav:'nav'};
  const open=IDBFactory.prototype.open;IDBFactory.prototype.open=function(name,...args){
   if(name==='birdhousemapper-offline'||name.startsWith('birdhousemapper-account-'))window.__tileReview.privateOpens++;
   return open.call(this,name,...args);};
  const fetcher=window.fetch;window.fetch=function(input,options){const url=new URL(typeof input==='string'?input:input.url,location.href);
   if(url.pathname==='/public/map/current.json')window.__tileReview.currentModes.push(options?.cache);return fetcher.call(this,input,options);};
 });
 await context.addInitScript({content:sampler});
 context.on('requestfailed',request=>{if(tile(new URL(request.url()))){const reason=request.failure()?.errorText??'unknown';
  const category=/^net::ERR_[A-Z_]+$/.test(reason)?reason:'other';tileFailures[phase+':'+category]=(tileFailures[phase+':'+category]??0)+1;
  if(category!=='net::ERR_ABORTED')failedTiles++;}});
 context.on('request',request=>{const u=new URL(request.url());if(u.origin!==origin&&!tile(u))unexpectedHosts++;
  if(tile(u))headerChecks.push(request.allHeaders().then(headers=>{
  if(headers.cookie||headers.authorization)tileHeaderLeaks++;}).catch(()=>{tileHeaderReadErrors++;}));});
 context.on('response',response=>{if(tile(new URL(response.url()))){tileHTTP[phase+':'+response.status()]=(tileHTTP[phase+':'+response.status()]??0)+1;
   if(phase==='cached_controlled_map_revisit'&&response.fromServiceWorker())revisitSWResponses++;}
  if(new URL(response.url()).origin===origin)headerChecks.push(response.headerValue('cf-ray').then(value=>{
  const suffix=value?.split('-').at(-1);if(/^[A-Z]{3}$/.test(suffix??''))colos.add(suffix);}).catch(()=>{}));});
 page=context.pages()[0]??await context.newPage();page.on('pageerror',()=>pageErrors++);
 async function ready(){await until(()=>page.evaluate(()=>document.documentElement.dataset.publicVerified==='true'&&document.querySelectorAll('[data-public-item]').length>0));}
 async function decoded(){await until(()=>page.evaluate(()=>!!window.__perfRead?.().marks.mapReady));mapReadiness=await page.evaluate(()=>({marker_count:window.__perfRead().markerCount,tile_coverage:window.__perfRead().tileCoverage}));readinessByPhase[phase]=mapReadiness;}
 phase='install_current_worker';check((await page.goto(origin+'/map',{waitUntil:'domcontentloaded'}))?.status()===200);await ready();
 await until(()=>page.evaluate(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js'));
 await decoded();
 nativeWorker=context.serviceWorkers().find(worker=>worker.url()===origin+'/sw.js');check(nativeWorker);
 await nativeWorker.evaluate(()=>{self.__tileNative=[];self.__tilePhase='controlled_tile_fill';const native=self.fetch.bind(self);
  self.fetch=function(input,options){const result=native(input,options);try{const request=new Request(input,options),u=new URL(request.url);
   if(/^(?:[abc]\.)?tile\.openstreetmap\.org$/.test(u.hostname)){const record={phase:self.__tilePhase,mode:request.mode,redirect:request.redirect,credentials:request.credentials};self.__tileNative.push(record);
    result.then(response=>{record.status=response.status;record.type=response.type;},error=>{record.rejection=error instanceof TypeError?'TypeError':error?.name==='AbortError'?'AbortError':'other';});}}
   catch{}return result;};});
 const deployed=await page.evaluate(async()=>{const response=await fetch('/sw.js',{cache:'no-store',credentials:'omit'});if(!response.ok)throw Error();return response.text();});
 check(createHash('sha256').update(deployed).digest('hex')===localSWHash);
 phase='controlled_tile_fill';check((await page.reload({waitUntil:'domcontentloaded'}))?.status()===200);await ready();await decoded();
 phase='opaque_tile_cache';
 const sources=await page.locator('img.leaflet-tile-loaded').evaluateAll(images=>[...new Set(images.filter(image=>image.complete&&image.naturalWidth>0).map(image=>image.src))]);
 check(sources.length>=4&&sources.every(src=>tile(new URL(src))));
 let cacheSource;await until(async()=>{cacheSource=await page.evaluate(async urls=>{const cache=await caches.open('map-tiles');for(const url of urls)if((await cache.match(url))?.type==='opaque')return url;return null;},sources);return!!cacheSource;});
 phase='cached_controlled_map_revisit';await nativeWorker.evaluate(()=>self.__tilePhase='cached_controlled_map_revisit');check((await page.reload({waitUntil:'domcontentloaded'}))?.status()===200);await ready();await decoded();
 check(await page.evaluate(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js'));
 check(await page.evaluate(()=>window.__tileReview.privateOpens===0&&window.__tileReview.currentModes.length>0&&window.__tileReview.currentModes.every(mode=>mode==='no-store')));
 phase='cache_privacy_boundary';const scan=await page.evaluate(inspectCacheStorage);cacheScan=scan;
 check(scan.forbidden===0&&scan.current===0&&scan.bodies===0&&scan.opaqueTiles>=1);
 phase='cached_tile_offline_decode';await nativeWorker.evaluate(()=>self.__tilePhase='cached_tile_offline_decode');await context.setOffline(true);
 const offlineDecoded=await page.evaluate(url=>new Promise(resolve=>{const image=new Image();const timer=setTimeout(()=>resolve(false),10000);
  image.onload=()=>{clearTimeout(timer);resolve(image.naturalWidth>0);};image.onerror=()=>{clearTimeout(timer);resolve(false);};image.src=url;document.body.append(image);}),cacheSource);
 check(offlineDecoded);await context.setOffline(false);
 const nativeObservations=await nativeWorker.evaluate(()=>self.__tileNative);await Promise.all(headerChecks);
 check(nativeObservations.every(record=>record.mode==='no-cors'&&record.redirect==='follow'&&record.credentials==='omit'&&!record.rejection));
 check(failedTiles===0&&tileHeaderLeaks===0&&tileHeaderReadErrors===0&&unexpectedHosts===0&&pageErrors===0);
 console.log(JSON.stringify({passed:true,phase:'functional_assertions',cleanup_pending:true,worker_deployment_selected_by_owner:worker,canonical_worker_active:true,hosted_worker_bytes_match_local_build:true,
  controlled_map_tiles_decode:true,cached_controlled_map_revisit:true,revisit_tile_responses_from_service_worker:revisitSWResponses,opaque_cached_tiles:scan.tiles,offline_cached_tile_decodes:true,
  hosted_no_store_connect_probe_executed:false,hosted_connect_probe_excluded_by_intended_CSP:true,
  no_store_opaque_fetch_runtime_proof_scope:'separate hermetic local TLS/SW test',cache_privacy_scan_before_offline:true,
  offline_decode_particular_cache_layer_claimed:false,browser_cache_debug_overrides_used:false,
  tile_request_non_cancellation_failures:failedTiles,tile_request_failure_categories:tileFailures,existing_performance_map_readiness:mapReadiness,
  map_readiness_by_phase:readinessByPhase,
  native_service_worker_tile_fetches:nativeObservations,tile_http_status_categories:tileHTTP,
  tile_request_cookie_or_authorization_headers:tileHeaderLeaks,tile_header_observation_errors:tileHeaderReadErrors,anonymous_private_database_opens:0,
  current_fetches_no_store:true,current_or_body_cache_storage_entries:0,forbidden_cache_storage_entries:scan.forbidden,
  unexpected_hosts:unexpectedHosts,page_errors:pageErrors,local_observed_colos:[...colos].sort(),global_coverage_claimed:false}));
}catch{let nativeObservations=[],stopDiagnostic;try{nativeObservations=await nativeWorker?.evaluate(()=>self.__tileNative)??[];}catch{}
 try{stopDiagnostic=await page?.evaluate(async()=>{const responses=await Promise.all((await(await caches.open('map-tiles')).keys()).map(request=>(caches.open('map-tiles')).then(cache=>cache.match(request))));
  return{current_verified:document.documentElement.dataset.publicVerified==='true',marker_count:window.__perfRead?.().markerCount,tile_coverage:window.__perfRead?.().tileCoverage,
   tile_cache_entries:responses.length,opaque_tile_cache_entries:responses.filter(response=>response?.type==='opaque').length};});}catch{}
 console.log(JSON.stringify({passed:false,phase,failed_tiles:failedTiles,tile_failure_categories:tileFailures,tile_http_status_categories:tileHTTP,native_service_worker_tile_fetches:nativeObservations,map_readiness_by_phase:readinessByPhase,cache_scan:cacheScan,stop_diagnostic:stopDiagnostic,tile_header_leaks:tileHeaderLeaks,unexpected_hosts:unexpectedHosts,page_errors:pageErrors}));process.exitCode=1;}
finally{try{await context?.close();await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
 console.log(JSON.stringify({passed:true,phase:'owned_profile_cleanup',all_contexts_closed:true,attributed_profile_removed:true}));
}catch(error){console.log(JSON.stringify({passed:false,phase:'owned_profile_cleanup',category:typeof error?.code==='string'?error.code:'other'}));process.exitCode=1;}}
