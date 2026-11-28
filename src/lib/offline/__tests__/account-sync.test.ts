import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OfflineDatabase } from '../db';
import { enqueueMutation, getRunnablePendingCount } from '../mutations';
import { processOutboundQueue, syncPropertyData } from '../sync-engine';

const state=vi.hoisted(()=>({subject:'actor-a',allowed:true}));
vi.mock('../account-identity',()=>({accountIsolationEnabled:()=>true,
  currentOfflineIdentity:async()=>state.subject?{subject:state.subject,fingerprint:'session'}:null}));
vi.mock('../account-client',()=>({ensureAccountClient:async(db:OfflineDatabase,client:SupabaseClient)=>
  state.allowed && db.actorUserId===state.subject?client:null}));
const input={table:'items',operation:'update' as const,record_id:'row',payload:{name:'Pending'},org_id:'org',property_id:'property'};
type Result={data:unknown;error:null|{message:string;code?:string}};
type Call={table:string;operation:string;filters:Array<[string,unknown]>;payload?:unknown;selection?:string};
function server(resolve:(call:Call)=>Result|Promise<Result>) {
  const calls:Call[]=[];
  const from=vi.fn((table:string)=>{
    const call:Call={table,operation:'read',filters:[]};calls.push(call);
    const builder={
      select:(selection?:string)=>{call.selection=selection;return builder;},
      insert:(payload:unknown)=>{call.operation='insert';call.payload=payload;return builder;},
      update:(payload:unknown)=>{call.operation='update';call.payload=payload;return builder;},
      delete:()=>{call.operation='delete';return builder;},
      eq:(key:string,value:unknown)=>{call.filters.push([key,value]);return builder;},
      gte:()=>builder,
      single:()=>Promise.resolve(resolve(call)),maybeSingle:()=>Promise.resolve(resolve(call)),
      then:(yes:(value:Result)=>unknown,no?:(reason:unknown)=>unknown)=>Promise.resolve(resolve(call)).then(yes,no),
    };return builder;
  });
  const client={from,rpc:vi.fn().mockResolvedValue({data:true,error:null})} as unknown as SupabaseClient;
  return {client,calls,from};
}

describe('Account-bound synchronization',()=>{
  let db:OfflineDatabase;
  beforeEach(async()=>{
    state.subject='actor-a';state.allowed=true;
    db=new OfflineDatabase('birdhousemapper-account-sync-tests','actor-a');await db.delete();
    db=new OfflineDatabase('birdhousemapper-account-sync-tests','actor-a');
    const locks=new Set<string>();
    Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async(name:string,_opts:unknown,fn:(lock:object|null)=>unknown)=>{
      if (locks.has(name)) return fn(null);
      locks.add(name);try{return await fn({name});}finally{locks.delete(name);}
    }}});
  });

  it('never replays another actor or unknown legacy mutation',async()=>{
    await db.mutation_queue.bulkPut(['actor-b',undefined].map((actor_user_id,index)=>({
      ...input,id:'unknown-'+index,actor_user_id,created_at:index,status:'pending',retry_count:0,error:null,
    })));
    const api=server(()=>({data:[{id:'row',org_id:'org',property_id:'property'}],error:null}));
    expect((await processOutboundQueue(db,api.client)).processed).toBe(0);
    expect(api.from).not.toHaveBeenCalled();expect(await db.mutation_queue.count()).toBe(2);
  });

  it('stops when the active account changes or its verified client expires',async()=>{
    await enqueueMutation(db,input);const api=server(()=>({data:[{id:'row',org_id:'org',property_id:'property'}],error:null}));
    state.subject='actor-b';await processOutboundQueue(db,api.client);expect(api.from).not.toHaveBeenCalled();
    state.subject='actor-a';state.allowed=false;await processOutboundQueue(db,api.client);
    expect(api.from).not.toHaveBeenCalled();expect(await db.mutation_queue.count()).toBe(1);
  });

  it('retains a zero-row RLS rejection and its later FIFO entries',async()=>{
    const first=await enqueueMutation(db,input);await enqueueMutation(db,{...input,record_id:'later'});
    const api=server(()=>({data:[],error:null}));
    const result=await processOutboundQueue(db,api.client);
    expect(result.failed).toBe(1);expect(result.processed).toBe(0);expect(api.calls).toHaveLength(1);
    expect(api.calls[0].filters).toEqual([['id','row'],['org_id','org'],['property_id','property']]);
    expect((await db.mutation_queue.get(first))?.status).toBe('failed');expect(await db.mutation_queue.count()).toBe(2);
  });

  it('recovers an interrupted own claim without touching other in-flight work',async()=>{
    const id=await enqueueMutation(db,input);await db.mutation_queue.update(id,{status:'in_flight'});
    await db.mutation_queue.put({...input,id:'other',actor_user_id:'actor-b',created_at:0,status:'in_flight',retry_count:0,error:null});
    expect(await getRunnablePendingCount(db)).toBe(1);
    const api=server(()=>({data:[{id:'row',org_id:'org',property_id:'property'}],error:null}));
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    expect((await db.mutation_queue.get('other'))?.status).toBe('in_flight');
  });

  it('uses one browser lock across concurrent tabs',async()=>{
    await enqueueMutation(db,input);let release!:(result:Result)=>void;
    const response=new Promise<Result>(r=>{release=r;});const api=server(()=>response);
    const first=processOutboundQueue(db,api.client);await vi.waitFor(()=>expect(api.from).toHaveBeenCalledTimes(1));
    expect((await processOutboundQueue(db,api.client)).processed).toBe(0);
    release({data:[{id:'row',org_id:'org',property_id:'property'}],error:null});expect((await first).processed).toBe(1);
    expect(api.from).toHaveBeenCalledTimes(1);
  });

  it('installs canonical server values immediately without waiting for inbound synchronization',async()=>{
    await enqueueMutation(db,input);
    const canonical={id:'row',org_id:'org',property_id:'property',name:'Server normalized',updated_at:'2026-11-28T18:00:00Z'};
    const api=server(()=>({data:[canonical],error:null}));
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    expect(api.calls[0].selection).toBe('*');
    expect(await db.items.get('row')).toMatchObject(canonical);
    expect(await db.mutation_queue.count()).toBe(0);
  });

  it('overlays a newer pending edit over the confirmed canonical row and preserves its queue',async()=>{
    await enqueueMutation(db,input);
    let late='';
    const api=server(async()=>{
      late=await enqueueMutation(db,{...input,payload:{name:'Newer unsent'}});
      return {data:[{id:'row',org_id:'org',property_id:'property',name:'Canonical first',updated_at:'server-version'}],error:null};
    });
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    expect(await db.items.get('row')).toMatchObject({name:'Newer unsent',updated_at:'server-version'});
    expect((await db.mutation_queue.get(late))?.status).toBe('pending');
  });

  it('authorizes an empty replace-all with its composite parent key',async()=>{
    await enqueueMutation(db,{...input,table:'item_entities',operation:'delete',payload:{item_id:'row'}});
    const api=server(call=>({data:call.table==='items'?{id:'row',created_by:'actor-a'}:[],error:null}));
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    expect(api.calls[1].selection).toBe('item_id,entity_id');
    expect(api.calls[1].filters).toEqual([['item_id','row'],['org_id','org']]);
  });

  it('does not drop an exact-id deletion when RLS returns zero rows',async()=>{
    await enqueueMutation(db,{...input,operation:'delete',payload:{id:'row'}});
    const api=server(()=>({data:[],error:null}));expect((await processOutboundQueue(db,api.client)).failed).toBe(1);
    expect(await db.mutation_queue.count()).toBe(1);
  });

  it('reconciles a lost insert acknowledgement only for identical visible payload and scope',async()=>{
    const payload={id:'row',name:'Pending',org_id:'org',property_id:'property'};
    await enqueueMutation(db,{...input,operation:'insert',payload});
    const api=server(call=>call.operation==='insert'?{data:null,error:{message:'Duplicate',code:'23505'}}:{data:payload,error:null});
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    await enqueueMutation(db,{...input,operation:'insert',payload:{...payload,name:'Different'}});
    expect((await processOutboundQueue(db,api.client)).failed).toBe(1);
    expect(await db.mutation_queue.count()).toBe(1);
  });

  it.each(['pending','in_flight'] as const)('keeps %s edits and photo blobs during a newer inbound refresh',async(status)=>{
    const id=await enqueueMutation(db,input);
    await db.mutation_queue.update(id,{status});
    await db.items.put({id:'row',name:'Pending',org_id:'org',property_id:'property',_synced_at:'2026-01-01',
      item_type_id:'type',status:'active',latitude:0,longitude:0,description:null,custom_field_values:{},
      created_at:'2026-01-01',updated_at:'2026-01-01',created_by:'actor-a'});
    await db.photo_blobs.put({id:'photo',mutation_id:id,item_id:'row',update_id:null,is_primary:false,
      filename:'fixture',blob:new Blob(['fixture']),created_at:0});
    const api=server(call=>({data:call.table==='items'?[{id:'row',name:'Server',updated_at:new Date(Date.now()+60000).toISOString()}]:[],error:null}));
    await syncPropertyData(db,api.client,'property','org');
    expect((await db.items.get('row'))?.name).toBe('Pending');
    expect(await db.mutation_queue.get(id)).toBeDefined();expect(await db.photo_blobs.get('photo')).toBeDefined();
  });

  it.each(['attachment denied','parent denied'])('preserves photos without publishing bytes when %s',async(reason)=>{
    const id=await enqueueMutation(db,input);
    await db.photo_blobs.put({id:'photo',mutation_id:id,item_id:'row',update_id:null,is_primary:false,
      filename:'fixture',blob:new Blob(['fixture']),created_at:0});
    const api=server(()=>({data:[],error:null}));const upload=vi.fn();
    Object.assign(api.client,{rpc:vi.fn((name:string)=>Promise.resolve({error:null,
      data:name==='offline_field_scope'?{canUpload:true}:reason!=='attachment denied'})),
      storage:{from:()=>({upload})}});
    expect((await processOutboundQueue(db,api.client)).failed).toBe(1);
    expect(upload).not.toHaveBeenCalled();expect(await db.photo_blobs.get('photo')).toBeDefined();
    expect(await db.mutation_queue.get(id)).toBeDefined();
  });

  it('verifies the parent write before uploading to an opaque retry-stable photo path',async()=>{
    const id=await enqueueMutation(db,input),order:string[]=[];
    await db.photo_blobs.put({id:'photo',mutation_id:id,item_id:'row',update_id:null,is_primary:false,
      filename:'fixture',blob:new Blob(['fixture']),created_at:0});
    const api=server(call=>{
      if (call.operation==='update') {order.push('parent');return {data:[{id:'row',org_id:'org',property_id:'property'}],error:null};}
      if (call.table==='photos') {order.push('photo');return {data:call.payload,error:null};}
      return {data:{id:'row'},error:null};
    });
    const upload=vi.fn(async(_path:string,_blob:Blob)=>{order.push('upload');return {error:null};});
    Object.assign(api.client,{rpc:vi.fn((name:string)=>Promise.resolve({error:null,data:name==='offline_field_scope'?{canUpload:true}:true})),
      storage:{from:()=>({upload})}});
    expect((await processOutboundQueue(db,api.client)).processed).toBe(1);
    expect(order).toEqual(['parent','upload','photo']);expect(upload.mock.calls[0][0]).toBe('org/row/photo');
    expect(await db.photo_blobs.count()).toBe(0);expect((await db.photos.get('photo'))?.storage_path).toBe('org/row/photo');
  });
});
