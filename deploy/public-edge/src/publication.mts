import { project, type Snapshot, uuid, opaque } from './snapshot.mts';

export type BaseComponentName = 'markers' | 'types' | 'property' | 'settings' | 'branding' | 'geometry' | 'media' | 'redirects';
export type ComponentName = BaseComponentName | 'native' | 'nativeGeometry';
export type Body = { hash: string; kind: ComponentName | 'map'; json: string };
export type Manifest = { protocol: 1; revision: string; property: string; components: Record<BaseComponentName,string> & Partial<Record<'native'|'nativeGeometry',string>> };
export type Prepared = { revision: string; property: string; manifest: Manifest; bodies: Body[]; snapshot: Snapshot };
const encoder = new TextEncoder();
export async function digest(value: string) {
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function revision(value: unknown): string {
 if (typeof value !== 'string' || !/^[1-9][0-9]{0,17}$/.test(value)) throw Error('Invalid publication revision');
 return value;
}
// Stable key ordering makes independent component hashes reusable across SQL/JSON transports.
export function canonical(value: unknown): string {
 if (value === null || typeof value !== 'object') return JSON.stringify(value);
 if (Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
 const object=value as Record<string,unknown>;
 return '{'+Object.keys(object).sort().map(k=>JSON.stringify(k)+':'+canonical(object[k])).join(',')+'}';
}
function geometries(raw: unknown) {
 if (!Array.isArray(raw) || raw.length>100) throw Error('Invalid public layers');
 return raw.map((entry: unknown)=>{
  if (!entry || typeof entry!=='object') throw Error('Invalid layer');
  const l=entry as Record<string,unknown>;
  if (typeof l.id!=='string'||!uuid.test(l.id)||typeof l.name!=='string'||l.name.length>500||
   typeof l.color!=='string'||!/^#[a-f0-9]{6}$/i.test(l.color)||typeof l.opacity!=='number'||l.opacity<0||l.opacity>1||
   typeof l.visible_default!=='boolean') throw Error('Invalid layer display');
  const g=l.geojson as {type?:unknown;features?:unknown};
  if (g?.type!=='FeatureCollection'||!Array.isArray(g.features)||g.features.length>10000) throw Error('Invalid geometry');
  let coordinates=0;
  function position(value:unknown):number[]{
   if(++coordinates>500000 || !Array.isArray(value) || value.length<2 || value.length>3 ||
    value.some(v=>typeof v!=='number'||!Number.isFinite(v)) || Math.abs(value[0])>180 || Math.abs(value[1])>90 ||
    value.length===3&&Math.abs(value[2])>1000000)throw Error('Invalid position');
   return value as number[];
  }
  function list<T>(value:unknown,min:number,child:(v:unknown)=>T):T[]{
   if(!Array.isArray(value)||value.length<min||value.length>500000)throw Error('Invalid geometry structure');return value.map(child);
  }
  function line(value:unknown){return list(value,2,position);}
  function ring(value:unknown){const points=list(value,4,position);if(canonical(points[0])!==canonical(points[points.length-1]))throw Error('Unclosed polygon ring');return points;}
  function polygon(value:unknown){return list(value,1,ring);}
  function coords(type:string,value:unknown):unknown{
   switch(type){case 'Point':return position(value);case 'MultiPoint':return list(value,1,position);case 'LineString':return line(value);case 'MultiLineString':return list(value,1,line);case 'Polygon':return polygon(value);case 'MultiPolygon':return list(value,1,polygon);default:throw Error('Invalid geometry type');}
  }
  const features=g.features.map((f: unknown)=>{
   const geometry=(f as {geometry?:{type?:unknown;coordinates?:unknown}})?.geometry;
   if(!geometry||!['Point','MultiPoint','LineString','MultiLineString','Polygon','MultiPolygon'].includes(String(geometry.type)))throw Error('Invalid geometry type');
   return {type:'Feature',properties:{},geometry:{type:geometry.type,coordinates:coords(String(geometry.type),geometry.coordinates)}};
  });
  return {id:l.id,name:l.name,color:l.color,opacity:l.opacity,visible_default:l.visible_default,geojson:{type:'FeatureCollection',features}};
 });
}
export function compactComponents(snapshot:Snapshot) {
 const {mapAllowed,...property}=snapshot.property;
 return {markers:snapshot.markers,types:snapshot.types,property,settings:{mapAllowed},branding:{landing:snapshot.landing},media:snapshot.media};
}
export async function prepare(raw: unknown): Promise<Prepared|null> {
 const value=raw as {revision?:unknown;snapshot?:unknown;geometry?:unknown;redirects?:unknown;openIntents?:unknown};
 const rev=revision(value.revision);
 if(value.openIntents!==0)throw Error('Write intent remains open');
 const snapshot=project(value.snapshot);
 if(!snapshot)return null;
 if(encoder.encode(canonical(snapshot)).length>500000)throw Error('Compact snapshot exceeds bound');
 const geometry=geometries(value.geometry);
 if(!Array.isArray(value.redirects)||value.redirects.length>10000||value.redirects.some(v=>typeof v!=='string'||!/^[a-z0-9][a-z0-9-]{0,159}$/.test(v)))throw Error('Invalid public redirects');
 const components: Record<BaseComponentName,unknown>={...compactComponents(snapshot),geometry,redirects:value.redirects};
 const bodies: Body[]=await Promise.all((Object.entries(components) as [ComponentName,unknown][]).map(async([kind,data])=>{
  const json=canonical(data);if(encoder.encode(json).length>8_000_000)throw Error('Public component too large');
  return {kind,json,hash:await digest(json)};
 }));
 const manifest: Manifest={protocol:1,revision:rev,property:snapshot.property.id,components:Object.fromEntries(bodies.map(b=>[b.kind,b.hash])) as Manifest['components']};
 const json=canonical(manifest);bodies.push({kind:'map',hash:await digest(json),json});
 return {revision:rev,property:snapshot.property.id,manifest,bodies,snapshot};
}
export function bodyPath(hash: string) {if(!opaque.test(hash))throw Error('Invalid body hash');return '/public/map/body/'+hash+'.json';}
