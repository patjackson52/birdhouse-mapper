import { DurableObject } from 'cloudflare:workers';
import { neon } from '@neondatabase/serverless';
import { canonical, digest, prepare, revision, type Prepared, type Manifest } from './publication.mts';
import { uuid, opaque, type Snapshot } from './snapshot.mts';
import { attachNative, readNativePreparation, nativeView, validateNative } from './native-publication.mts';
import type { NativePublication } from '../../../src/lib/public-cache/native-contract.ts';

type Pointer={protocol:1;revision:string;property:string;manifest:string;components:Manifest['components'];publishedAt:number|null;readyAt:number;recovered?:boolean};
type PropertyDiagnostics={incarnation:string;pointer:Pointer|null;bodies:number};
type Binding={property:string|null;epoch:number;sourceRevision:string};
type Job={nonce:string;deadline:number;ready:number};
const noStore={'cache-control':'no-store','cdn-cache-control':'no-store','cloudflare-cdn-cache-control':'no-store','x-content-type-options':'nosniff'};
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:noStore});
function notify(ctx:DurableObjectState,data:unknown){const text=JSON.stringify(data);for(const ws of ctx.getWebSockets())try{ws.send(text);}catch{try{ws.close(1011);}catch{}}}
function socket(ctx:DurableObjectState,attachment:unknown,hello:unknown){
 const [client,server]=Object.values(new WebSocketPair());ctx.acceptWebSocket(server);server.serializeAttachment(attachment);server.send(JSON.stringify(hello));
 return new Response(null,{status:101,webSocket:client});
}

/** Only this object's SQLite transaction owns a property's content pointer. */
export class PropertyPublication extends DurableObject<Env>{
 private incarnation=crypto.randomUUID();
 constructor(ctx:DurableObjectState,env:Env){super(ctx,env);ctx.blockConcurrencyWhile(async()=>{
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY CHECK(id=1), pointer TEXT, snapshot TEXT, pointer_ack INTEGER, recovered INTEGER NOT NULL DEFAULT 0, revision TEXT NOT NULL DEFAULT \'0\')');
  ctx.storage.sql.exec('INSERT OR IGNORE INTO state(id) VALUES(1)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS bodies(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, json TEXT NOT NULL)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS faults(stage TEXT PRIMARY KEY)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS chunks(hash TEXT NOT NULL, part INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY(hash,part))');
 });}
 private state(){return this.ctx.storage.sql.exec<{pointer:string|null;snapshot:string|null;revision:string;pointer_ack:number|null;recovered:number}>('SELECT pointer,snapshot,revision,pointer_ack,recovered FROM state WHERE id=1').one();}
 current():Pointer|null{const state=this.state();return state.pointer?{...JSON.parse(state.pointer),publishedAt:state.pointer_ack,recovered:!!state.recovered}:null;}
 view():{pointer:Pointer;snapshotJson:string}|null{const state=this.state(),pointer=this.current();return pointer&&state.snapshot?{pointer,snapshotJson:state.snapshot}:null;}
 testFault(stage:string){if(this.env.PUBLICATION_TESTS_ENABLED!=='true')throw Error('Test controls disabled');if(!['body-storage','pointer-update','pointer-ack'].includes(stage))throw Error('Unknown fault');this.ctx.storage.sql.exec('INSERT OR IGNORE INTO faults VALUES(?)',stage);}
 private fault(stage:string){const found=this.ctx.storage.sql.exec('DELETE FROM faults WHERE stage=? RETURNING stage',stage).toArray();if(found.length)throw Error('Injected publication failure');}
 async install(serialized:string){
  if(serialized.length>16000000)throw Error("Prepared publication exceeds bound");
  const prepared=JSON.parse(serialized) as Prepared;
  const previous=this.current();if(BigInt(this.state().revision)>=BigInt(prepared.revision)){
   if(this.state().revision===prepared.revision && previous && this.state().pointer_ack===null){this.ctx.storage.sql.exec('UPDATE state SET pointer_ack=?,recovered=1 WHERE id=1 AND revision=? AND pointer_ack IS NULL',Date.now(),prepared.revision);await this.ctx.storage.sync();}
   return this.current();
  }
  const required=['markers','types','property','settings','branding','geometry','media','redirects'];
  const kinds=Object.keys(prepared.manifest.components);
  if(!uuid.test(prepared.property)||prepared.snapshot.property.id!==prepared.property||prepared.manifest.protocol!==1||
    prepared.manifest.revision!==prepared.revision||prepared.manifest.property!==prepared.property||
    prepared.bodies.length!==kinds.length+1||new Set(prepared.bodies.map(b=>b.kind)).size!==prepared.bodies.length||
    required.some(kind=>!kinds.includes(kind))||kinds.some(kind=>![...required,'native','nativeGeometry'].includes(kind)))throw Error('Invalid prepared publication');
  const manifest=prepared.bodies.find(b=>b.kind==='map');if(!manifest||manifest.json!==canonical(prepared.manifest))throw Error('Missing manifest');
  for(const [kind,hash] of Object.entries(prepared.manifest.components))if(!prepared.bodies.some(b=>b.kind===kind&&b.hash===hash))throw Error('Incomplete publication');
  for(const body of prepared.bodies)if(!opaque.test(body.hash)||await digest(body.json)!==body.hash)throw Error('Invalid immutable body');
  const native=prepared.bodies.find(body=>body.kind==='native');
  if(native)await validateNative(JSON.parse(native.json),prepared,this.env);
  this.fault('body-storage');
  // Stage complete bodies durably first. An interrupted stage advertises no pointer.
  this.ctx.storage.transactionSync(()=>{
   for(const b of prepared.bodies){
    const existing=this.body(b.hash);
    if(existing&&existing.json!==b.json)throw Error('Immutable hash collision');
    this.ctx.storage.sql.exec('INSERT OR IGNORE INTO bodies VALUES(?,?,?)',b.hash,b.kind,b.json.length>200000?'':b.json);
    if(b.json.length>200000)for(let offset=0,part=0;offset<b.json.length;part++){let end=Math.min(offset+200000,b.json.length);const code=b.json.charCodeAt(end-1);if(end<b.json.length&&code>=0xd800&&code<=0xdbff)end--;this.ctx.storage.sql.exec('INSERT OR IGNORE INTO chunks VALUES(?,?,?)',b.hash,part,b.json.slice(offset,end));offset=end;}
   }
  });
  await this.ctx.storage.sync();
  const readyAt=Date.now();
  const pointer:Pointer={protocol:1,revision:revision(prepared.revision),property:prepared.property,manifest:manifest.hash,components:prepared.manifest.components,publishedAt:Date.now(),readyAt};
  this.fault('pointer-update');
  const installed=this.ctx.storage.transactionSync(()=>{
   const latest=this.current();if(BigInt(this.state().revision)>=BigInt(prepared.revision))return latest;
   for(const b of prepared.bodies)if(!this.ctx.storage.sql.exec('SELECT hash FROM bodies WHERE hash=?',b.hash).toArray().length)throw Error('Staged body no longer available');
   this.ctx.storage.sql.exec('UPDATE state SET pointer=?,snapshot=?,revision=?,pointer_ack=NULL,recovered=0 WHERE id=1',canonical(pointer),canonical(prepared.snapshot),prepared.revision);
   this.ctx.storage.sql.exec('DELETE FROM bodies WHERE hash NOT IN ('+prepared.bodies.map(()=>'?').join(',')+')',...prepared.bodies.map(b=>b.hash));
   this.ctx.storage.sql.exec('DELETE FROM chunks WHERE hash NOT IN (SELECT hash FROM bodies)');
   return pointer;
  });
  await this.ctx.storage.sync();
  this.fault('pointer-ack');
  // This observation follows durable pointer commit; it is not a trigger/tx-start clock.
  this.ctx.storage.sql.exec('UPDATE state SET pointer_ack=? WHERE id=1 AND revision=? AND pointer_ack IS NULL',Date.now(),prepared.revision);
  await this.ctx.storage.sync();
  const committed=this.current();notify(this.ctx,{type:'version',pointer:committed});return committed;
 }
 withdraw(rev:string){if(BigInt(rev)<BigInt(this.state().revision))return;this.ctx.storage.transactionSync(()=>{this.ctx.storage.sql.exec('DELETE FROM bodies');this.ctx.storage.sql.exec('DELETE FROM chunks');this.ctx.storage.sql.exec('UPDATE state SET pointer=NULL,snapshot=NULL,revision=? WHERE id=1',revision(rev));});notify(this.ctx,{type:'withdrawn'});}
 body(hash:string){if(!opaque.test(hash))return null;const b=this.ctx.storage.sql.exec<{json:string;kind:string}>('SELECT json,kind FROM bodies WHERE hash=?',hash).toArray()[0];if(!b)return null;if(!b.json)b.json=this.ctx.storage.sql.exec<{json:string}>('SELECT json FROM chunks WHERE hash=? ORDER BY part',hash).toArray().map(c=>c.json).join('');return b;}
 hasMedia(id:string){const view=this.view();return view?(JSON.parse(view.snapshotJson) as Snapshot).media.some(m=>m.id===id):false;}
 nativePart(kind:'view'|'document'|'media'|'manifest',key:string):{json:string;build:string;revision:string}|null{
  const pointer=this.current();if(!pointer?.components.native)return null;
  const body=this.body(pointer.components.native);if(!body||body.kind!=='native')return null;
  const publication=JSON.parse(body.json) as NativePublication;
  const value=kind==='view'?publication.view:kind==='manifest'?publication.appManifest:
   kind==='media'?publication.media.find(ref=>ref.hash===key)??null:publication.documents.find(doc=>doc.route===key)??null;
  // Do not transfer all HTML and assets over RPC for every image/data read.
  return {json:JSON.stringify(value),build:publication.build,revision:pointer.revision};
 }
 diagnostics():PropertyDiagnostics{return {incarnation:this.incarnation,pointer:this.current(),bodies:this.ctx.storage.sql.exec<{count:number}>('SELECT count(*) count FROM bodies').one().count};}
 async fetch(request:Request){const u=new URL(request.url);if(u.pathname!=='/socket'||request.headers.get('upgrade')?.toLowerCase()!=='websocket')return json(null,404);
  return socket(this.ctx,{last:u.searchParams.get('last')??''},{type:'version',pointer:this.current()});}
 webSocketMessage(ws:WebSocket,message:string|ArrayBuffer){if(typeof message!=='string'||message.length>256){ws.close(1008);return;}
  try{const value=JSON.parse(message);if(value.type!=='check')throw Error();ws.serializeAttachment({last:typeof value.last==='string'?value.last:''});ws.send(JSON.stringify({type:'version',pointer:this.current(),incarnation:this.incarnation}));}catch{ws.close(1008);}}
 webSocketClose(ws:WebSocket,code:number){ws.close(code===1005?1000:code);}
 webSocketError(ws:WebSocket){try{ws.close(1011);}catch{}}
}

/** One host binding; durable writer jobs drain the exact same SQL site scope. */
export class SiteDirectory extends DurableObject<Env>{
 private running:Promise<void>|null=null;
 private incarnation=crypto.randomUUID();
 private cleaning:Promise<void>|null=null;
 constructor(ctx:DurableObjectState,env:Env){super(ctx,env);ctx.blockConcurrencyWhile(async()=>{
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS binding(id INTEGER PRIMARY KEY CHECK(id=1), property TEXT, epoch INTEGER NOT NULL DEFAULT 0, source_revision TEXT NOT NULL DEFAULT \'0\', blocked INTEGER NOT NULL DEFAULT 1, warm_after INTEGER NOT NULL DEFAULT 0)');
  ctx.storage.sql.exec('INSERT OR IGNORE INTO binding(id) VALUES(1)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS jobs(nonce TEXT PRIMARY KEY,deadline INTEGER NOT NULL,ready INTEGER NOT NULL DEFAULT 0)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS faults(stage TEXT PRIMARY KEY)');
  ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS recovery(id INTEGER PRIMARY KEY CHECK(id=1),failures INTEGER NOT NULL DEFAULT 0,phase TEXT NOT NULL DEFAULT 'idle',attempted_at INTEGER NOT NULL DEFAULT 0,last_http INTEGER,media_failed INTEGER)");
  ctx.storage.sql.exec('INSERT OR IGNORE INTO recovery(id) VALUES(1)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS failure(id INTEGER PRIMARY KEY CHECK(id=1),kind TEXT,category TEXT)');
  ctx.storage.sql.exec('INSERT OR IGNORE INTO failure(id) VALUES(1)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS media_cleanup(id TEXT PRIMARY KEY)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS receipts(nonce TEXT PRIMARY KEY, revision TEXT NOT NULL, ready_at INTEGER, published_at INTEGER, completed_at INTEGER NOT NULL)');
  ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS preparation(id INTEGER PRIMARY KEY CHECK(id=1), media TEXT)');
 });}
 private sql(){return neon(this.env.EDGE_DATABASE_URL,{fetchOptions:{signal:AbortSignal.timeout(15000),cache:'no-store'}});}
 private state(){return this.ctx.storage.sql.exec<{property:string|null;epoch:number;source_revision:string;blocked:number;warm_after:number}>('SELECT * FROM binding WHERE id=1').one();}
 private binding():Binding{const s=this.state();return {property:s.property,epoch:s.epoch,sourceRevision:s.source_revision};}
 private property(id:string){return this.env.PROPERTIES.get(this.env.PROPERTIES.idFromName(id));}
 private async schedule(){const jobs=this.ctx.storage.sql.exec<Job>('SELECT * FROM jobs').toArray();
  if(!jobs.length){if(this.ctx.storage.sql.exec('SELECT id FROM media_cleanup LIMIT 1').toArray().length)await this.ctx.storage.setAlarm(Date.now()+1000);else await this.ctx.storage.deleteAlarm();return;}
  await this.ctx.storage.setAlarm(Math.min(...jobs.map(j=>j.ready?Date.now()+100:j.deadline+50)));}
 private phase(value:string){this.ctx.storage.sql.exec('UPDATE recovery SET phase=?,attempted_at=? WHERE id=1',value,Date.now());}
 private cleanupMedia():Promise<void>{
  if(this.cleaning)return this.cleaning;
  if(this.state().blocked)return Promise.resolve();
  this.cleaning=(async()=>{
   const state=this.state(),view=state.property?await this.property(state.property).view():null;
   const approved=new Set(view?(JSON.parse(view.snapshotJson) as Snapshot).media.map(m=>m.id):[]);
   for(const row of this.ctx.storage.sql.exec<{id:string}>('SELECT id FROM media_cleanup').toArray()){
    // A new writer closes the gate before waiting for an in-flight delete.
    // Its database mutation cannot start until that delete has settled.
    const latest=this.state();if(latest.blocked||latest.source_revision!==state.source_revision)return;
    if(!approved.has(row.id))await this.env.MEDIA.delete('edge-projected/'+row.id);
    this.ctx.storage.sql.exec('DELETE FROM media_cleanup WHERE id=?',row.id);
   }
  })().finally(()=>{this.cleaning=null;});return this.cleaning;
 }
 private changed(type='binding'){notify(this.ctx,{type,binding:this.binding(),pending:!!this.state().blocked});}
 async begin(nonce:string){
  if(!uuid.test(nonce))throw Error('Invalid intent');
  if(this.ctx.storage.sql.exec('SELECT nonce FROM receipts WHERE nonce=?',nonce).toArray().length)throw Error('Intent already settled');
  const existing=this.ctx.storage.sql.exec<Job>('SELECT * FROM jobs WHERE nonce=?',nonce).toArray()[0];
  if(existing&&(existing.ready||existing.deadline<=Date.now()))throw Error('Intent cannot be reopened');
  const deadline=existing?.deadline??Date.now()+120000;
  this.ctx.storage.transactionSync(()=>{this.ctx.storage.sql.exec('INSERT OR IGNORE INTO jobs(nonce,deadline) VALUES(?,?)',nonce,deadline);this.ctx.storage.sql.exec('UPDATE binding SET blocked=1 WHERE id=1');});
  await this.schedule();this.changed('pending');
  if(this.cleaning)await this.cleaning.catch(()=>{});
  const sql=this.sql();const rows=await sql`SELECT edge.register_intent(${nonce}::uuid,${deadline}::bigint) ok`;
  if(rows[0]?.ok!==true)throw Error('Intent registration rejected');
 }
 async renew(nonce:string){
  const job=this.ctx.storage.sql.exec<Job>('SELECT * FROM jobs WHERE nonce=? AND ready=0',nonce).toArray()[0];if(!job)throw Error('Intent absent');
  const deadline=Date.now()+120000;this.ctx.storage.sql.exec('UPDATE jobs SET deadline=? WHERE nonce=?',deadline,nonce);
  await this.schedule();const sql=this.sql();const rows=await sql`SELECT edge.register_intent(${nonce}::uuid,${deadline}::bigint) ok`;if(rows[0]?.ok!==true)throw Error('Intent closed');
 }
 async end(nonce:string){
  if(!uuid.test(nonce))throw Error('Invalid intent');
  // Persist completion and schedule the durable alarm before acknowledging.
  this.ctx.storage.sql.exec('UPDATE jobs SET ready=1 WHERE nonce=?',nonce);
  await this.schedule();
 }
 async bootstrap(){
  // Initial generation is also a durable job. No read path invokes this method.
  const nonce=crypto.randomUUID();await this.begin(nonce);await this.end(nonce);return {accepted:true};
 }
 async testFault(stage:string){if(this.env.PUBLICATION_TESTS_ENABLED!=='true')throw Error('Test controls disabled');if(stage==='after-commit'){this.ctx.storage.sql.exec('INSERT OR IGNORE INTO faults VALUES(?)',stage);return;}const property=this.state().property;if(!property)throw Error('No public property');await this.property(property).testFault(stage);}
 private async publish(){
  const jobs=this.ctx.storage.sql.exec<Job>('SELECT * FROM jobs').toArray();
  if(!jobs.length){await this.cleanupMedia();await this.schedule();this.ctx.storage.sql.exec("UPDATE recovery SET failures=0,phase='idle' WHERE id=1");return;}
  const waiting=jobs.filter(j=>!j.ready&&j.deadline>Date.now());
  if(waiting.length){this.phase('waiting-writer');await this.ctx.storage.setAlarm(Math.min(...waiting.map(j=>j.deadline))+50);return;}
  this.phase('close-intents');
  const closed=await this.sql()`SELECT edge.close_intents(${jobs.map(j=>j.nonce)}::uuid[],${jobs.map(j=>j.deadline)}::bigint[],${jobs.map(j=>!!j.ready)}::boolean[]) ok`;if(closed[0]?.ok!==true)throw Error('Lease was renewed');
  if(this.ctx.storage.sql.exec("DELETE FROM faults WHERE stage='after-commit' RETURNING stage").toArray().length)throw Error('Injected postcommit failure');
  this.phase('capture');
  const rows=await this.sql()`SELECT edge.capture_publication() publication`;
  let raw=rows[0]?.publication;
  let nativeData:Awaited<ReturnType<typeof readNativePreparation>>|null=null;
  if(this.env.NATIVE_PUBLICATION_ENABLED==='true'&&raw?.snapshot){
   this.phase('native-render');
   const response=await fetch(this.env.CLOUD_RUN_ORIGIN+'/api/public-cache',{method:'POST',redirect:'manual',cache:'no-store',
    headers:{'user-agent':'Fairbanks-Native-Publisher/1.0','x-forwarded-host':this.env.PUBLIC_HOST,'x-forwarded-proto':'https',
     'x-fieldmapper-origin-secret':this.env.PAGES_ORIGIN_SECRET,'x-public-publisher':this.env.EDGE_FENCE_SECRET},signal:AbortSignal.timeout(120000)});
   this.ctx.storage.sql.exec('UPDATE recovery SET last_http=? WHERE id=1',response.status);
   nativeData=await readNativePreparation(response);
   if(nativeData.native.revision!==raw.revision)throw Error('Native revision advanced');
   const view=nativeView(nativeData.native),publicRows=view.rows as Record<string,unknown>;
   raw={...raw,geometry:nativeData.legacyGeometry,snapshot:{...raw.snapshot,
    markers:(publicRows.items as Array<{status:string}>).filter(item=>item.status!=='removed'),types:publicRows.item_types,property:{...raw.snapshot.property,mapAllowed:view.canViewMap}}};
  }
  this.phase('projection');
  const prepared=await prepare(raw);const rev=revision(raw?.revision);
  if(nativeData&&prepared)await attachNative(prepared,nativeData,this.env);
  if(BigInt(rev)<BigInt(this.state().source_revision))throw Error('Older publication');
  const prior=this.binding();const priorView=prior.property?await this.property(prior.property).view():null;
  const priorMedia=priorView?(JSON.parse(priorView.snapshotJson) as Snapshot).media.map(m=>m.id):[];
  let phases:Pointer|null=null;
  if(prepared){
   this.ctx.storage.sql.exec('INSERT OR REPLACE INTO preparation VALUES(1,?)',canonical(prepared.snapshot.media.map(m=>m.id)));
   this.phase('media-check');
   const missing=await Promise.all(prepared.snapshot.media.map(async m=>(await this.env.MEDIA.head('edge-projected/'+m.id))?null:m.id));
   if(missing.some(Boolean)){
    this.phase('encode');
    // Workers reject redirect:error; manual also prevents forwarding publisher secrets to redirects.
    // https://developers.cloudflare.com/workers/runtime-apis/request/
    const response=await fetch(this.env.CLOUD_RUN_ORIGIN+'/api/public-media',{method:'POST',redirect:'manual',cache:'no-store',headers:{'user-agent':'Fairbanks-Publication/1.0','x-forwarded-host':this.env.PUBLIC_HOST,'x-forwarded-proto':'https','x-fieldmapper-origin-secret':this.env.PAGES_ORIGIN_SECRET,'x-public-publisher':this.env.EDGE_FENCE_SECRET},signal:AbortSignal.timeout(90000)});
    this.ctx.storage.sql.exec('UPDATE recovery SET last_http=? WHERE id=1',response.status);
    if(!response.ok){await response.body?.cancel();throw Error('Media preparation failed');}
    const counts=await response.json() as {failed?:unknown};
    this.ctx.storage.sql.exec('UPDATE recovery SET media_failed=? WHERE id=1',typeof counts.failed==='number'?counts.failed:null);
    this.phase('media-verify');
    for(const m of prepared.snapshot.media)if(!(await this.env.MEDIA.head('edge-projected/'+m.id)))throw Error('Missing durable media');
   }
   this.phase('body-and-pointer');
   if(nativeData){const final=await this.sql()`SELECT edge.capture_publication() publication`;if(final[0]?.publication?.revision!==rev||final[0]?.publication?.openIntents!==0)throw Error('Native source changed before publication');}
   phases=await this.property(prepared.property).install(JSON.stringify(prepared));
  }
  this.phase('binding');
  const previous=this.binding(),destination=prepared?.property??null;
  // Retire an old property's origin bodies before announcing its replacement.
  if(previous.property&&previous.property!==destination)await this.property(previous.property).withdraw(rev);
  this.ctx.storage.transactionSync(()=>{
   const state=this.state();if(BigInt(rev)<BigInt(state.source_revision))throw Error('Stale binding');
   this.ctx.storage.sql.exec('UPDATE binding SET property=?,epoch=epoch+?,source_revision=? WHERE id=1',destination,state.property===destination?0:1,rev);
   for(const j of jobs){this.ctx.storage.sql.exec('INSERT OR IGNORE INTO receipts VALUES(?,?,?,?,?)',j.nonce,rev,phases?.readyAt??null,phases?.publishedAt??null,Date.now());this.ctx.storage.sql.exec('DELETE FROM jobs WHERE nonce=?',j.nonce);}
   this.ctx.storage.sql.exec('DELETE FROM receipts WHERE completed_at<?',Date.now()-3*86400000);
   const left=this.ctx.storage.sql.exec<{n:number}>('SELECT count(*) n FROM jobs').one().n;
   this.ctx.storage.sql.exec('UPDATE binding SET blocked=? WHERE id=1',left?1:0);
   for(const id of priorMedia)if(!prepared?.snapshot.media.some(m=>m.id===id))this.ctx.storage.sql.exec('INSERT OR IGNORE INTO media_cleanup VALUES(?)',id);
   this.ctx.storage.sql.exec('DELETE FROM preparation');
  });
  await this.ctx.storage.sync();this.changed();
  this.phase('cleanup');await this.cleanupMedia();await this.schedule();
  this.ctx.storage.sql.exec("UPDATE recovery SET failures=0,phase='idle' WHERE id=1");
 }
 private run(){if(!this.running)this.running=this.publish().catch(async(error:unknown)=>{let kind='other',category='other';if(error instanceof Error){kind=['TypeError','Error','AbortError','TimeoutError'].includes(error.name)?error.name:'other';const message=error.message;category=/redirect/i.test(message)?'redirect':/cache.*(?:mode|option)|unsupported cache/i.test(message)?'cache':/url/i.test(message)?'url':/header/i.test(message)?'header':/different request|i\/o|global scope|context/i.test(message)?'context':/timeout|aborted/i.test(message)?'timeout':'other';}this.ctx.storage.sql.exec('UPDATE failure SET kind=?,category=? WHERE id=1',kind,category);const failure=this.ctx.storage.sql.exec<{failures:number}>('UPDATE recovery SET failures=failures+1 WHERE id=1 RETURNING failures').one().failures;await this.ctx.storage.setAlarm(Date.now()+Math.min(60000,2000*2**Math.min(5,failure-1)));}).finally(()=>{this.running=null;});return this.running;}
 async alarm(){await this.run();}
 async current():Promise<(Pointer&{binding:Binding})|null>{const s=this.state();if(s.blocked)throw Error('Publication pending');if(!s.property)return null;
  const pointer:Pointer|null=await this.property(s.property).current();const after=this.state();if(after.blocked||after.epoch!==s.epoch||after.source_revision!==s.source_revision)throw Error('Binding changed');return pointer?{...pointer,binding:this.binding()}:null;}
 async receipt(nonce:string){if(!uuid.test(nonce))throw Error('Invalid ticket');const done=this.ctx.storage.sql.exec<{revision:string;ready_at:number|null;published_at:number|null}>('SELECT revision,ready_at,published_at FROM receipts WHERE nonce=?',nonce).toArray()[0];if(done)return {state:'published',...done,serverNow:Date.now()};const job=this.ctx.storage.sql.exec<Job>('SELECT * FROM jobs WHERE nonce=?',nonce).toArray()[0];return {state:job?'queued':'unknown',serverNow:Date.now()};}
 async view():Promise<{pointer:Pointer;snapshotJson:string;binding:Binding}|null>{const s=this.state();if(s.blocked)throw Error('Publication pending');if(!s.property)return null;
  const view=await this.property(s.property).view();const after=this.state();if(after.blocked||after.epoch!==s.epoch||after.source_revision!==s.source_revision)throw Error('Binding changed');return view?{pointer:view.pointer,snapshotJson:view.snapshotJson,binding:this.binding()}:null;}
 async eligible(hash:string):Promise<{property:string;binding:Binding;pointer:Pointer}|null>{const pointer=await this.current();return pointer&&[pointer.manifest,...Object.values(pointer.components)].includes(hash)?{property:pointer.property,binding:pointer.binding,pointer}:null;}
 async body(hash:string):Promise<{json:string;kind:string}|null>{const approved=await this.eligible(hash);if(!approved)return null;const body=await this.property(approved.property).body(hash);if(!(await this.eligible(hash)))return null;return body?{json:body.json,kind:body.kind}:null;}
 async media(id:string){const p=await this.current();if(!p)return false;const allowed=await this.property(p.property).hasMedia(id);const after=await this.current();return allowed&&after?.revision===p.revision&&after.binding.epoch===p.binding.epoch;}
 async nativePart(kind:'view'|'document'|'media'|'manifest',key:string):Promise<{status:number;json:string|null;build:string|null;revision:string}>{
  if(!['view','document','media','manifest'].includes(kind)||key.length>500)throw Error('Invalid native part');
  const before=this.state();const denied=(status:number,rev:string)=>({status,json:null,build:null,revision:rev});
  if(before.blocked)return denied(503,before.source_revision);
  if(!before.property)return denied(404,before.source_revision);
  const pointer=await this.property(before.property).current();let after=this.state();
  if(after.blocked||after.epoch!==before.epoch||after.source_revision!==before.source_revision)return denied(503,after.source_revision);
  if(!pointer?.components.native)return denied(404,before.source_revision);
  const part=await this.property(before.property).nativePart(kind,key);after=this.state();
  if(after.blocked||after.epoch!==before.epoch||after.source_revision!==before.source_revision||!part||part.revision!==before.source_revision)return denied(503,after.source_revision);
  return {status:200,...part};}
 preparedMedia(id:string):boolean{const row=this.ctx.storage.sql.exec<{media:string}>('SELECT media FROM preparation WHERE id=1').toArray()[0];return row?JSON.parse(row.media).includes(id):false;}
 claimWarm(){const state=this.state();if(state.warm_after>Date.now())return false;this.ctx.storage.sql.exec('UPDATE binding SET warm_after=? WHERE id=1',Date.now()+60000);return true;}
 async diagnostics():Promise<{serverNow:number;incarnation:string;binding:Binding;pending:boolean;jobs:number;property:PropertyDiagnostics|null;recovery:{failures:number;phase:string;attempted_at:number;last_http:number|null;media_failed:number|null};waitingJobs:number;earliestLeaseDeadlineMs:number|null;runtime:string;environmentValid:boolean;failure:{kind:string|null;category:string|null}}>{const binding=this.binding();return {serverNow:Date.now(),incarnation:this.incarnation,binding,pending:!!this.state().blocked,jobs:this.ctx.storage.sql.exec<{n:number}>('SELECT count(*) n FROM jobs').one().n,property:binding.property?await this.property(binding.property).diagnostics():null,recovery:this.ctx.storage.sql.exec<{failures:number;phase:string;attempted_at:number;last_http:number|null;media_failed:number|null}>('SELECT failures,phase,attempted_at,last_http,media_failed FROM recovery WHERE id=1').one(),waitingJobs:this.ctx.storage.sql.exec<{n:number}>('SELECT count(*) n FROM jobs WHERE ready=0').one().n,earliestLeaseDeadlineMs:this.ctx.storage.sql.exec<{deadline:number|null}>('SELECT min(deadline) deadline FROM jobs WHERE ready=0').one().deadline,runtime:'publication-20261128-manual-v2',environmentValid:this.env.CLOUD_RUN_ORIGIN==='https://fairbanks-cache-89400879355.us-east1.run.app'&&typeof this.env.PAGES_ORIGIN_SECRET==='string'&&this.env.PAGES_ORIGIN_SECRET.length>=32,failure:this.ctx.storage.sql.exec<{kind:string|null;category:string|null}>('SELECT kind,category FROM failure WHERE id=1').one()};}
 async fetch(request:Request){const u=new URL(request.url);if(request.headers.get('upgrade')?.toLowerCase()!=='websocket')return json(null,404);
  if(u.pathname==='/property-socket'){const s=this.state();if(s.blocked||!s.property)return json({pending:!!s.blocked},503);return this.property(s.property).fetch(new Request('https://property.invalid/socket'+u.search,request));}
  return socket(this.ctx,{last:u.searchParams.get('last')??''},{type:'binding',binding:this.binding(),pending:!!this.state().blocked});}
 webSocketMessage(ws:WebSocket,message:string|ArrayBuffer){if(typeof message!=='string'||message.length>256){ws.close(1008);return;}try{const v=JSON.parse(message);if(v.type!=='check')throw Error();ws.serializeAttachment({last:typeof v.last==='string'?v.last:''});ws.send(JSON.stringify({type:'binding',binding:this.binding(),pending:!!this.state().blocked,incarnation:this.incarnation}));}catch{ws.close(1008);}}
 webSocketClose(ws:WebSocket,code:number){ws.close(code===1005?1000:code);}
 webSocketError(ws:WebSocket){try{ws.close(1011);}catch{}}
}
