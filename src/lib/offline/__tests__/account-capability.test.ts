import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { getOfflineDb, setOfflineActor } from '../db';
import type { OfflineCapabilityRecord } from '../account-types';
import { forgetOfflineCapabilities, listOfflineProperties, loadOfflineCapability, queueOfflineItemEdit, refreshOfflineCapabilities } from '../account-capability';
import { enqueueMutation, getPendingCount, getRunnablePendingCount } from '../mutations';

const state=vi.hoisted(()=>({identity:null as {subject:string;fingerprint:string}|null}));
vi.mock('../account-identity',()=>({accountIsolationEnabled:()=>true,
  currentOfflineIdentity:async()=>state.identity,announceOfflineIdentityChange:vi.fn()}));
const A='10000000-0000-4000-8000-000000000001',B='10000000-0000-4000-8000-000000000002';
const property='20000000-0000-4000-8000-000000000001',org='30000000-0000-4000-8000-000000000001';
const item='40000000-0000-4000-8000-000000000001',type='50000000-0000-4000-8000-000000000001';
function record(subject=A):OfflineCapabilityRecord {
  return {schema:1,id:property,subject,sessionFingerprint:'saved-session',site:location.origin,orgId:org,propertyId:property,
    property:{name:'Saved field',slug:'saved-field',lat:45,lng:-93,zoom:13},
    permissions:{canEditAny:true,canEditOwn:false,canCreate:false},
    items:[{id:item,name:'Original',latitude:45,longitude:-93,item_type_id:type,created_by:A,status:'active'}],
    types:[{id:type,name:'Fixture type',icon:null}],issuedAt:Date.now(),expiresAt:Date.now()+60000,pendingCount:0};
}
const edit={name:'Pending A',latitude:45.1,longitude:-93.1,status:'damaged' as const};
const change={table:'items',operation:'update' as const,record_id:item,payload:{name:'Unknown'},org_id:org,property_id:property};
function envelope(value:OfflineCapabilityRecord) {
  return Response.json({subject:value.subject,sessionFingerprint:value.sessionFingerprint,capabilities:[value]});
}
function deferred<T>() {let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}

describe('Account-bound offline projection',()=>{
  beforeEach(async()=>{
    vi.restoreAllMocks();state.identity={subject:A,fingerprint:'saved-session'};setOfflineActor(A);
    for (const subject of [A,B,null]) {const db=getOfflineDb(subject);await db.open();await Promise.all(db.tables.map(t=>t.clear()));}
    await getOfflineDb(A).account_capabilities.put(record());
  });

  it('keeps the minimal projection separate from canonical item rows and legacy work',async()=>{
    const db=getOfflineDb(A);
    expect(await db.items.count()).toBe(0);
    expect((await loadOfflineCapability())?.items).toHaveLength(1);
    await db.mutation_queue.put({...change,id:'unknown',created_at:0,status:'pending',retry_count:0,error:null});
    await queueOfflineItemEdit((await loadOfflineCapability())!,item,edit);
    expect(await db.items.count()).toBe(0);
    expect((await loadOfflineCapability())?.items[0].name).toBe('Pending A');
    expect((await loadOfflineCapability())?.pendingCount).toBe(1);
    expect(await db.mutation_queue.get('unknown')).toBeDefined();
    expect(await getPendingCount(db)).toBe(1);
  });

  it('does not show or replay A data under B, and preserves A work for returning A',async()=>{
    await queueOfflineItemEdit((await loadOfflineCapability())!,item,edit);
    state.identity={subject:B,fingerprint:'saved-session'};setOfflineActor(B);
    expect(await loadOfflineCapability()).toBeNull();expect(await listOfflineProperties()).toEqual([]);
    expect(await getPendingCount(getOfflineDb(B))).toBe(0);
    state.identity={subject:A,fingerprint:'saved-session'};setOfflineActor(A);
    expect((await loadOfflineCapability())?.items[0].name).toBe('Pending A');
  });

  it('opens no account database when signed out',async()=>{
    state.identity=null;
    const open=vi.spyOn(getOfflineDb(A).account_capabilities,'toArray');
    expect(await loadOfflineCapability()).toBeNull();expect(await listOfflineProperties()).toEqual([]);
    expect(open).not.toHaveBeenCalled();
    await expect(enqueueMutation(getOfflineDb(null),change)).rejects.toThrow('Sign in');
  });

  it('rejects rotated credentials, expired grants, and viewer edits',async()=>{
    state.identity={subject:A,fingerprint:'rotated'};expect(await loadOfflineCapability()).toBeNull();
    state.identity.fingerprint='saved-session';
    await getOfflineDb(A).account_capabilities.update(property,{expiresAt:Date.now()-1});
    expect(await loadOfflineCapability()).toBeNull();
    const viewer=record();viewer.permissions.canEditAny=false;
    await getOfflineDb(A).account_capabilities.put(viewer);
    await expect(queueOfflineItemEdit((await loadOfflineCapability())!,item,edit)).rejects.toThrow('cannot edit');
    expect(await getPendingCount(getOfflineDb(A))).toBe(0);
  });

  it('does not turn bounded scalar editing into deletion authority',async()=>{
    await expect(queueOfflineItemEdit((await loadOfflineCapability())!,item,{...edit,status:'removed'})).rejects.toThrow('Check the item fields');
    const id=await enqueueMutation(getOfflineDb(A),{...change,payload:{status:'removed'}});
    await expect(queueOfflineItemEdit((await loadOfflineCapability())!,item,edit)).rejects.toThrow('cannot edit');
    expect(await getOfflineDb(A).mutation_queue.get(id)).toBeDefined();
  });

  it('keeps edit order when several queued mutations share one wall-clock millisecond',async()=>{
    const now=Date.now();vi.spyOn(Date,'now').mockReturnValue(now);
    const db=getOfflineDb(A),ids=[];
    for (let i=0;i<4;i++) ids.push(await enqueueMutation(db,{...change,record_id:String(i)}));
    expect((await db.mutation_queue.orderBy('created_at').toArray()).map(r=>r.id)).toEqual(ids);
    const times=(await db.mutation_queue.orderBy('created_at').toArray()).map(r=>r.created_at);
    expect(new Set(times).size).toBe(4);
  });

  it('cannot restore an older successful request after a later server revocation',async()=>{
    const old=deferred<Response>(),denied=deferred<Response>();
    vi.stubGlobal('fetch',vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(denied.promise));
    const first=refreshOfflineCapabilities();
    await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));
    const second=refreshOfflineCapabilities();
    await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
    denied.resolve(new Response(null,{status:403}));await second;
    old.resolve(envelope(record()));await first;
    expect(await loadOfflineCapability()).toBeNull();expect(await listOfflineProperties()).toEqual([]);
  });

  it('cannot install a response after logout tombstones its epoch',async()=>{
    const pending=deferred<Response>();vi.stubGlobal('fetch',vi.fn().mockReturnValue(pending.promise));
    const refresh=refreshOfflineCapabilities();await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));
    await forgetOfflineCapabilities(A);pending.resolve(envelope(record()));expect(await refresh).toBeNull();
    expect(await loadOfflineCapability()).toBeNull();
  });

  it('rejects a server envelope belonging to another account or site',async()=>{
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(envelope(record(B))));
    await expect(refreshOfflineCapabilities()).rejects.toThrow('account changed');
    const wrong=record();wrong.site='https://other.example';
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(envelope(wrong)));
    await expect(refreshOfflineCapabilities()).rejects.toThrow('Invalid saved');
  });

  it('schedules interrupted own claims while leaving unknown and blocked FIFO work alone',async()=>{
    const db=getOfflineDb(A);const id=await enqueueMutation(db,change);
    await db.mutation_queue.update(id,{status:'in_flight'});
    expect(await getRunnablePendingCount(db)).toBe(1);
    await db.mutation_queue.update(id,{status:'failed',retry_count:5,created_at:0});
    await enqueueMutation(db,change);expect(await getRunnablePendingCount(db)).toBe(0);
    await db.mutation_queue.put({...change,id:'other',actor_user_id:B,created_at:0,status:'pending',retry_count:0,error:null});
    expect(await getPendingCount(db)).toBe(2);
  });
});
