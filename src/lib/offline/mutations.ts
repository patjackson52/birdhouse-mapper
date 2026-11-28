import type { OfflineDatabase } from './db';
import type { MutationOperation, MutationRecord } from './types';

interface EnqueueParams {
  table: string;
  operation: MutationOperation;
  record_id: string;
  payload: Record<string, unknown>;
  org_id: string;
  property_id: string;
}

export async function enqueueMutation(db: OfflineDatabase, params: EnqueueParams): Promise<string> {
  if (db.accountBound && !db.actorUserId) throw new Error('Sign in before saving offline changes');
  return db.transaction('rw',db.mutation_queue,async()=>{
  const id = crypto.randomUUID();
  const last=db.accountBound?await db.mutation_queue.orderBy('created_at').last():undefined;
  const record: MutationRecord = {
    id,
    ...params,
    ...(db.actorUserId ? {actor_user_id:db.actorUserId} : {}),
    created_at: Math.max(Date.now(),(last?.created_at??0)+0.001),
    status: 'pending',
    retry_count: 0,
    error: null,
  };
  await db.mutation_queue.put(record);
  return id;
  });
}

export async function getPendingMutations(db: OfflineDatabase): Promise<MutationRecord[]> {
  const rows = await db.mutation_queue.where('status').anyOf('pending', 'failed').sortBy('created_at');
  return db.accountBound ? rows.filter(row=>row.actor_user_id===db.actorUserId) : rows;
}

export async function getUnsettledMutations(db:OfflineDatabase):Promise<MutationRecord[]> {
  const rows=await db.mutation_queue.where('status').anyOf('pending','failed','in_flight').sortBy('created_at');
  return db.accountBound ? rows.filter(row=>row.actor_user_id===db.actorUserId) : rows;
}

export async function markInFlight(db: OfflineDatabase, id: string): Promise<void> {
  await db.mutation_queue.update(id, { status: 'in_flight' });
}

export async function markCompleted(db: OfflineDatabase, id: string): Promise<void> {
  await db.mutation_queue.update(id, { status: 'completed' });
}

export async function markFailed(db: OfflineDatabase, id: string, error: string): Promise<void> {
  const record = await db.mutation_queue.get(id);
  if (!record) return;
  await db.mutation_queue.update(id, { status: 'failed', retry_count: record.retry_count + 1, error });
}

export async function removeMutation(db: OfflineDatabase, id: string): Promise<void> {
  await db.mutation_queue.delete(id);
}

export async function getPendingCount(db: OfflineDatabase): Promise<number> {
  if (db.accountBound) {
    return (await db.mutation_queue.where('status').anyOf('pending','failed','in_flight').toArray())
      .filter(row=>row.actor_user_id===db.actorUserId).length;
  }
  return db.mutation_queue.where('status').anyOf('pending', 'failed', 'in_flight').count();
}

export async function getRunnablePendingCount(db:OfflineDatabase):Promise<number> {
  const rows=db.accountBound ? await getUnsettledMutations(db) : await getPendingMutations(db);
  if (db.accountBound && (!db.actorUserId || !rows.length || rows[0].retry_count>=5)) return 0;
  return rows.filter(r=>r.retry_count<5).length;
}

export async function claimMutation(db:OfflineDatabase,id:string):Promise<boolean> {
  return db.transaction('rw',db.mutation_queue,async()=>{
    const row=await db.mutation_queue.get(id);
    if (!row || row.actor_user_id!==db.actorUserId || !['pending','failed'].includes(row.status)) return false;
    await db.mutation_queue.update(id,{status:'in_flight'});return true;
  });
}
