import { OFFLINE_PROPERTY_COLUMNS } from '@/lib/offline/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OfflineDatabase } from './db';
import type { MutationRecord } from './types';
import { getPendingMutations, getUnsettledMutations, markInFlight, markCompleted, markFailed, removeMutation, claimMutation } from './mutations';
import { getPhotoBlobs, removePhotoBlobsByMutation } from './photo-store';
import { currentOfflineIdentity } from './account-identity';
import { ensureAccountClient } from './account-client';

const MAX_RETRIES = 5;
async function actorMatches(db:OfflineDatabase) {
  return !db.accountBound || ((await currentOfflineIdentity())?.subject??null)===db.actorUserId;
}

function sameJson(a:unknown,b:unknown):boolean {
  if (a===b) return true;
  if (!a || !b || typeof a!=='object' || typeof b!=='object') return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) &&
    a.length===b.length && a.every((v,i)=>sameJson(v,b[i]));
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>;
  const keys=Object.keys(left);
  return keys.length===Object.keys(right).length && keys.every(k=>Object.hasOwn(right,k) && sameJson(left[k],right[k]));
}

/** A lost acknowledgement can be retried only when the existing RLS-visible
 * row has exactly this queued identity, scope, and provided values. */
async function matchingInsert(db:OfflineDatabase,supabase:SupabaseClient,mutation:MutationRecord):Promise<boolean> {
  let query=supabase.from(mutation.table).select<string,Record<string,unknown>>(mutation.table==='properties'?OFFLINE_PROPERTY_COLUMNS:'*');
  if (typeof mutation.payload.id==='string' && mutation.payload.id===mutation.record_id) {
    query=query.eq('id',mutation.record_id);
  } else if (['item_entities','update_entities'].includes(mutation.table)) {
    const parent=mutation.table==='item_entities'?'item_id':'update_id';
    if (typeof mutation.payload[parent]!=='string' || typeof mutation.payload.entity_id!=='string') return false;
    query=query.eq(parent,mutation.payload[parent]).eq('entity_id',mutation.payload.entity_id);
  } else return false;
  if (mutation.table!=='orgs') query=query.eq('org_id',mutation.org_id);
  if (['items','item_updates','photos','location_history'].includes(mutation.table)) query=query.eq('property_id',mutation.property_id);
  const {data,error}=await query.maybeSingle();
  const matches=!error && !!data && Object.entries(mutation.payload).every(([k,v])=>sameJson(v,data[k]));
  if(matches)await acceptCanonical(db,mutation,data as Record<string,unknown>);
  return matches;
}

interface SyncResult {
  processed: number;
  failed: number;
  skipped: number;
}

export async function processOutboundQueue(
  db: OfflineDatabase,
  supabase: SupabaseClient
): Promise<SyncResult> {
  if (db.accountBound) {
    if (!db.actorUserId || typeof navigator==='undefined' || !navigator.locks) return {processed:0,failed:0,skipped:0};
    return navigator.locks.request('fairbanks-outbound:'+db.name,{ifAvailable:true},async lock=>{
      if (!lock) return {processed:0,failed:0,skipped:0};
      // A terminated tab releases its browser lock. Recover only this actor's
      // interrupted claims; do not touch unknown/other-account work.
      await db.mutation_queue.where('status').equals('in_flight')
        .filter(row=>row.actor_user_id===db.actorUserId)
        .modify({status:'failed',error:'Previous synchronization was interrupted'});
      return runOutboundQueue(db,supabase);
    });
  }
  return runOutboundQueue(db,supabase);
}

async function runOutboundQueue(db:OfflineDatabase,supabase:SupabaseClient):Promise<SyncResult> {
  const result: SyncResult = { processed: 0, failed: 0, skipped: 0 };
  const verifiedClient=await ensureAccountClient(db,supabase);
  if (!verifiedClient) return result;
  supabase=verifiedClient;
  if (!await actorMatches(db)) return result;
  const pending = await getPendingMutations(db);

  for (const mutation of pending) {
    if (!await actorMatches(db)) break;
    // Recheck a fixed credential's token/profile lifetime between writes. The
    // raw client deliberately has no mutable auth session of its own.
    const currentClient=await ensureAccountClient(db,supabase);
    if (!currentClient) break;
    supabase=currentClient;
    if (db.accountBound && mutation.actor_user_id!==db.actorUserId) { result.skipped++; continue; }
    if (mutation.retry_count >= MAX_RETRIES) {
      result.skipped++;
      if (db.accountBound) break;
      continue;
    }

    if (db.accountBound) { if (!await claimMutation(db,mutation.id)) break; }
    else await markInFlight(db, mutation.id);

    try {
      const error = await executeMutation(db, supabase, mutation);

      if (error) {
        await markFailed(db, mutation.id, error);
        result.failed++;
        if (db.accountBound) break;
      } else {
        await markCompleted(db, mutation.id);
        await removePhotoBlobsByMutation(db, mutation.id);
        await removeMutation(db, mutation.id);
        result.processed++;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      await markFailed(db, mutation.id, message);
      result.failed++;
      if (db.accountBound) break;
    }
  }

  return result;
}

async function executeMutation(
  db: OfflineDatabase,
  supabase: SupabaseClient,
  mutation: MutationRecord
): Promise<string | null> {
  if (db.accountBound && (mutation.payload.org_id!==undefined && mutation.payload.org_id!==mutation.org_id ||
      mutation.payload.property_id!==undefined && mutation.payload.property_id!==mutation.property_id))
    return 'The saved change has inconsistent scope';
  // Handle photo uploads first if this mutation has associated blobs
  const photoBlobs = await getPhotoBlobs(db, mutation.id);
  if (db.accountBound && photoBlobs.length) {
    const scope=await supabase.rpc('offline_field_scope',{p_property_id:mutation.property_id});
    const upload=await supabase.rpc('check_permission',{p_user_id:db.actorUserId,p_property_id:mutation.property_id,
      p_category:'attachments',p_action:'upload'});
    if (scope.error || !scope.data || scope.data.canUpload!==true || upload.error || upload.data!==true)
      return 'This account cannot upload the saved photos';
    // Commit/verify the queued parent write before publishing any bytes. A
    // downgraded viewer must not upload through the broader bucket policy.
    const parentError=await executeRowMutation(db,supabase,mutation);
    if (parentError) return parentError;
  }
  for (const photoBlob of photoBlobs) {
    const ready=await ensureAccountClient(db,supabase);
    if (!ready) return 'Reconnect and verify the signed-in account';
    supabase=ready;
    if (db.accountBound) {
      const scope=await supabase.rpc('offline_field_scope',{p_property_id:mutation.property_id});
      const upload=await supabase.rpc('check_permission',{p_user_id:db.actorUserId,p_property_id:mutation.property_id,
        p_category:'attachments',p_action:'upload'});
      if (scope.error || !scope.data || scope.data.canUpload!==true || upload.error || upload.data!==true)
        return 'This account cannot upload the saved photos';
      const parent=await supabase.from('items').select('id').eq('id',photoBlob.item_id)
        .eq('org_id',mutation.org_id).eq('property_id',mutation.property_id).maybeSingle();
      if (parent.error || !parent.data) return 'The saved photo parent is unavailable';
      if (photoBlob.update_id) {
        const update=await supabase.from('item_updates').select('id').eq('id',photoBlob.update_id)
          .eq('item_id',photoBlob.item_id).eq('org_id',mutation.org_id).eq('property_id',mutation.property_id).maybeSingle();
        if (update.error || !update.data) return 'The saved photo update is unavailable';
      }
    }
    // The vault-public bucket RLS (migration 026) requires the first path
    // segment to be an org_id the user has active membership in:
    //   (storage.foldername(name))[1] in (select id::text from orgs where
    //     id in (select user_active_org_ids()))
    // Previously we uploaded to `${item_id}/...` which always failed the
    // RLS check; every photo upload through this path was silently rejected
    // and the mutation retried up to MAX_RETRIES with no visible error.
    const storagePath = db.accountBound ? `${mutation.org_id}/${photoBlob.item_id}/${photoBlob.id}` :
      `${mutation.org_id}/${photoBlob.item_id}/${Date.now()}_${photoBlob.filename}`;
    const { error: uploadError } = await supabase.storage
      .from('vault-public')
      .upload(storagePath, photoBlob.blob);

    if (uploadError) {
      // Never overwrite an object. A retry after a lost response must prove
      // that the stable object contains the exact same queued bytes.
      if (!db.accountBound || !('statusCode' in uploadError) || String(uploadError.statusCode)!=='409')
        return `Photo upload failed: ${uploadError.message}`;
      const existing=await supabase.storage.from('vault-public').download(storagePath);
      if (existing.error || !existing.data) return 'Previously uploaded photo could not be verified';
      const [left,right]=await Promise.all([photoBlob.blob.arrayBuffer(),existing.data.arrayBuffer()]);
      const leftBytes=new Uint8Array(left),rightBytes=new Uint8Array(right);
      if (left.byteLength!==right.byteLength || !leftBytes.every((v,i)=>v===rightBytes[i]))
        return 'Previously uploaded photo differs from the saved photo';
    }

    // Pass org_id + property_id explicitly rather than relying on the
    // auto_populate_org_property trigger, which derives property_id from
    // `orgs.default_property_id` — wrong whenever the item isn't on the
    // user's default property, and silently causes the RLS check to fail
    // against the wrong property. The mutation carries the correct scope
    // (set when enqueued for the specific item).
    const photoPayload={
        ...(db.accountBound?{id:photoBlob.id}:{}),
        item_id: photoBlob.item_id, update_id: photoBlob.update_id, storage_path: storagePath,
        is_primary: photoBlob.is_primary, org_id: mutation.org_id, property_id: mutation.property_id,
    };
    const readyForRow=await ensureAccountClient(db,supabase);
    if (!readyForRow) return 'Reconnect and verify the signed-in account';
    supabase=readyForRow;
    let { data: insertedPhoto, error: photoInsertError } = await supabase
      .from('photos')
      .insert(photoPayload)
      .select()
      .single();

    if (photoInsertError) {
      if (!db.accountBound || photoInsertError.code!=='23505') return `Photo record insert failed: ${photoInsertError.message}`;
      const existing=await supabase.from('photos').select('*').eq('id',photoBlob.id)
        .eq('org_id',mutation.org_id).eq('property_id',mutation.property_id).maybeSingle();
      if (existing.error || !existing.data || !Object.entries(photoPayload).every(([k,v])=>sameJson(v,existing.data[k])))
        return 'Previously saved photo record differs from this change';
      insertedPhoto=existing.data;
    }

    // Mirror the new row into IndexedDB so the item detail panel (which reads
    // from the local cache via offlineStore.getPhotos) sees the photo as soon
    // as the user navigates back — without waiting for the next inbound
    // syncPropertyData tick. The OfflineProvider is mounted at the app root
    // and its inbound-sync effect only re-runs on propertyId / isOnline
    // change, so route navigation alone doesn't refresh the cache.
    if (insertedPhoto) {
      await db.photos.put({ ...insertedPhoto, _synced_at: new Date().toISOString() });
    }
  }

  const ready=await ensureAccountClient(db,supabase);
  if (!ready) return 'Reconnect and verify the signed-in account';
  supabase=ready;
  return db.accountBound && photoBlobs.length ? null : executeRowMutation(db,supabase,mutation);
}

/** Install the server-returned row while retaining newer queued field edits.
 * Public snapshots never call this path. The exact account client performed
 * this RLS-authorized write and its canonical representation is the authority.
 */
async function acceptCanonical(db:OfflineDatabase,mutation:MutationRecord,row:Record<string,unknown>) {
  if(!db.accountBound || !await actorMatches(db) || !db.tables.some(t=>t.name===mutation.table))return;
  // Relationship queues use composite identities and may receive a generated
  // ID; their local schema is reconciled separately from canonical item rows.
  if(['item_entities','update_entities'].includes(mutation.table))return;
  if(row.id!==mutation.record_id)throw new Error('Canonical record identity changed');
  if(mutation.table!=='orgs' && row.org_id!==mutation.org_id)throw new Error('Canonical tenant changed');
  if(['items','item_updates','photos','location_history'].includes(mutation.table)&&row.property_id!==mutation.property_id)
    throw new Error('Canonical property changed');
  const table=db.table(mutation.table);
  await db.transaction('rw',table,db.mutation_queue,async()=>{
    const later=(await getUnsettledMutations(db)).filter(m=>m.id!==mutation.id&&m.table===mutation.table&&m.record_id===mutation.record_id&&m.created_at>mutation.created_at);
    // A later pending delete/insert owns the local record's presence.
    if(later.some(m=>m.operation!=='update'))return;
    await table.put(Object.assign({...row,_synced_at:new Date().toISOString()},...later.map(m=>m.payload)));
  });
}

async function executeRowMutation(db:OfflineDatabase,supabase:SupabaseClient,mutation:MutationRecord):Promise<string|null> {
  switch (mutation.operation) {
    case 'insert': {
      const { data, error } = await supabase
        .from(mutation.table)
        .insert(mutation.payload)
        .select<string,Record<string,unknown>>(db.accountBound && mutation.table==='properties'?OFFLINE_PROPERTY_COLUMNS:'*')
        .single();
      if (error && db.accountBound && error.code==='23505' && await matchingInsert(db,supabase,mutation)) return null;
      if(!error&&data)await acceptCanonical(db,mutation,data as Record<string,unknown>);
      return error ? error.message : null;
    }
    case 'update': {
      let operation = supabase
        .from(mutation.table)
        .update(mutation.payload)
        .eq('id', mutation.record_id);
      if (db.accountBound) {
        if (['items','item_updates','photos','location_history'].includes(mutation.table))
          operation=operation.eq('org_id',mutation.org_id).eq('property_id',mutation.property_id);
        else if (!['orgs'].includes(mutation.table)) operation=operation.eq('org_id',mutation.org_id);
        const {data,error}=await operation.select<string,Record<string,unknown>>(mutation.table==='properties'?OFFLINE_PROPERTY_COLUMNS:'*');
        if(error)return error.message;
        if(!Array.isArray(data)||data.length!==1)return 'Update was not permitted or the record is unavailable';
        await acceptCanonical(db,mutation,data[0] as Record<string,unknown>);
        return null;
      }
      const {error}=await operation;
      return error ? error.message : null;
    }
    case 'delete': {
      // If the payload contains filter criteria other than 'id', use those instead
      // of the default eq('id', record_id). This supports join-table deletes like
      // item_entities where all rows matching item_id should be removed.
      const payloadKeys = Object.keys(mutation.payload || {});
      const hasCustomFilter = payloadKeys.length > 0 && !(payloadKeys.length === 1 && payloadKeys[0] === 'id');
      const composite=db.accountBound && ['item_entities','update_entities'].includes(mutation.table);
      if (composite) {
        const parentKey=mutation.table==='item_entities'?'item_id':'update_id';
        if (payloadKeys.length!==1 || typeof mutation.payload[parentKey]!=='string') return 'Invalid saved relationship scope';
        const parent=await supabase.from(parentKey==='item_id'?'items':'item_updates')
          .select('id,created_by').eq('id',mutation.payload[parentKey]).eq('org_id',mutation.org_id)
          .eq('property_id',mutation.property_id).maybeSingle();
        if (parent.error || !parent.data) return 'Relationship parent is unavailable';
        const category=parentKey==='item_id'?'items':'updates';
        const permission=await supabase.rpc('check_permission',{p_user_id:db.actorUserId,
          p_property_id:mutation.property_id,p_category:category,p_action:'edit_any'});
        if (permission.error || permission.data!==true) {
          if (category!=='updates' || parent.data.created_by!==db.actorUserId) return 'Relationship edit is not permitted';
          const own=await supabase.rpc('check_permission',{p_user_id:db.actorUserId,p_property_id:mutation.property_id,
            p_category:category,p_action:'edit_own'});
          if (own.error || own.data!==true) return 'Relationship edit is not permitted';
        }
      }
      let deleteQuery = supabase.from(mutation.table).delete();
      if (hasCustomFilter) {
        for (const [key, value] of Object.entries(mutation.payload as Record<string, unknown>)) {
          deleteQuery = deleteQuery.eq(key, value as string);
        }
      } else {
        deleteQuery = deleteQuery.eq('id', mutation.record_id);
      }
      if (db.accountBound) {
        if (['items','item_updates','photos','location_history'].includes(mutation.table))
          deleteQuery=deleteQuery.eq('org_id',mutation.org_id).eq('property_id',mutation.property_id);
        else if (mutation.table!=='orgs') deleteQuery=deleteQuery.eq('org_id',mutation.org_id);
        const {data,error}=await deleteQuery.select(composite?(mutation.table==='item_entities'?'item_id,entity_id':'update_id,entity_id'):'id');
        // An authorized replace-all may have no previous links. An exact-ID
        // delete returning zero remains unresolved rather than discarding it.
        return error ? error.message : composite || Array.isArray(data) && data.length>0 ? null : 'Deletion was not permitted or the record is unavailable';
      }
      const { error } = await deleteQuery;
      return error ? error.message : null;
    }
    default:
      return `Unknown operation: ${mutation.operation}`;
  }
}

// ---- Inbound Sync (Server → Client) ----

// Tables that have an `updated_at` column for delta sync.
// Tables not listed here only have `created_at` — we use that instead.
const TABLES_WITH_UPDATED_AT = new Set([
  'items', 'item_types', 'properties', 'orgs', 'roles', 'org_memberships', 'entities', 'entity_types',
]);

// Tables that have no timestamp column at all — always do a full sync.
const TABLES_WITHOUT_TIMESTAMPS = new Set([
  'update_types', 'update_type_fields', 'custom_fields',
]);

const MAX_CONCURRENT_TABLE_SYNCS = 4;

const SYNC_TABLES = [
  'items', 'item_types', 'custom_fields', 'item_updates', 'update_types',
  'update_type_fields', 'photos', 'entities', 'entity_types', 'geo_layers',
  'properties', 'orgs', 'roles', 'org_memberships',
] as const;

export async function syncPropertyData(
  db: OfflineDatabase,
  supabase: SupabaseClient,
  propertyId: string,
  orgId: string
): Promise<void> {
  const verifiedClient=await ensureAccountClient(db,supabase);
  if (!verifiedClient) throw new Error('Offline account changed');
  supabase=verifiedClient;
  if (!await actorMatches(db)) throw new Error('Offline account changed');
  const now = new Date().toISOString();

  async function syncTable(tableName: typeof SYNC_TABLES[number]) {
    const metaId = `${propertyId}:${tableName}`;
    const meta = await db.sync_metadata.get(metaId);
    const lastSynced = meta?.last_synced_at || '1970-01-01T00:00:00Z';

    const table = supabase.from(tableName);
    let query = tableName === 'properties' ? table.select(OFFLINE_PROPERTY_COLUMNS) : table.select('*');

    const propertyScoped = ['items', 'item_updates', 'photos'];
    const orgScoped = ['item_types', 'custom_fields', 'update_types', 'update_type_fields', 'entities', 'entity_types', 'geo_layers', 'roles', 'org_memberships'];

    if (propertyScoped.includes(tableName)) {
      query = query.eq('property_id', propertyId);
    } else if (orgScoped.includes(tableName)) {
      query = query.eq('org_id', orgId);
    } else if (tableName === 'properties') {
      query = query.eq('id', propertyId);
    } else if (tableName === 'orgs') {
      query = query.eq('id', orgId);
    }

    // Use updated_at for delta sync on tables that have it, created_at otherwise.
    // Tables without any timestamp column always do a full sync.
    if (!TABLES_WITHOUT_TIMESTAMPS.has(tableName)) {
      const timestampColumn = TABLES_WITH_UPDATED_AT.has(tableName) ? 'updated_at' : 'created_at';
      query = query.gte(timestampColumn, lastSynced);
    }

    const { data, error } = await query;

    if (!await actorMatches(db)) return;

    if (error) {
      await db.sync_metadata.put({
        id: metaId, property_id: propertyId, table_name: tableName,
        last_synced_at: meta?.last_synced_at || '', record_count: meta?.record_count || 0, status: 'error',
      });
      return;
    }

    if (data && data.length > 0) {
      const table = db.table(tableName);
      await db.transaction('rw',table,db.mutation_queue,async()=>{
        const pendingIds=new Set(db.accountBound ? (await getUnsettledMutations(db))
          .filter(m=>m.table===tableName).map(m=>m.record_id) : []);
        const withSyncedAt = data.filter((record:Record<string,unknown>)=>!pendingIds.has(String(record.id)))
          .map((record: Record<string, unknown>) => ({ ...record, _synced_at: now }));
        await table.bulkPut(withSyncedAt);
      });
    }

    // Reconcile deletions: delta sync (keyed on created_at / updated_at) can
    // never detect hard-deleted rows on the server — the local cache would
    // keep the deleted row forever, causing UI drift (e.g., item detail shows
    // a photo that the edit page no longer lists). Re-query the authoritative
    // ID set for this table+scope and drop any local rows that are missing.
    // Cheap: select id only, bounded by property/org scope.
    const scopeColumn = propertyScoped.includes(tableName)
      ? 'property_id'
      : orgScoped.includes(tableName)
      ? 'org_id'
      : null;
    if (scopeColumn) {
      const { data: idRows, error: idError, count:idCount } = await supabase
        .from(tableName)
        .select('id',db.accountBound?{count:'exact'}:undefined)
        .eq(scopeColumn, scopeColumn === 'property_id' ? propertyId : orgId);
      if (!await actorMatches(db)) return;
      if (!idError && idRows && (!db.accountBound || idCount===idRows.length)) {
        await db.transaction('rw',db.table(tableName),db.mutation_queue,async()=>{
        const serverIds = new Set((idRows as Array<{ id: string }>).map((r) => r.id));
        const scopeValue = scopeColumn === 'property_id' ? propertyId : orgId;
        const localRows = (await db
          .table(tableName)
          .where(scopeColumn)
          .equals(scopeValue)
          .toArray()) as Array<{ id: string; _synced_at?: string }>;
        // Only delete rows that have been synced from the server at some point.
        // Rows with empty _synced_at are local pending inserts — the server
        // doesn't have them yet, so their absence from the ID set is expected.
        const pendingIds=new Set(db.accountBound ? (await getUnsettledMutations(db))
          .filter(m=>m.table===tableName).map(m=>m.record_id) : []);
        const toDelete = localRows
          .filter((r) => !serverIds.has(r.id) && !!r._synced_at && !pendingIds.has(r.id))
          .map((r) => r.id);
        if (toDelete.length > 0) {
          await db.table(tableName).bulkDelete(toDelete);
        }
        });
      }
    }

    const totalCount = await db.table(tableName).count();
    await db.sync_metadata.put({
      id: metaId, property_id: propertyId, table_name: tableName,
      last_synced_at: now, record_count: totalCount, status: 'fresh',
    });
  }

  let nextTable = 0;
  let failure: { cause: unknown } | undefined;
  async function syncNextTables() {
    while (!failure && nextTable < SYNC_TABLES.length) {
      const tableName = SYNC_TABLES[nextTable++];
      try {
        await syncTable(tableName);
      } catch (cause) {
        // Stop scheduling on an unexpected failure. Let in-flight writes settle before rejecting.
        failure ??= { cause };
      }
    }
  }

  await Promise.all(Array.from({ length: MAX_CONCURRENT_TABLE_SYNCS }, syncNextTables));
  if (failure) throw failure.cause;

  // A rejected, moved, or concurrently changed record requires an explicit
  // resolution. Preserve this account's edit and photo blobs for that choice.
  if (db.accountBound) return;

  // Discard local pending mutations that conflict with newer server data
  const pendingMutations = await db.mutation_queue.where('status').anyOf('pending', 'failed').toArray();
  for (const mutation of pendingMutations) {
    if (!await actorMatches(db)) break;
    if (db.accountBound && mutation.actor_user_id!==db.actorUserId) continue;
    if (mutation.property_id !== propertyId) continue;
    const serverRecord = await db.table(mutation.table).get(mutation.record_id);
    if (!serverRecord) continue;
    const serverTimestamp = serverRecord.updated_at || serverRecord.created_at;
    if (serverTimestamp && new Date(serverTimestamp).getTime() > mutation.created_at) {
      await db.mutation_queue.delete(mutation.id);
      await db.photo_blobs.where('mutation_id').equals(mutation.id).delete();
    }
  }
}
