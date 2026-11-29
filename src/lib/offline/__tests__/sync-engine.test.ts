import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { OfflineDatabase } from '../db';
import { enqueueMutation } from '../mutations';
import { processOutboundQueue, syncPropertyData } from '../sync-engine';

const mockFrom = vi.fn();
const mockStorage = { from: vi.fn() };
const mockSupabase = {
  from: mockFrom,
  storage: mockStorage,
  auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
};

describe('Sync Engine — Outbound', () => {
  let db: OfflineDatabase;

  beforeEach(async () => {
    db = new OfflineDatabase();
    await db.delete();
    db = new OfflineDatabase();
    vi.clearAllMocks();
  });

  it('should process pending insert mutations via Supabase', async () => {
    const insertMock = vi.fn().mockReturnValue({
      select: () => ({ single: () => Promise.resolve({ data: { id: 'item-1' }, error: null }) }),
    });
    mockFrom.mockReturnValue({ insert: insertMock });

    await enqueueMutation(db, {
      table: 'items',
      operation: 'insert',
      record_id: 'item-1',
      payload: { id: 'item-1', name: 'Test' },
      org_id: 'o',
      property_id: 'p',
    });

    const result = await processOutboundQueue(db, mockSupabase as any);
    expect(result.processed).toBe(1);
    expect(result.failed).toBe(0);

    const remaining = await db.mutation_queue.toArray();
    expect(remaining).toHaveLength(0);
  });

  it('should process pending update mutations', async () => {
    const updateMock = vi.fn().mockReturnValue({
      eq: () => Promise.resolve({ error: null }),
    });
    mockFrom.mockReturnValue({ update: updateMock });

    await enqueueMutation(db, {
      table: 'items',
      operation: 'update',
      record_id: 'item-1',
      payload: { name: 'Updated' },
      org_id: 'o',
      property_id: 'p',
    });

    const result = await processOutboundQueue(db, mockSupabase as any);
    expect(result.processed).toBe(1);
    expect(updateMock).toHaveBeenCalledWith({ name: 'Updated' });
  });

  it('should mark mutations as failed on error and increment retry', async () => {
    const insertMock = vi.fn().mockReturnValue({
      select: () => ({ single: () => Promise.resolve({ data: null, error: { message: 'RLS violation' } }) }),
    });
    mockFrom.mockReturnValue({ insert: insertMock });

    await enqueueMutation(db, {
      table: 'items',
      operation: 'insert',
      record_id: 'item-1',
      payload: { id: 'item-1', name: 'Test' },
      org_id: 'o',
      property_id: 'p',
    });

    const result = await processOutboundQueue(db, mockSupabase as any);
    expect(result.failed).toBe(1);

    const mutations = await db.mutation_queue.toArray();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].status).toBe('failed');
    expect(mutations[0].retry_count).toBe(1);
    expect(mutations[0].error).toBe('RLS violation');
  });

  it('should skip mutations that exceed max retries', async () => {
    await db.mutation_queue.put({
      id: 'mut-1',
      table: 'items',
      operation: 'insert',
      record_id: 'item-1',
      payload: { id: 'item-1' },
      org_id: 'o',
      property_id: 'p',
      created_at: Date.now(),
      status: 'failed',
      retry_count: 5,
      error: 'Permanent error',
    });

    const result = await processOutboundQueue(db, mockSupabase as any);
    expect(result.processed).toBe(0);
    expect(result.skipped).toBe(1);
  });

  it('should process mutations in FIFO order', async () => {
    const callOrder: string[] = [];
    mockFrom.mockImplementation(() => ({
      insert: (payload: any) => {
        callOrder.push(payload.id || payload[0]?.id);
        return { select: () => ({ single: () => Promise.resolve({ data: payload, error: null }) }) };
      },
    }));

    await enqueueMutation(db, { table: 'items', operation: 'insert', record_id: 'first', payload: { id: 'first' }, org_id: 'o', property_id: 'p' });
    await new Promise((r) => setTimeout(r, 5));
    await enqueueMutation(db, { table: 'items', operation: 'insert', record_id: 'second', payload: { id: 'second' }, org_id: 'o', property_id: 'p' });

    await processOutboundQueue(db, mockSupabase as any);
    expect(callOrder).toEqual(['first', 'second']);
  });
});

describe('Sync Engine — Inbound (syncPropertyData)', () => {
  let db: OfflineDatabase;

  beforeEach(async () => {
    db = new OfflineDatabase();
    await db.delete();
    db = new OfflineDatabase();
    vi.clearAllMocks();
  });

  type QueryResult = { data: unknown[] | null; error: unknown };
  function makeMockSupabase(
    responses: Record<string, QueryResult>,
    beforeRead?: (table: string, columns: string) => Promise<void>,
  ) {
    return {
      from: (table: string) => ({
        select: (columns: string) => {
          const chain = {
            eq: () => chain,
            gte: () => chain,
            then: (resolve: (value: QueryResult) => void, reject: (reason: unknown) => void) =>
              Promise.resolve(beforeRead?.(table, columns))
                .then(() => responses[table] ?? { data: [], error: null })
                .then(resolve, reject),
          };
          return chain;
        },
      }),
    } as unknown as Parameters<typeof syncPropertyData>[1];
  }

  it('runs up to four tables, refills a free slot, and waits for every table before resolving conflicts', async () => {
    const firstTables = ['items', 'item_types', 'custom_fields', 'item_updates'];
    const gates = new Map(firstTables.map(table => [table, Promise.withResolvers<void>()]));
    const started: string[] = [];
    const active = new Set<string>();
    let peak = 0;
    db.sync_metadata.hook('creating', (_id, row) => { active.delete(row.table_name); });
    const readConflicts = vi.spyOn(db.mutation_queue, 'where');
    const items = db.table('items');
    await items.bulkPut([
      { id: 'local-insert', property_id: 'prop-1', _synced_at: '' },
      { id: 'deleted-on-server', property_id: 'prop-1', _synced_at: '2020-01-01' },
      { id: 'other-property', property_id: 'prop-2', _synced_at: '2020-01-01' },
    ]);
    await enqueueMutation(db, {
      table: 'items', operation: 'update', record_id: 'server-item',
      payload: { name: 'Pending name' }, org_id: 'org-1', property_id: 'prop-1',
    });
    const supabase = makeMockSupabase({
      items: { data: [{ id: 'server-item', property_id: 'prop-1', updated_at: '2100-01-01' }], error: null },
    }, async (table, columns) => {
      if (columns === 'id') return;
      started.push(table);
      active.add(table);
      peak = Math.max(peak, active.size);
      await gates.get(table)?.promise;
    });

    const sync = syncPropertyData(db, supabase, 'prop-1', 'org-1');
    try {
      await vi.waitFor(() => expect(started).toHaveLength(4));
      expect(new Set(started)).toEqual(new Set(firstTables));
      // Keep three workers busy; the fourth must process the entire remaining queue.
      gates.get('item_types')!.resolve();
      await vi.waitFor(async () => expect(await db.sync_metadata.count()).toBe(11));
      expect(started).toHaveLength(14);
      expect(peak).toBe(4);
      expect(readConflicts).not.toHaveBeenCalled();
      expect(await db.mutation_queue.count()).toBe(1);
    } finally {
      gates.forEach(gate => gate.resolve());
      await sync;
    }
    expect(await db.sync_metadata.count()).toBe(14);
    expect(readConflicts).toHaveBeenCalledWith('status');
    expect(await db.mutation_queue.count()).toBe(0);
    expect(await items.get('local-insert')).toBeDefined();
    expect(await items.get('deleted-on-server')).toBeUndefined();
    expect(await items.get('other-property')).toBeDefined();
  });

  it('syncs update_types without timestamp filter (no created_at column)', async () => {
    const queryCalls: { table: string; method: string; args: any[] }[] = [];

    const supabase = {
      from: (table: string) => {
        const chain: Record<string, any> = {};
        chain.select = (...args: any[]) => { queryCalls.push({ table, method: 'select', args }); return chain; };
        chain.eq = (...args: any[]) => { queryCalls.push({ table, method: 'eq', args }); return chain; };
        chain.gte = (...args: any[]) => { queryCalls.push({ table, method: 'gte', args }); return chain; };
        chain.then = (resolve: (v: any) => void) => Promise.resolve({ data: [], error: null }).then(resolve);
        chain.catch = (reject: (e: any) => void) => Promise.resolve({ data: [], error: null }).catch(reject);
        return chain;
      },
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    } as unknown as Parameters<typeof syncPropertyData>[1];

    await syncPropertyData(db, supabase, 'prop-1', 'org-1');

    // update_types should NOT have a .gte() call (no timestamp column)
    const updateTypesGte = queryCalls.filter(c => c.table === 'update_types' && c.method === 'gte');
    expect(updateTypesGte).toHaveLength(0);

    // update_type_fields should NOT have a .gte() call either
    const updateTypeFieldsGte = queryCalls.filter(c => c.table === 'update_type_fields' && c.method === 'gte');
    expect(updateTypeFieldsGte).toHaveLength(0);

    // custom_fields should NOT have a .gte() call either
    const customFieldsGte = queryCalls.filter(c => c.table === 'custom_fields' && c.method === 'gte');
    expect(customFieldsGte).toHaveLength(0);
  });

  it('applies timestamp filter for tables with updated_at (e.g. item_types)', async () => {
    const queryCalls: { table: string; method: string; args: any[] }[] = [];

    const supabase = {
      from: (table: string) => {
        const chain: Record<string, any> = {};
        chain.select = (...args: any[]) => { queryCalls.push({ table, method: 'select', args }); return chain; };
        chain.eq = (...args: any[]) => { queryCalls.push({ table, method: 'eq', args }); return chain; };
        chain.gte = (...args: any[]) => { queryCalls.push({ table, method: 'gte', args }); return chain; };
        chain.then = (resolve: (v: any) => void) => Promise.resolve({ data: [], error: null }).then(resolve);
        chain.catch = (reject: (e: any) => void) => Promise.resolve({ data: [], error: null }).catch(reject);
        return chain;
      },
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } } }) },
    } as unknown as Parameters<typeof syncPropertyData>[1];

    await syncPropertyData(db, supabase, 'prop-1', 'org-1');

    // item_types SHOULD have a .gte('updated_at', ...) call (now has updated_at column)
    const itemTypesGte = queryCalls.filter(c => c.table === 'item_types' && c.method === 'gte');
    expect(itemTypesGte).toHaveLength(1);
    expect(itemTypesGte[0].args[0]).toBe('updated_at');

    // items SHOULD have a .gte('updated_at', ...) call (has updated_at)
    const itemsGte = queryCalls.filter(c => c.table === 'items' && c.method === 'gte');
    expect(itemsGte).toHaveLength(1);
    expect(itemsGte[0].args[0]).toBe('updated_at');
  });

  it('stores synced update_types in IndexedDB', async () => {
    const mockUpdateTypes = [
      { id: 'ut-1', name: 'Maintenance', icon: '🔧', is_global: true, item_type_id: null, sort_order: 0, org_id: 'org-1', min_role_create: null, min_role_edit: null, min_role_delete: null },
      { id: 'ut-2', name: 'Observation', icon: '👀', is_global: true, item_type_id: null, sort_order: 1, org_id: 'org-1', min_role_create: null, min_role_edit: null, min_role_delete: null },
    ];

    const supabase = makeMockSupabase({
      update_types: { data: mockUpdateTypes, error: null },
    });

    await syncPropertyData(db, supabase, 'prop-1', 'org-1');

    const stored = await db.update_types.toArray();
    expect(stored).toHaveLength(2);
    expect(stored.map(t => t.name).sort()).toEqual(['Maintenance', 'Observation']);
    expect(stored[0]._synced_at).toBeTruthy();
  });

  it('settles in-flight table writes before propagating an unexpected failure', async () => {
    const initialReads = Promise.withResolvers<void>();
    const releasePeers = Promise.withResolvers<void>();
    const failure = new Error('disconnected database');
    const started: string[] = [];
    const readConflicts = vi.spyOn(db.mutation_queue, 'where');
    const supabase = makeMockSupabase({}, async (table, columns) => {
      if (columns === 'id') return;
      started.push(table);
      if (started.length === 4) initialReads.resolve();
      await initialReads.promise;
      if (table === 'items') throw failure;
      await releasePeers.promise;
    });
    let settled = false;
    const outcome = syncPropertyData(db, supabase, 'prop-1', 'org-1')
      .catch(reason => reason).finally(() => { settled = true; });
    try {
      await vi.waitFor(() => expect(started).toHaveLength(4));
      expect(settled).toBe(false);
    } finally {
      initialReads.resolve();
      releasePeers.resolve();
    }
    expect(await outcome).toBe(failure);
    expect(started).toHaveLength(4);
    expect(await db.sync_metadata.count()).toBe(3);
    expect(readConflicts).not.toHaveBeenCalled();
  });

  it('records error status when sync fails for a table', async () => {
    await db.sync_metadata.put({
      id: 'prop-1:update_types', property_id: 'prop-1', table_name: 'update_types',
      last_synced_at: '2025-01-01', record_count: 2, status: 'fresh',
    });
    const supabase = makeMockSupabase({
      update_types: { data: null, error: { message: 'relation does not exist' } },
    });

    await syncPropertyData(db, supabase, 'prop-1', 'org-1');

    const meta = await db.sync_metadata.get('prop-1:update_types');
    expect(meta?.status).toBe('error');
    expect(meta?.last_synced_at).toBe('2025-01-01');
    expect(meta?.record_count).toBe(2);
    expect((await db.sync_metadata.get('prop-1:org_memberships'))?.status).toBe('fresh');
  });
});
