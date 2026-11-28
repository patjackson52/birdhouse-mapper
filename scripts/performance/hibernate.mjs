// Native public sockets only. No cookies, workload polling, SQL or reconnects.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const privateRoot='/Volumes/FairbanksMigration/update-cache/';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
const fields=['markers','types','property','settings','branding','geometry','media','redirects'];
const configPath=process.env.PERF_HIBERNATE_CONFIG_FILE;
const evidence='memory/procedures/update-cache-hibernation.jsonl';
const state='.tmp-update-cache-hibernate-state.json';
let endpoints=[],phase='setup',quietSince=null,initial=null,terminal=false;
const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']':
 '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
function save(){fs.writeFileSync(state,JSON.stringify({script:'scripts/performance/hibernate.mjs',pid:process.pid,phase,quietSince,terminal,socketsOpen:endpoints.filter(e=>e.ws.readyState===WebSocket.OPEN).length,atUtc:new Date().toISOString()})+'\n',{mode:0o600});}
function emit(data){const row={schema:1,target:'update-cache',method:'same-native-websocket-natural-reconstruction-v1',atUtc:new Date().toISOString(),...data};fs.appendFileSync(evidence,JSON.stringify(row)+'\n');console.log(JSON.stringify(row));save();}
function pointer(v,c){if(v?.protocol!==1||typeof v.revision!=='string'||!/^[1-9][0-9]{0,17}$/.test(v.revision)||v.property!==c.expectedProperty||!hash.test(v.manifest)||Object.keys(v.components||{}).length!==8||fields.some(k=>typeof v.components[k]!=='string'||!hash.test(v.components[k])))throw Error();
 return {protocol:v.protocol,revision:v.revision,property:v.property,manifest:v.manifest,components:v.components,readyAt:v.readyAt,publishedAt:v.publishedAt,recovered:v.recovered};}
function binding(v,c){if(!Number.isSafeInteger(v?.epoch)||v.epoch<0||typeof v.sourceRevision!=='string'||v.property!==c.expectedProperty||!/^(?:0|[1-9][0-9]{0,17})$/.test(v.sourceRevision))throw Error();return {epoch:v.epoch,property:v.property,sourceRevision:v.sourceRevision};}
async function connect(kind){const url=new URL(kind==='directory'?'/public/site/events':'/public/map/events',origin);url.protocol='wss:';
 const ws=new WebSocket(url),endpoint={kind,ws,messages:0,closes:0};endpoints.push(endpoint);
 ws.addEventListener('message',()=>endpoint.messages++);ws.addEventListener('close',()=>{endpoint.closes++;save();});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error()),20000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error());},{once:true});});return endpoint;}
async function check(endpoint,c){if(endpoint.ws.readyState!==WebSocket.OPEN||endpoint.closes)throw Error();
 return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{endpoint.ws.removeEventListener('message',on);reject(Error());},20000);
  function on(event){try{const v=JSON.parse(event.data);if(!uuid.test(v.incarnation||''))return;
   if(endpoint.kind==='directory'&&v.type==='binding'){if(v.pending)throw Error();clearTimeout(timer);endpoint.ws.removeEventListener('message',on);resolve({incarnation:v.incarnation,value:binding(v.binding,c)});}
   else if(endpoint.kind==='property'&&v.type==='version'){clearTimeout(timer);endpoint.ws.removeEventListener('message',on);resolve({incarnation:v.incarnation,value:pointer(v.pointer,c)});}
  }catch{clearTimeout(timer);endpoint.ws.removeEventListener('message',on);reject(Error());}}
  endpoint.ws.addEventListener('message',on);endpoint.ws.send(JSON.stringify({type:'check',last:''}));});}
async function close(){
 const closed=Promise.all(endpoints.map(e=>e.ws.readyState===WebSocket.CLOSED?Promise.resolve():new Promise(resolve=>e.ws.addEventListener('close',resolve,{once:true}))));
 for(const e of endpoints)if(e.ws.readyState===WebSocket.OPEN||e.ws.readyState===WebSocket.CONNECTING)try{e.ws.close(1000,'completed');}catch{}
 let timer;await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(resolve,5000);})]);clearTimeout(timer);
 terminal=endpoints.every(e=>e.ws.readyState===WebSocket.CLOSED);phase=terminal?'closed':'close-incomplete';
 emit({phase,clientsClosed:terminal,reconnects:0});if(!terminal)process.exitCode=1;
}

async function main(){
 if(process.argv.slice(2).join(' ')!=='--run-authorized=yes'||!configPath||!fs.realpathSync(configPath).startsWith(privateRoot)||fs.statSync(configPath).mode&0o077||fs.existsSync(evidence))throw Error();
 const c=JSON.parse(fs.readFileSync(configPath,'utf8'));if(c.origin!==origin||!uuid.test(c.expectedProperty)||!uuid.test(c.workerVersion))throw Error();
 save();const pair=await Promise.all([connect('directory'),connect('property')]);initial=await Promise.all(pair.map(e=>check(e,c)));
 quietSince=new Date().toISOString();phase='quiet';const initialCounts=pair.map(e=>e.messages);
 emit({phase:'quiet-started',quietSince,workerVersion:c.workerVersion,socketsOpen:2,serverChecks:2,reconnects:0,initialPointerAndBindingVerified:true});
 const lines=readline.createInterface({input:process.stdin,terminal:false});
 for await(const line of lines){if(line==='status'){emit({phase:'quiet-status',quietSince,socketsOpen:pair.filter(e=>e.ws.readyState===WebSocket.OPEN).length,applicationMessagesSinceQuiet:pair.reduce((n,e,i)=>n+e.messages-initialCounts[i],0),reconnects:0});continue;}
  if(line==='check'){const started=new Date().toISOString(),before=pair.map(e=>e.messages),after=await Promise.all(pair.map(e=>check(e,c)));
   phase='rechecked';emit({phase:'reconstruction-observed',quietSince,checkStartedAtUtc:started,quietDurationMs:Date.parse(started)-Date.parse(quietSince),sameSocketsRetained:pair.every(e=>!e.closes&&e.ws.readyState===WebSocket.OPEN),
    directoryIncarnationChanged:initial[0].incarnation!==after[0].incarnation,propertyIncarnationChanged:initial[1].incarnation!==after[1].incarnation,
    bindingUnchanged:canonical(initial[0].value)===canonical(after[0].value),pointerUnchanged:canonical(initial[1].value)===canonical(after[1].value),
    applicationMessagesBeforeCheck:before.reduce((n,v,i)=>n+v-initialCounts[i],0),reconnects:0,workerVersion:c.workerVersion});continue;}
  if(line==='close'){await close();lines.close();return;}throw Error();
 }
 await close();
}
main().catch(async()=>{phase='failed';emit({phase,reason:'native-socket-proof-not-verified',reconnects:0});await close();process.exitCode=1;});
