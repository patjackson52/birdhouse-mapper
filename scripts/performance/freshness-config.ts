import { UPDATE_CACHE_ORIGIN } from './target-guards';
import type { ExpectedMarker } from './prepared-client';
export type FreshnessConfig = {
  schema: 1; target: 'update-cache'; series: 'update-cache-freshness-final'; origin: string; apiOrigin: string;
  anonKey: string; accessToken: string; publicationFence: string;
  orgId: string; propertyId: string; itemTypeId: string; marker: ExpectedMarker;
  markerNames: string[]; namePrefix: string; positions: { latitude: number; longitude: number }[];
  profile: 'desktop' | 'mobile4g'; location: 'local'; timeoutMs: number;
  initialRecord: Record<string,unknown>; expectedMarkers: ExpectedMarker[]; runId: string;
};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function freshnessConfig(value:unknown):FreshnessConfig {
  const raw=value as {target?:unknown;protocol?:unknown;origin?:unknown;apiOrigin?:unknown;
    credentials?:{anonKey:string;accessToken:string;publicationSecret:string};
    fixture?:{runId:string;orgId:string;propertyId:string;itemId:string;itemTypeId:string;initialRecord:Record<string,unknown>;
      expectedMarkers:ExpectedMarker[];positions:{latitude:number;longitude:number}[]};profile?:unknown;location?:unknown};
  const f=raw?.fixture,credentials=raw?.credentials;
  if(raw?.target!=='update-cache'||raw.protocol!=='durable-public-v1'||!f||!credentials)throw Error('invalid isolated freshness configuration');
  const c={schema:1,target:'update-cache',series:'update-cache-freshness-final',origin:raw.origin,apiOrigin:raw.apiOrigin,
    anonKey:credentials.anonKey,accessToken:credentials.accessToken,publicationFence:credentials.publicationSecret,
    orgId:f.orgId,propertyId:f.propertyId,itemTypeId:f.itemTypeId,marker:{id:f.itemId,name:f.initialRecord?.name,
      status:f.initialRecord?.status,latitude:f.initialRecord?.latitude,longitude:f.initialRecord?.longitude},
    markerNames:f.expectedMarkers?.map(m=>m.name),expectedMarkers:f.expectedMarkers,initialRecord:f.initialRecord,runId:f.runId,
    namePrefix:'Performance fixture '+f.runId?.slice(0,8),positions:f.positions,profile:raw.profile,location:raw.location,timeoutMs:30000} as FreshnessConfig;
  const api=URL.canParse(c.apiOrigin)?new URL(c.apiOrigin):null;
  if(c.origin!==UPDATE_CACHE_ORIGIN||!api||api.origin!==c.apiOrigin||api.protocol!=='https:'||api.username||api.password||
    !/^fairbanks-compat-cache-[a-z0-9-]+\.(?:us-east1|a)\.run\.app$/.test(api.hostname)||
    ![c.orgId,c.propertyId,c.itemTypeId,c.marker.id,c.runId].every(v=>typeof v==='string'&&id.test(v))||
    ![c.anonKey,c.accessToken,c.publicationFence].every(v=>typeof v==='string'&&v.length>=16&&v.length<=8192)||
    !['desktop','mobile4g'].includes(c.profile)||c.location!=='local'||
    !Array.isArray(c.expectedMarkers)||c.expectedMarkers.length!==8||new Set(c.expectedMarkers.map(m=>m.id)).size!==8||
    c.expectedMarkers.some(m=>!id.test(m.id)||!position(m)||!['active','planned','damaged'].includes(m.status))||
    c.markerNames.some(v=>typeof v!=='string'||!v.trim()||v.length>500)||new Set(c.markerNames).size!==8||
    !c.expectedMarkers.some(m=>m.id===c.marker.id&&Object.keys(c.marker).every(k=>m[k as keyof ExpectedMarker]===c.marker[k as keyof ExpectedMarker]))||
    !['active','planned','damaged'].includes(c.marker.status)||!position(c.marker)||
    !Array.isArray(c.positions)||c.positions.length!==2||c.positions.some(p=>!position(p))||
    c.positions[0].latitude===c.positions[1].latitude&&c.positions[0].longitude===c.positions[1].longitude)
    throw Error('invalid isolated freshness configuration');
  canonicalMarker([f.initialRecord],c,c.marker);
  return c;
}
function position(v:{latitude:number;longitude:number}|undefined) {
  return !!v&&typeof v.latitude==='number'&&Number.isFinite(v.latitude)&&Math.abs(v.latitude)<=90&&
    typeof v.longitude==='number'&&Number.isFinite(v.longitude)&&Math.abs(v.longitude)<=180;
}
export function mutationFor(c:FreshnessConfig,current:ExpectedMarker,trial:number) {
  if(!Number.isInteger(trial)||trial<1||trial>101)throw Error('invalid normal trial');
  // Predeclared interleaving: five name, three status and two position edits per ten trials.
  const slot=(trial-1)%10;
  const operation=slot<5?'marker-name':slot<8?'marker-status':'marker-position';
  let patch:Partial<ExpectedMarker>;
  if(operation==='marker-name')patch={name:c.namePrefix+' '+trial};
  else if(operation==='marker-status')patch={status:current.status==='active'?'planned':current.status==='planned'?'damaged':'active'};
  else patch={...c.positions[current.latitude===c.positions[0].latitude&&current.longitude===c.positions[0].longitude?1:0]};
  if(Object.entries(patch).every(([k,v])=>current[k as keyof ExpectedMarker]===v))throw Error('normal mutation is unchanged');
  return {operation:operation as 'marker-name'|'marker-status'|'marker-position',patch,expected:{...current,...patch}};
}
export function canonicalMarker(value:unknown,c:FreshnessConfig,expected:ExpectedMarker) {
  if(!Array.isArray(value)||value.length!==1)throw Error('write acknowledgement lacks one canonical row');
  const row=value[0] as Record<string,unknown>;
  if(row.id!==c.marker.id||row.property_id!==c.propertyId||row.org_id!==c.orgId||row.item_type_id!==c.itemTypeId||
    Object.keys(c.initialRecord).some(k=>!Object.prototype.hasOwnProperty.call(row,k))||
    Object.entries(expected).some(([k,v])=>row[k]!==v))throw Error('canonical acknowledgement differs from fixture intent');
  return {...expected};
}
export function reconcileObserverResume(c:FreshnessConfig,value:unknown):ExpectedMarker {
  const rows=value as {trial:number;state:string;patch?:unknown;expected?:Record<string,unknown>;
    canonical?:Record<string,unknown>;receipt?:{state?:unknown}}[];
  if(!Array.isArray(rows)||!rows.length||rows.length%3!==0||rows.length>300)
    throw Error('resume requires complete known committed history');
  let marker={...c.marker};
  for(let i=0;i<rows.length;i+=3){const trial=i/3+1,batch=rows.slice(i,i+3);
    if(batch.some(r=>r.trial!==trial)||batch.map(r=>r.state).join('|')!=='intent|committed|measured'||batch[2].receipt?.state!=='published')
      throw Error('resume requires complete known committed history');
    const plan=mutationFor(c,marker,trial),required=plan.expected;
    if(JSON.stringify(batch[0].patch)!==JSON.stringify(plan.patch)||Object.keys(required).some(k=>
      batch[0].expected?.[k]!==required[k as keyof ExpectedMarker]||batch[1].canonical?.[k]!==required[k as keyof ExpectedMarker]))
      throw Error('resume canonical witness disagrees with original intent');
    marker=required;
  }
  return marker;
}
