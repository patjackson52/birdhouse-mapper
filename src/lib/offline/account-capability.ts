import { getOfflineDb } from './db';
import { enqueueMutation, getUnsettledMutations } from './mutations';
import { accountIsolationEnabled, announceOfflineIdentityChange, currentOfflineIdentity } from './account-identity';
import type { OfflineCapability, OfflineCapabilityRecord, OfflineItemEdit } from './account-types';
export type { OfflineCapability, OfflineItemEdit } from './account-types';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const statuses = new Set(['active','planned','damaged','removed']);
const validText = (v:unknown,max:number):v is string => typeof v==='string' && v.length<=max;
const finite = (v:unknown,min:number,max:number):v is number => typeof v==='number' && Number.isFinite(v) && v>=min && v<=max;

function validRecord(value: unknown, subject: string, fingerprint: string): value is OfflineCapabilityRecord {
  if (!value || typeof value!=='object') return false;
  const v=value as Partial<OfflineCapabilityRecord>;
  if (v.schema!==1 || v.subject!==subject || v.sessionFingerprint!==fingerprint ||
      v.site!==location.origin || !v.id || v.id!==v.propertyId || !UUID.test(v.id) ||
      !v.orgId || !UUID.test(v.orgId) || !v.property || !v.permissions ||
      !validText(v.property.name,500) || !validText(v.property.slug,100) ||
      !finite(v.property.lat,-90,90) || !finite(v.property.lng,-180,180) || !finite(v.property.zoom,1,20) ||
      !Number.isFinite(v.issuedAt) || !Number.isFinite(v.expiresAt) ||
      v.expiresAt! <= Date.now() || v.expiresAt!>v.issuedAt!+7*86400000 || v.issuedAt!>Date.now()+60000 ||
      !['canEditAny','canEditOwn','canCreate'].every(k=>typeof v.permissions![k as keyof typeof v.permissions]==='boolean') ||
      !Array.isArray(v.items) || v.items.length>5000 || !Array.isArray(v.types) || v.types.length>500) return false;
  const ids=new Set<string>();
  if (!v.items.every(i=>i && UUID.test(i.id) && !ids.has(i.id) && !!ids.add(i.id) &&
      validText(i.name,500) && statuses.has(i.status) && finite(i.latitude,-90,90) &&
      finite(i.longitude,-180,180) && UUID.test(i.item_type_id) && (i.created_by===null || UUID.test(i.created_by)))) return false;
  return v.types.every(t=>t && UUID.test(t.id) && validText(t.name,500) &&
    (t.icon===null || (validText(t.icon.set,20) && validText(t.icon.name,100))));
}

/** Private data is fetched under the current authenticated RLS session, never a service key. */
export async function refreshOfflineCapabilities(): Promise<string|null> {
  const identity=await currentOfflineIdentity();
  if (!identity || !accountIsolationEnabled()) return null;
  const db=getOfflineDb(identity.subject);
  const epoch=await db.transaction('rw',db.account_authority,async()=>{
    const state=await db.account_authority.get(identity.subject);
    const next=(state?.epoch??0)+1;
    await db.account_authority.put({id:identity.subject,epoch:next,revoked:state?.revoked??false});
    return next;
  });
  const response=await fetch('/api/offline-capability',{credentials:'same-origin',cache:'no-store',redirect:'error'});
  if ([401,403].includes(response.status)) {
    await db.transaction('rw',db.account_capabilities,db.account_authority,async()=>{
      const state=await db.account_authority.get(identity.subject);
      if (state?.epoch!==epoch) return;
      await db.account_capabilities.clear();
      await db.account_authority.put({id:identity.subject,epoch,revoked:true});
    });
    announceOfflineIdentityChange(); return null;
  }
  if (!response.ok) throw new Error('Saved field data could not be refreshed');
  const envelope:unknown=await response.json();
  if (!envelope || typeof envelope!=='object' || !('subject' in envelope) ||
      !('sessionFingerprint' in envelope) || !('capabilities' in envelope) ||
      envelope.subject!==identity.subject || envelope.sessionFingerprint!==identity.fingerprint)
    throw new Error('The signed-in account changed');
  const value:unknown=envelope.capabilities;
  if (!Array.isArray(value) || value.length>100 || !value.every(v=>validRecord(v,identity.subject,identity.fingerprint)))
    throw new Error('Invalid saved field data');
  const nowIdentity=await currentOfflineIdentity();
  if (!nowIdentity || nowIdentity.subject!==identity.subject || nowIdentity.fingerprint!==identity.fingerprint) return null;
  let installed=false;
  await db.transaction('rw',db.account_capabilities,db.account_authority,async()=>{
    if ((await db.account_authority.get(identity.subject))?.epoch!==epoch) return;
    await db.account_capabilities.clear();
    await db.account_capabilities.bulkPut(value);
    await db.account_authority.put({id:identity.subject,epoch,revoked:false}); installed=true;
  });
  announceOfflineIdentityChange();
  return installed ? identity.subject : null;
}

export async function forgetOfflineCapabilities(subject: string | null) {
  if (subject && accountIsolationEnabled()) {
    const db=getOfflineDb(subject);
    await db.transaction('rw',db.account_capabilities,db.account_authority,async()=>{
      const state=await db.account_authority.get(subject);
      await db.account_capabilities.clear();
      await db.account_authority.put({id:subject,epoch:(state?.epoch??0)+1,revoked:true});
    });
  }
  announceOfflineIdentityChange();
}

export async function listOfflineProperties(expectedSubject?:string):Promise<Array<{id:string;slug:string;name:string;expiresAt:number}>> {
  const identity=await currentOfflineIdentity();
  if (!identity || expectedSubject && identity.subject!==expectedSubject) return [];
  const db=getOfflineDb(identity.subject);
  const authority=await db.account_authority.get(identity.subject);
  if (authority?.revoked) return [];
  const records=await db.account_capabilities.toArray();
  const list=records.filter(r=>validRecord(r,identity.subject,identity.fingerprint))
    .map(r=>({id:r.propertyId,slug:r.property.slug,name:r.property.name,expiresAt:r.expiresAt}));
  const again=await currentOfflineIdentity();
  const last=await db.account_authority.get(identity.subject);
  return again?.subject===identity.subject && again.fingerprint===identity.fingerprint &&
    !last?.revoked && (last?.epoch??0)===(authority?.epoch??0) ? list : [];
}

/** Does not inspect the legacy shared database, another account's rows, or any tokens beyond identity binding. */
export async function loadOfflineCapability(propertyId?: string): Promise<OfflineCapability|null> {
  const identity=await currentOfflineIdentity();
  if (!identity) return null;
  const db=getOfflineDb(identity.subject);
  const authority=await db.account_authority.get(identity.subject);
  if (authority?.revoked) return null;
  const records=await db.account_capabilities.orderBy('issuedAt').reverse().toArray();
  const record=records.find(r=>(!propertyId || r.propertyId===propertyId) && validRecord(r,identity.subject,identity.fingerprint));
  if (!record) return null;
  const pending=(await getUnsettledMutations(db)).filter(m=>m.actor_user_id===identity.subject &&
    m.org_id===record.orgId && m.property_id===record.propertyId);
  const items=record.items.map(row=>({...row}));
  for (const mutation of pending) {
    const item=items.find(i=>i.id===mutation.record_id);
    if (mutation.table!=='items' || !item) continue;
    if (mutation.operation==='delete') item.status='removed';
    if (mutation.operation==='update') {
      const p=mutation.payload;
      if (validText(p.name,500)) item.name=p.name;
      if (typeof p.status==='string' && statuses.has(p.status)) item.status=p.status as typeof item.status;
      if (finite(p.latitude,-90,90)) item.latitude=p.latitude;
      if (finite(p.longitude,-180,180)) item.longitude=p.longitude;
    }
  }
  const again=await currentOfflineIdentity();
  const lastAuthority=await db.account_authority.get(identity.subject);
  if (!again || again.subject!==identity.subject || again.fingerprint!==identity.fingerprint || record.expiresAt<=Date.now() ||
      lastAuthority?.revoked || (lastAuthority?.epoch??0)!==(authority?.epoch??0)) return null;
  const {sessionFingerprint: _fingerprint,id: _id,...capability}=record;
  return {...capability,items,pendingCount:pending.length};
}

export async function queueOfflineItemEdit(capability:OfflineCapability,itemId:string,edit:OfflineItemEdit):Promise<void> {
  const current=await loadOfflineCapability(capability.propertyId);
  if (!current || current.subject!==capability.subject || current.site!==capability.site ||
      current.orgId!==capability.orgId || current.issuedAt!==capability.issuedAt) throw new Error('Reconnect and sign in to reopen saved data');
  const item=current.items.find(i=>i.id===itemId);
  if (!item || item.status==='removed' || !(current.permissions.canEditAny || current.permissions.canEditOwn && item.created_by===current.subject))
    throw new Error('This account cannot edit this saved item');
  if (!validText(edit.name,300) || !edit.name.trim() || !statuses.has(edit.status) || edit.status==='removed' ||
      !finite(edit.latitude,-90,90) || !finite(edit.longitude,-180,180)) throw new Error('Check the item fields');
  const identity=await currentOfflineIdentity();
  if (!identity || identity.subject!==current.subject) throw new Error('The signed-in account changed');
  const db=getOfflineDb(current.subject);
  const grant=await db.account_capabilities.get(current.propertyId);
  if (!grant || grant.sessionFingerprint!==identity.fingerprint || grant.expiresAt<=Date.now() ||
      grant.issuedAt!==current.issuedAt || (await db.account_authority.get(current.subject))?.revoked)
    throw new Error('Reconnect to verify the saved permissions');
  await db.transaction('rw',db.items,db.mutation_queue,db.account_capabilities,db.account_authority,async()=>{
    const latest=await db.account_capabilities.get(current.propertyId);
    if (!latest || latest.issuedAt!==grant.issuedAt || latest.sessionFingerprint!==identity.fingerprint ||
        latest.expiresAt<=Date.now() || (await db.account_authority.get(current.subject))?.revoked)
      throw new Error('Reconnect to verify the saved permissions');
    const row=await db.items.get(itemId);
    if (row && (row.org_id!==current.orgId || row.property_id!==current.propertyId)) throw new Error('Saved item scope changed');
    if (row) await db.items.update(itemId,{...edit,name:edit.name.trim()});
    await enqueueMutation(db,{table:'items',operation:'update',record_id:itemId,
      payload:{name:edit.name.trim(),status:edit.status,latitude:edit.latitude,longitude:edit.longitude},
      org_id:current.orgId,property_id:current.propertyId});
  });
  announceOfflineIdentityChange();
}
