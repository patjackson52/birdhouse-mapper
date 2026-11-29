import { compactComponents, digest, bodyPath, canonical, type Manifest, type ComponentName } from './publication.mts';
import { project, uuid, opaque, type Snapshot } from './snapshot.mts';
type Pointer={protocol:1;revision:string;property:string;manifest:string;components:Manifest['components'];binding:{epoch:number;property:string|null;sourceRevision:string}};
const root=document.documentElement;
const status=document.querySelector<HTMLElement>('#public-status')!;
const kind=document.body.dataset.publicPage;
const components=new Map<string,unknown>();
let active:Pointer|null=null, sequence=0, running=false, retry:ReturnType<typeof setTimeout>|undefined, lastOffline=false;
let siteSocket:WebSocket|undefined, propertySocket:WebSocket|undefined, socketProperty='',reconnect:ReturnType<typeof setTimeout>|undefined, socketBackoff=1000;
const cacheName='fairbanks-public-prepared-v1';
function notice(message:string,mode:string){status.textContent=message;status.dataset.state=mode;root.dataset.publicState=mode;}
function validPointer(value:unknown):Pointer{
 const p=value as Pointer;
 if(p?.protocol!==1||typeof p.revision!=='string'||!/^[1-9][0-9]{0,17}$/.test(p.revision)||!uuid.test(p.property)||!opaque.test(p.manifest)||
  !Number.isSafeInteger(p.binding?.epoch)||p.binding.property!==p.property||!p.components||Object.values(p.components).length!==8||
  Object.values(p.components).some(v=>typeof v!=='string'||!opaque.test(v)))throw Error('Invalid public pointer');
 return p;
}
class TransportFailure extends Error{}
class Denial extends Error{constructor(readonly status:number){super('Public data unavailable');}}
async function network(url:string,options:RequestInit={}){
 let response:Response;try{response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),...options});}catch{throw new TransportFailure();}
 if(!response.ok)throw new Denial(response.status);return response;
}
async function body(hash:string){
 if(components.has(hash))return components.get(hash);
 const path=bodyPath(hash);const response=await network(path,{cache:'force-cache'});const text=await response.text();
 if(text.length>8_000_000||await digest(text)!==hash)throw new Denial(503);
 const value:unknown=JSON.parse(text);components.set(hash,value);return value;
}
async function snapshot(p:Pointer){
 const manifest:Manifest={protocol:1,revision:p.revision,property:p.property,components:p.components};
 if(await digest(canonical(manifest))!==p.manifest)throw new Denial(503);
 if(manifest.protocol!==1||manifest.revision!==p.revision||manifest.property!==p.property||canonical(manifest.components)!==canonical(p.components))throw new Denial(503);
 const names=(Object.keys(p.components) as ComponentName[]).filter(name=>name!=='redirects'&&name!=='native'&&name!=='nativeGeometry');
 const values=Object.fromEntries(await Promise.all(names.map(async name=>[name,await body(p.components[name]!)])));
 const data=project({property:{...values.property as object,...values.settings as object},landing:(values.branding as {landing:unknown}).landing,markers:values.markers,types:values.types,media:values.media});
 if(!data||data.property.id!==p.property)throw new Denial(503);
 return {data,geometry:values.geometry};
}
function clearShared(){
 active=null;
 root.dataset.publicVerified='false';
 document.dispatchEvent(new CustomEvent('public-withdrawn'));
 for(const selector of ['main','header','.announce','footer']){const node=document.querySelector<HTMLElement>(selector);if(node)node.hidden=true;}
}
async function savedDocument(p:Pointer){
 if(!('caches'in window))return;
 const url='/public/site/document'+(kind==='map'?'?map=1':'');
 const response=await network(url,{cache:'no-store'});
 if(response.headers.get('x-public-prepared')!=='1'||response.headers.get('x-public-revision')!==p.revision)return;
 const text=await response.text();const doc=new DOMParser().parseFromString(text,'text/html');
 const embedded=validPointer(JSON.parse(doc.querySelector('#public-pointer')?.textContent??'null'));
 if(embedded.revision!==p.revision)return;
 // This namespace holds only server-marked, closed public documents. It never
 // touches private IndexedDB, capability grants or pending/inflight queues.
 await (await caches.open(cacheName)).put(location.origin+(kind==='map'?'/map':'/'),new Response(text,{headers:{'content-type':'text/html; charset=utf-8','x-public-prepared':'1','x-public-revision':p.revision}}));
}
async function updateDocument(p:Pointer){
 const response=await network('/public/site/document'+(kind==='map'?'?map=1':''),{cache:'no-store'});
 const doc=new DOMParser().parseFromString(await response.text(),'text/html');
 const embedded=validPointer(JSON.parse(doc.querySelector('#public-pointer')?.textContent??'null'));
 if(embedded.revision!==p.revision)throw new Denial(503);
 for(const selector of (kind==='map'?['.announce','header','.legend','footer']:['.announce','header','main','footer'])){
  const previous=document.querySelector(selector),next=doc.querySelector(selector);
  if(previous){if(next){if(previous.outerHTML!==next.outerHTML)previous.replaceWith(next);}else previous.remove();}
  else if(next){const anchor=selector==='.announce'?document.querySelector('header,main'):selector==='header'?document.querySelector('main'):selector==='main'?document.querySelector('footer,script[type="module"]'):document.querySelector('script[type="module"]');document.body.insertBefore(next,anchor);}
 }
 document.title=doc.title;
}
function schedule(delay=1000){clearTimeout(retry);retry=setTimeout(()=>void check(),delay);}
async function check(){
 sequence++;if(running)return;running=true;
 try{
  for(;;){
   const token=sequence;
   try{
    const response=await network('/public/map/current.json',{cache:'no-store'});
    const p=validPointer(await response.json());
    if(active&&p.binding.epoch<active.binding.epoch)throw new Denial(503);
    if(active&&p.binding.epoch===active.binding.epoch&&BigInt(p.revision)<BigInt(active.revision))throw new Denial(503);
    const changed=!active||p.revision!==active.revision||p.binding.epoch!==active.binding.epoch;
    if(changed){
     const prepared=await snapshot(p);if(token!==sequence)continue;
     const metadataChanged=!active||['branding','property','settings','media','types'].some(name=>active!.components[name as ComponentName]!==p.components[name as ComponentName]);
     if(metadataChanged)await updateDocument(p);if(token!==sequence)continue;
     for(const selector of ['main','header','.announce','footer']){const node=document.querySelector<HTMLElement>(selector);if(node)node.hidden=false;}
     if(kind==='map'&&document.querySelector<HTMLElement>('#public-map')?.dataset.interactive!=='true')await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{document.removeEventListener('public-map-mounted',done);reject(new Denial(503));},5000);function done(){clearTimeout(timer);resolve();}document.addEventListener('public-map-mounted',done,{once:true});});
     if(token!==sequence)continue;
     const detail={...prepared,pointer:p,previous:active,applied:kind!=='map'};
     document.dispatchEvent(new CustomEvent('public-data',{detail}));
     if(!detail.applied)throw new Denial(503);
     active=p;
     root.dataset.publicVersion=p.revision;root.dataset.publicBinding=String(p.binding.epoch);
     document.body.dataset.publicVersion=p.revision;
     // Cache preparation has no bearing on online authority/readiness.
     void savedDocument(p).catch(()=>{});
    }
    if(token!==sequence)continue;
    root.dataset.publicVerified='true';root.dataset.publicCheckedAt=String(performance.now());lastOffline=false;
    clearTimeout(retry);notice('','current');connectProperty(p);break;
   }catch(error){
    root.dataset.publicVerified='false';
    if(!(error instanceof TransportFailure)){
     const status=error instanceof Denial?error.status:503;
     // HTTP denial/unavailability is never converted into an offline grant.
     if([401,403,404,410].includes(status)){clearShared();notice('This public view is unavailable.','unavailable');}
     else notice('Publishing updates…','updating');
     schedule(1000);
    }else{lastOffline=true;notice('Offline — showing last-known public data. Reconnect to check for updates.','stale');}
    break;
   }
  }
 }finally{running=false;}
}
function connectProperty(p:Pointer){
 if(socketProperty===p.property&&propertySocket&&[WebSocket.OPEN,WebSocket.CONNECTING].includes(propertySocket.readyState as 0|1))return;
 propertySocket?.close();socketProperty=p.property;
 propertySocket=new WebSocket('wss://'+location.host+'/public/map/events?last='+encodeURIComponent(p.revision));
 propertySocket.onmessage=()=>void check();propertySocket.onerror=()=>propertySocket?.close();
 propertySocket.onclose=()=>{socketProperty='';if(!document.hidden&&navigator.onLine)schedule(1000);};
}
function connectSite(){
 if(document.hidden||!navigator.onLine||siteSocket&&[WebSocket.OPEN,WebSocket.CONNECTING].includes(siteSocket.readyState as 0|1))return;
 siteSocket=new WebSocket('wss://'+location.host+'/public/site/events?last='+encodeURIComponent(active?.revision??''));
 siteSocket.onopen=()=>{socketBackoff=1000;void check();};
 siteSocket.onmessage=(event)=>{
  try{const message=JSON.parse(event.data);if(message.pending){root.dataset.publicVerified='false';notice('Publishing updates…','updating');void check();}else void check();}catch{siteSocket?.close();}
 };
 siteSocket.onerror=()=>siteSocket?.close();siteSocket.onclose=()=>{
  siteSocket=undefined;clearTimeout(reconnect);
  if(!document.hidden&&navigator.onLine)reconnect=setTimeout(()=>{connectSite();void check();},socketBackoff);
  socketBackoff=Math.min(30000,socketBackoff*2);
 };
}
function resume(){if(!document.hidden){connectSite();void check();}}
window.addEventListener('online',resume);window.addEventListener('focus',resume);window.addEventListener('pageshow',resume);
window.addEventListener('offline',()=>{lastOffline=true;root.dataset.publicVerified='false';notice('Offline — showing last-known public data.','stale');});
document.addEventListener('visibilitychange',()=>{if(document.hidden){siteSocket?.close();propertySocket?.close();}else resume();});
window.addEventListener('pagehide',()=>{clearTimeout(retry);clearTimeout(reconnect);siteSocket?.close();propertySocket?.close();});
if('serviceWorker'in navigator){
 void navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(registration=>registration.update()).catch(()=>{});
 navigator.serviceWorker.addEventListener('controllerchange',()=>void check());
 navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='PUBLIC_PROTOCOL_AVAILABLE')void check();});
}
// HTML bootstraps useful content once. Hashing merely makes unchanged bodies
// reusable; only the no-store pointer check establishes current authority.
async function start(){
 try{const raw=JSON.parse(document.querySelector('#public-bootstrap')?.textContent??'null');const initial=project(raw);if(initial)for(const value of Object.values(compactComponents(initial))){const text=canonical(value);components.set(await digest(text),value);}}catch{/* Invalid old HTML cannot authorize online data. */}
 await check();connectSite();
}
void start();
