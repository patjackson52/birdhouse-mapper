import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { loadSelectedAccountDetail, type DetailRequest } from '../detail-loader';
import { view, org, property, item as itemId, now } from './fixture';

const mock = vi.hoisted(() => ({ normal: vi.fn(), raw: vi.fn(), getUser: vi.fn(), getSession: vi.fn(), identity: vi.fn(), rpc: vi.fn(), fetch: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: mock.normal }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mock.raw }));
vi.mock('@/lib/offline/account-identity', () => ({ currentOfflineIdentity: mock.identity }));
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', token = 'synthetic-private-detail-credential';
const api = 'https://fairbanks-compat-cache-89400879355.us-east1.run.app';
let identity: { subject: string; fingerprint: string } | null, input: DetailRequest;
let tables: Record<string, unknown[]>;
let reads: { table: string; select?: string; filters: [string, string, unknown][] }[];
let scope: unknown;
let deferredUpdates: Promise<{ data: unknown; error: null }> | undefined;
beforeEach(async () => {
  vi.clearAllMocks(); deferredUpdates = undefined; reads = [];
  vi.stubGlobal('crypto', webcrypto); vi.stubGlobal('location', { hostname: 'fairbanks-eagle-update-cache.patjackson52.workers.dev' });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', api); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'synthetic-public-key');
  const digest = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  identity = { subject: actor, fingerprint: Buffer.from(digest).toString('hex') };
  input = { actorId: actor, actorKey: org + ':' + property + ':' + actor + ':' + identity.fingerprint,
    orgId: org, propertyId: property, itemId, publicAuthors: [], isCurrentActor: vi.fn(async () => true) };
  mock.identity.mockImplementation(async () => identity);
  mock.getSession.mockResolvedValue({ data: { session: { access_token: token, user: { id: actor }, expires_at: Math.floor(Date.now() / 1000) + 3600 } }, error: null });
  mock.getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  mock.normal.mockReturnValue({ auth: { getSession: mock.getSession, getUser: mock.getUser } });
  const fixture = view();
  tables = {
    users: [{ id: actor, deleted_at: null, is_temporary: false, session_expires_at: null }], temporary_access_grants: [],
    items: fixture.rows.items, item_types: fixture.rows.item_types, custom_fields: [], item_entities: [], update_entities: [], entities: [], entity_types: [],
    item_updates: [{ id: 'private-update', item_id: itemId, update_type_id: 'type', content: 'Authorized history', update_date: now,
      created_at: now, created_by: actor, anon_name: null, org_id: org, property_id: property, custom_field_values: {} }],
    photos: [{ ...fixture.rows.photos[0], update_id: 'private-update', storage_path: 'authorized-only/photo.png' }],
    update_types: [{ id: 'type', name: 'Private observation', icon: '📝', is_global: true, item_type_id: null, sort_order: 0, org_id: org,
      min_role_create: null, min_role_edit: null, min_role_delete: null }], update_type_fields: [],
  };
  scope = { canSave: true, expiresAt: Date.now() + 3600000 };
  mock.rpc.mockImplementation(async name => ({ data: name === 'offline_field_scope' ? scope : [{ id: actor, display_name: 'Authorized author', avatar_url: null, role: 'org_staff', update_count: 1 }], error: null }));
  mock.raw.mockReturnValue({ rpc: mock.rpc, storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: api + '/storage/v1/object/public/vault-public/' + path } }) }) },
    from: (table: string) => {
      const read = { table, filters: [] as [string, string, unknown][], select: '' }; reads.push(read);
      const result = () => table === 'item_updates' && deferredUpdates ? deferredUpdates : Promise.resolve({ data: tables[table], error: null });
      const query = { select: (columns: string) => { read.select = columns; return query; },
        eq: (column: string, value: unknown) => { read.filters.push(['eq', column, value]); return query; },
        is: (column: string, value: unknown) => { read.filters.push(['is', column, value]); return query; },
        in: (column: string, value: unknown) => { read.filters.push(['in', column, value]); return query; }, order: () => query,
        maybeSingle: async () => ({ data: tables[table]?.[0] ?? null, error: null }), then: (yes: (value: unknown) => unknown, no: (reason: unknown) => unknown) => result().then(yes, no) };
      return query;
    } });
  mock.fetch.mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }));
  vi.stubGlobal('fetch', mock.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('selected account detail RLS loader', () => {
  it('loads authorized history with fixed verified credentials and explicit selected-item dependencies', async () => {
    const original = view(), serialized = JSON.stringify(original);
    const detail = await loadSelectedAccountDetail(input);
    expect(detail.item.updates[0].content).toBe('Authorized history');
    expect(detail.item.updates[0].createdByProfile?.display_name).toBe('Authorized author');
    expect(detail.item.stats.updatesCount).toBe(1);
    expect(mock.getUser).toHaveBeenCalledWith(token);
    expect(mock.raw).toHaveBeenCalledWith(api, 'synthetic-public-key', { global: { headers: { Authorization: 'Bearer ' + token } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    for (const table of ['items', 'item_updates', 'photos']) {
      expect(reads.find(read => read.table === table)?.filters).toEqual(expect.arrayContaining([['eq', 'org_id', org], ['eq', 'property_id', property], ['eq', table === 'items' ? 'id' : 'item_id', itemId]]));
    }
    expect(reads.find(read => read.table === 'item_updates')?.filters).toContainEqual(['is', 'deleted_at', null]);
    expect(reads.every(read => !!read.select && !read.select.includes('*'))).toBe(true);
    expect(reads.find(read => read.table === 'update_types')?.filters).toContainEqual(['in', 'id', ['type']]);
    expect(reads.find(read => read.table === 'update_entities')?.filters).toContainEqual(['in', 'update_id', ['private-update']]);
    expect(mock.rpc).toHaveBeenCalledWith('offline_field_scope', { p_property_id: property });
    expect(mock.rpc).toHaveBeenCalledWith('get_author_cards', { p_org_id: org, p_user_ids: [actor] });
    expect(mock.rpc.mock.calls.every(call => call.length === 2)).toBe(true);
    expect(mock.fetch).not.toHaveBeenCalled();
    expect(JSON.stringify(original)).toBe(serialized);
  });

  it('fetches selected photos lazily with no-store and fixed auth instead of a public alias', async () => {
    const detail = await loadSelectedAccountDetail(input);
    const signal = new AbortController().signal;
    const photo = await detail.media.readPhoto('authorized-only/photo.png', signal);
    // fetch's Blob and jsdom's Blob can belong to different realms (Node22).
    expect(photo.type).toBe('image/png');
    expect(photo.size).toBe(3);
    expect(Array.from(new Uint8Array(await photo.arrayBuffer()))).toEqual([1, 2, 3]);
    expect(mock.fetch).toHaveBeenCalledWith(api + '/storage/v1/object/public/vault-public/authorized-only/photo.png', {
      signal, cache: 'no-store', credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + token, apikey: 'synthetic-public-key' },
    });
    await expect(detail.media.readPhoto('unrelated.png', signal)).rejects.toThrow('account_detail_unavailable');
    expect(mock.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a delayed former credential response and never installs its data', async () => {
    let finish!: (value: { data: unknown; error: null }) => void;
    deferredUpdates = new Promise(resolve => { finish = resolve; });
    const loading = loadSelectedAccountDetail(input);
    await vi.waitFor(() => expect(reads.some(read => read.table === 'item_updates')).toBe(true));
    identity = { subject: actor, fingerprint: 'rotated' };
    finish({ data: tables.item_updates, error: null });
    await expect(loading).rejects.toThrow('account_detail_unavailable');
    expect(mock.rpc.mock.calls.some(call => call[0] === 'get_author_cards')).toBe(false);
  });

  it.each(['scope', 'expired', 'foreign-grant', 'foreign-row', 'mismatched-user'])('fails closed for %s before returning private content', async mode => {
    if (mode === 'scope') scope = null;
    if (mode === 'expired') tables.users = [{ id: actor, is_temporary: true, deleted_at: null, session_expires_at: new Date(Date.now() - 1).toISOString() }];
    if (mode === 'foreign-grant') tables.temporary_access_grants = [{ org_id: 'foreign', status: 'active', valid_from: new Date(Date.now() - 1000).toISOString(), valid_until: new Date(Date.now() + 10000).toISOString() }];
    if (mode === 'foreign-row') tables.item_updates = [{ ...(tables.item_updates[0] as object), property_id: 'foreign' }];
    if (mode === 'mismatched-user') mock.getUser.mockResolvedValue({ data: { user: { id: 'another-user' } }, error: null });
    await expect(loadSelectedAccountDetail(input)).rejects.toThrow('account_detail_unavailable');
    expect(mock.fetch).not.toHaveBeenCalled();
    if (mode !== 'foreign-row') expect(reads.some(read => read.table === 'item_updates')).toBe(false);
  });

  it('caps private detail/media lifetime at the fresh scoped grant expiry', async () => {
    scope = { canSave: true, expiresAt: Date.now() + 500 };
    const detail = await loadSelectedAccountDetail(input);
    expect(detail.expiresAt).toBe((scope as { expiresAt: number }).expiresAt);
    vi.useFakeTimers(); vi.setSystemTime(detail.expiresAt + 1);
    await expect(detail.media.readPhoto('authorized-only/photo.png', new AbortController().signal)).rejects.toThrow();
    expect(mock.fetch).not.toHaveBeenCalled();
  });

  it('retains only already-public author cards if the live author RPC is unavailable', async () => {
    input.publicAuthors = [{ id: actor, display_name: 'Public author', avatar_url: null, role: 'viewer', update_count: 0 }];
    mock.rpc.mockImplementation(async name => name === 'get_author_cards' ? { data: null, error: { message: 'unavailable' } } : { data: scope, error: null });
    expect((await loadSelectedAccountDetail(input)).item.updates[0].createdByProfile?.display_name).toBe('Public author');
  });
});
