// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { publicDigest } from '../native-contract';
import { acceptNativeOfflineView, blockNativeOfflineView, nativeDocumentCache, nativeRasterCache,
  saveNativeDocument, savedNativeDocument, saveNativeRaster, savedNativeRaster,
  nativeOfflineBarrier, denyNativeDocument, clearNativeOfflineCache, refreshNativeOfflineDocument } from '../offline';
import { view } from './fixture';

const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
class Cache {
  values=new Map<string,Response>();
  key(request:Request|string){return typeof request==='string'?new URL(request,origin).href:request.url;}
  async put(request:Request|string,response:Response){this.values.set(this.key(request),response.clone());}
  async match(request:Request|string){return this.values.get(this.key(request))?.clone();}
  async delete(request:Request|string){return this.values.delete(this.key(request));}
  async keys(){return Array.from(this.values.keys()).map(key=>new Request(key));}
}
let buckets:Map<string,Cache>;
beforeEach(()=>{
  buckets=new Map();let tail=Promise.resolve();
  vi.stubGlobal('location',new URL(origin));
  vi.stubGlobal('navigator',{locks:{request:(_name:string,work:()=>Promise<unknown>)=>{
    const result=tail.then(work);tail=result.then(()=>undefined,()=>undefined);return result;
  }}});
  vi.stubGlobal('caches',{open:async(name:string)=>{let cache=buckets.get(name);if(!cache){cache=new Cache();buckets.set(name,cache);}return cache;},delete:async(name:string)=>buckets.delete(name)});
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const document=(rev:string)=>new Response('<!doctype html><html>Original public '+rev+'</html>',{headers:{
  'content-type':'text/html','x-public-prepared':'native','x-public-revision':rev,'x-public-build':'native-test-build'}});

it('prunes a restrictive accepted view and rejects both late old puts and old-tab revision rollback',async()=>{
  const bytes=new Uint8Array(await readFile('public/defaults/logos/icon-192.png')),hash=await publicDigest(bytes);
  const request=new Request(origin+'/public/ui/media/'+hash);
  const raster=()=>new Response(new Uint8Array(bytes),{headers:{'content-type':'image/png','x-public-media':'native','x-public-revision':'42'}});
  const initial=view();initial.photoUrls={'fixture':'/public/ui/media/'+hash};initial.rows.photos=[];
  await acceptNativeOfflineView(initial);await saveNativeDocument('/map',document('42'));await saveNativeRaster(request,raster());
  expect(await savedNativeDocument('/map')).toBeDefined();expect(await savedNativeRaster(request)).toBeDefined();
  const restricted=view('43');restricted.rows.photos=[];restricted.photoUrls={};
  await acceptNativeOfflineView(restricted);
  expect(await savedNativeDocument('/map')).toBeUndefined();expect(await savedNativeRaster(request)).toBeUndefined();
  await saveNativeDocument('/map',document('42'));await saveNativeRaster(request,raster());
  expect(buckets.get(nativeDocumentCache)!.values.size).toBe(0);expect(buckets.get(nativeRasterCache)!.values.size).toBe(0);
  await saveNativeDocument('/map',document('43'));expect(await acceptNativeOfflineView(initial)).toBe(false);
  expect((await savedNativeDocument('/map'))?.headers.get('x-public-revision')).toBe('43');
  // Simulate a legacy active worker which does not use the new write guard.
  await buckets.get(nativeDocumentCache)!.put(origin+'/map',document('42'));
  await buckets.get(nativeRasterCache)!.put(request,raster());
  expect(await savedNativeDocument('/map')).toBeUndefined();expect(await savedNativeRaster(request)).toBeUndefined();
});

it('keeps pending/withdrawn data closed and ignores an older delayed denial after a newer accepted view',async()=>{
  const initial=view();await acceptNativeOfflineView(initial);await saveNativeDocument('/map',document('42'));
  const before=await nativeOfflineBarrier();
  await blockNativeOfflineView(initial);expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(initial,before)).toBe(false);
  expect(await savedNativeDocument('/map')).toBeUndefined();
  // A new check after pending can legitimately recover a rolled-back write.
  await acceptNativeOfflineView(initial,await nativeOfflineBarrier());expect(await savedNativeDocument('/map')).toBeDefined();
  await blockNativeOfflineView({...initial,revision:'43'},true);
  await saveNativeDocument('/map',document('42'));expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(initial)).toBe(false);
  const next=view('44');await acceptNativeOfflineView(next);await saveNativeDocument('/map',document('44'));
  await blockNativeOfflineView({...initial,revision:'43'},true);
  expect((await savedNativeDocument('/map'))?.headers.get('x-public-revision')).toBe('44');
});

it('records a removed-page denial before a delayed old successful navigation can write HTML',async()=>{
  await acceptNativeOfflineView(view());await saveNativeDocument('/custom',document('42'));
  await denyNativeDocument('/custom',new Response(null,{status:404,headers:{'x-public-revision':'43'}}));
  await saveNativeDocument('/custom',document('42'));
  expect(await savedNativeDocument('/custom')).toBeUndefined();
  expect(await acceptNativeOfflineView(view(),await nativeOfflineBarrier())).toBe(false);
  await acceptNativeOfflineView(view('44'),await nativeOfflineBarrier());await saveNativeDocument('/custom',document('44'));
  await denyNativeDocument('/custom',new Response(null,{status:404,headers:{'x-public-revision':'43'}}));
  expect((await savedNativeDocument('/custom'))?.headers.get('x-public-revision')).toBe('44');
});

it('blocks offline reopening after a neutral pending document, including before a first view is accepted',async()=>{
  const before=await nativeOfflineBarrier();
  await denyNativeDocument('/map',new Response(null,{status:503}));
  expect(await acceptNativeOfflineView(view(),before)).toBe(false);
  await acceptNativeOfflineView(view(),await nativeOfflineBarrier());await saveNativeDocument('/map',document('42'));
  await denyNativeDocument('/map',new Response(null,{status:503,headers:{'x-public-revision':'42'}}));
  await saveNativeDocument('/map',document('42'));
  expect(await savedNativeDocument('/map')).toBeUndefined();
  await acceptNativeOfflineView(view(),await nativeOfflineBarrier());await saveNativeDocument('/map',document('42'));
  expect(await savedNativeDocument('/map')).toBeDefined();
});

it('failure cleanup preserves the newest authority and invalidates older requests across tabs',async()=>{
  await acceptNativeOfflineView(view('44'));await saveNativeDocument('/map',document('44'));
  const before=await nativeOfflineBarrier();await clearNativeOfflineCache();
  expect(await acceptNativeOfflineView(view('43'),await nativeOfflineBarrier())).toBe(false);
  expect(await acceptNativeOfflineView(view('44'),before)).toBe(false);
  expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(view('44'),await nativeOfflineBarrier())).toBe(true);
});

it.each([404,503])('records a background document denial (%s) through the same offline guard',async(status)=>{
  await acceptNativeOfflineView(view());await saveNativeDocument('/map',document('42'));
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(null,{status,headers:{'x-public-revision':'43'}}));
  expect(await refreshNativeOfflineDocument(view(),'/map',()=>true)).toBe('blocked');
  await saveNativeDocument('/map',document('42'));expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(view(),await nativeOfflineBarrier())).toBe(false);
});

it('recovers a newly published revision after withdrawal without coupling the old withdrawal to a later pending revision',async()=>{
  await blockNativeOfflineView(view('43'),true);await blockNativeOfflineView(view('44'));
  expect(await acceptNativeOfflineView(view('43'),await nativeOfflineBarrier())).toBe(false);
  expect(await acceptNativeOfflineView(view('44'),await nativeOfflineBarrier())).toBe(true);
});

it('a newer explicit raster withdrawal blocks older page reopening until the current view is checked',async()=>{
  const initial=view();await acceptNativeOfflineView(initial);await saveNativeDocument('/map',document('42'));
  const request=new Request(origin+'/public/ui/media/'+'a'.repeat(64));
  await saveNativeRaster(request,new Response(null,{status:410,headers:{'x-public-revision':'43'}}));
  expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(initial)).toBe(false);
  const restricted=view('43');restricted.rows.photos=[];restricted.photoUrls={};
  await acceptNativeOfflineView(restricted);await saveNativeDocument('/map',document('43'));
  expect(await savedNativeDocument('/map')).toBeDefined();
});

it('a witnessed image-only pending response blocks offline reopening and invalidates a held current check',async()=>{
  await acceptNativeOfflineView(view());await saveNativeDocument('/map',document('42'));
  const before=await nativeOfflineBarrier(),request=new Request(origin+'/public/ui/media/'+'b'.repeat(64));
  await saveNativeRaster(request,new Response(null,{status:503}));
  expect(await savedNativeDocument('/map')).toBeDefined(); // Generic storage failure is not a publication witness.
  await saveNativeRaster(request,new Response(null,{status:503,headers:{'x-public-revision':'42'}}));
  expect(await savedNativeDocument('/map')).toBeUndefined();
  expect(await acceptNativeOfflineView(view(),before)).toBe(false);
  expect(await acceptNativeOfflineView(view(),await nativeOfflineBarrier())).toBe(true);
});
