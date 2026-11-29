// Install the actual pre-publication SW implementation from this experiment's
// recorded baseline, then upgrade to the currently deployed canonical script.
// Only the bootstrap script URL is fulfilled locally; all app behavior is hosted.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { seedLegacy } from './service-worker.mjs';
const repo=resolve(fileURLToPath(new URL('.',import.meta.url)),'../..');
const baseline='bd8c1a41';
export async function olderWorkerUpgrade(context,monitor,input,until,stage){
 const origin='https://'+input.host;
 if(input.host!=='fairbanks-eagle-update-cache.patjackson52.workers.dev')throw Error('Target');
 const source=execFileSync('git',['show',baseline+':src/app/sw.ts'],{cwd:repo,encoding:'utf8'});
 const bundled=await build({stdin:{contents:source,loader:'ts',resolveDir:resolve(repo,'src/app')},
   bundle:true,write:false,minify:true,format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
 const oldUrl=origin+'/_edge/local-prepublication-review-sw.js';
 await context.route(oldUrl,route=>route.fulfill({status:200,contentType:'text/javascript',
   headers:{'Service-Worker-Allowed':'/','Cache-Control':'no-store'},body:bundled.outputFiles[0].text}));
 const orphan=crypto.randomUUID(),orphanItem=crypto.randomUUID();
 await monitor.evaluate(async({actor,orphan,orphanItem})=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('birdhousemapper-account-'+actor);r.onsuccess=()=>resolve(r.result);r.onerror=reject;});
  try{const tx=db.transaction(['mutation_queue','photo_blobs'],'readwrite');
   tx.objectStore('mutation_queue').put({id:orphan,table:'items',operation:'update',record_id:orphanItem,
    org_id:orphanItem,property_id:orphanItem,created_at:Date.now(),status:'pending',retry_count:0,error:null,payload:{name:'Inert unattributed fixture'}});
   tx.objectStore('photo_blobs').put({id:orphan,mutation_id:orphan,item_id:orphanItem,update_id:null,
    is_primary:false,filename:'inert-review.txt',blob:new Blob(['Inert fixture']),created_at:Date.now()});
   await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=tx.onabort=reject;});
  }finally{db.close();}
 },{actor:input.actor,orphan,orphanItem});
 stage('actual_older_worker_install');
 await monitor.evaluate(async url=>{await navigator.serviceWorker.register(url,{scope:'/',updateViaCache:'none'});},oldUrl);
 await until(()=>monitor.evaluate(url=>navigator.serviceWorker.controller?.scriptURL===url,oldUrl),45000);
 await seedLegacy(monitor,input);
 stage('actual_older_worker_upgrade');
 await monitor.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});});
 await until(()=>monitor.evaluate(()=>navigator.serviceWorker.controller?.scriptURL===location.origin+'/sw.js'),45000);
 await until(()=>monitor.evaluate(async()=> (await (await caches.open('review-legacy-private-responses')).keys()).length===0),20000);
 const proof=await monitor.evaluate(async({actor,item,orphan})=>{
  const r=await fetch('/public/map/current.json',{credentials:'omit',cache:'no-store'});
  const pointer=await r.json();
  const db=await new Promise((resolve,reject)=>{const q=indexedDB.open('birdhousemapper-account-'+actor);q.onsuccess=()=>resolve(q.result);q.onerror=reject;});
  try{const get=q=>new Promise((resolve,reject)=>{q.onsuccess=()=>resolve(q.result);q.onerror=reject;});
   const tx=db.transaction(['mutation_queue','photo_blobs']);const rows=await get(tx.objectStore('mutation_queue').getAll());
   const blob=await get(tx.objectStore('photo_blobs').get(orphan));
   return {authoritativePointer:r.ok&&pointer.protocol===1,pendingPreserved:rows.some(m=>m.record_id===item&&m.actor_user_id===actor),
    orphanPreserved:rows.some(m=>m.id===orphan&&!m.actor_user_id)&&!!blob};
  }finally{db.close();}
 },{actor:input.actor,item:input.item,orphan});
 if(!Object.values(proof).every(Boolean))throw Error('Upgrade invariant');
 return {actual_older_worker_baseline:baseline,actual_older_worker_activated:true,current_worker_replaced_older:true,
   pending_queue_survived_older_upgrade:true,orphan_blob_pair_survived_older_upgrade:true,legacy_entries_swept_after_upgrade:6};
}
