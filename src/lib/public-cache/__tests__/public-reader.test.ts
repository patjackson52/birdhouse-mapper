// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AnonymousPublicReader, createAnonymousReadClient, publicColumns, publicFieldValues, type PublicRows, type PublicTable } from '../public-reader';
import { needsPublicationFence } from '../../../../deploy/compat/gateway.mjs';

const api = 'https://api-fixture.run.app';
const scope = {
  orgId: '11111111-1111-4111-8111-111111111111',
  propertyId: '22222222-2222-4222-8222-222222222222',
};
const rowId = '33333333-3333-4333-8333-333333333333';
const key = (role = 'anon') => 'fixture.' + Buffer.from(JSON.stringify({ role, exp: Date.now() / 1000 + 300 })).toString('base64url') + '.fixture';
const row = (table: PublicTable) => ({
  ...Object.fromEntries(publicColumns[table].map(field => [field, null])),
  id: rowId, org_id: scope.orgId, property_id: scope.propertyId,
});
const output = (rows: unknown[], total = rows.length) => Response.json(rows, {
  headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${total}` : `*/${total}` },
});

describe('real anonymous public read capture', () => {
  it('retains only values with a same-type public field definition, without altering source rows', () => {
    const rows: PublicRows = {
      items: [], item_types: [], custom_fields: [], item_updates: [], update_types: [],
      update_type_fields: [], photos: [], entities: [], entity_types: [],
    };
    rows.items = [{ id: rowId, item_type_id: 'type-a', custom_field_values: { public: 'Shown', hidden: 'Hidden' } }];
    rows.custom_fields = [{ id: 'public', item_type_id: 'type-a' }, { id: 'hidden', item_type_id: 'type-b' }];
    rows.item_updates = [{ update_type_id: 'update-a', custom_field_values: { allowed: 0, other: 'Hidden' } }];
    rows.update_type_fields = [{ id: 'allowed', update_type_id: 'update-a' }];
    const result = publicFieldValues(rows);
    expect(result.items[0].custom_field_values).toEqual({ public: 'Shown' });
    expect(result.item_updates[0].custom_field_values).toEqual({ allowed: 0 });
    expect(rows.items[0].custom_field_values).toHaveProperty('hidden');
  });

  it('uses exact anonymous credentials, omits cookies and keeps a closed projection', async () => {
    const anon = key();
    let verified = false;
    const reader = new AnonymousPublicReader(api, anon, async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      expect(request.headers.get('authorization')).toBe('Bearer ' + anon);
      expect(request.headers.get('apikey')).toBe(anon);
      expect(request.headers.has('cookie')).toBe(false);
      expect(request.credentials).toBe('omit');
      expect(request.redirect).toBe('error');
      expect(url.searchParams.get('org_id')).toBe('eq.' + scope.orgId);
      expect(url.searchParams.get('property_id')).toBe('eq.' + scope.propertyId);
      verified = true;
      return output([{ ...row('items'), private_note: 'must not publish', memberships: ['private'] }]);
    });
    const rows = await reader.table('items', scope);
    expect(verified).toBe(true);
    expect(rows[0]).not.toHaveProperty('private_note');
    expect(rows[0]).not.toHaveProperty('memberships');
  });

  it('rejects service credentials, unknown targets, wrong scopes and stateful results', async () => {
    expect(() => new AnonymousPublicReader(api, key('service_role'))).toThrow('anonymous');
    expect(() => new AnonymousPublicReader('https://unrelated.invalid', key())).toThrow();
    for (const wrong of [{ ...row('items'), org_id: rowId }, { ...row('items'), property_id: rowId }]) {
      await expect(new AnonymousPublicReader(api, key(), async () => output([wrong]))
        .table('items', scope)).rejects.toThrow();
    }
    const stateful = output([row('items')]); stateful.headers.set('set-cookie', 'session=fixture');
    await expect(new AnonymousPublicReader(api, key(), async () => stateful).table('items', scope)).rejects.toThrow();
  });

  it('allows only the audited anonymous author-card POST without acquiring a gateway publication intent', async () => {
    const anon = key(); let calls = 0;
    const client = createAnonymousReadClient(api, anon, async (input, init) => {
      const request = new Request(input, init); calls++;
      expect(request.url).toBe(api + '/rest/v1/rpc/get_author_cards'); expect(request.method).toBe('POST');
      expect(request.headers.get('authorization')).toBe('Bearer ' + anon); expect(request.headers.get('apikey')).toBe(anon);
      expect(request.headers.has('cookie')).toBe(false); expect(request.credentials).toBe('omit'); expect(request.cache).toBe('no-store');
      expect(needsPublicationFence(new URL(request.url).pathname, request.method)).toBe(false);
      expect(await request.json()).toEqual({ p_org_id: scope.orgId, p_user_ids: [rowId] });
      return Response.json([]);
    });
    expect((await client.rpc('get_author_cards', { p_org_id: scope.orgId, p_user_ids: [rowId] })).error).toBeNull();
    expect(calls).toBe(1);
  });

  it('rejects generic writes, queried or GET RPC variants and unbounded or malformed attribution arguments before transport', async () => {
    let calls = 0;
    const client = createAnonymousReadClient(api, key(), async () => { calls++; return Response.json([]); });
    const args = { p_org_id: scope.orgId, p_user_ids: [rowId] };
    for (const result of [
      client.from('items').insert({ id: rowId }), client.rpc('other_rpc', args),
      client.rpc('get_author_cards?extra=1', args), client.rpc('get_author_cards?', args),
      client.rpc('get_author_cards', args, { get: true }),
      ...[
        { ...args, p_org_id: 'invalid' }, { ...args, p_user_ids: ['invalid'] },
        { ...args, p_user_ids: [] }, { ...args, p_user_ids: [rowId, rowId] },
        { ...args, extra: true }, { p_org_id: scope.orgId },
        { ...args, p_user_ids: Array.from({ length: 10_001 }, () => rowId) },
        { ...args, extra: 'x'.repeat(400_001) },
      ].map(value => client.rpc('get_author_cards', value)),
    ]) expect((await result).error).toBeTruthy();
    expect(calls).toBe(0);
  });

  it('fails incomplete or denied reads instead of publishing an empty replacement', async () => {
    for (const response of [output([], 2), Response.json([], { headers: {} }),
      Response.json({ code: '42501' }, { status: 403 }), output([row('items'), row('items')])]) {
      await expect(new AnonymousPublicReader(api, key(), async () => response).table('items', scope)).rejects.toThrow();
    }
  });

  it('cancels an oversized response before the SDK can buffer an unbounded JSON body', async () => {
    let cancelled = false;
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(2_000_001)); },
      cancel() { cancelled = true; },
    }), { headers: { 'content-range': '*/0', 'content-type': 'application/json' } });
    await expect(new AnonymousPublicReader(api, key(), async () => response).table('items', scope)).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it('reads beyond the API page cap and rejects a changing count across pages', async () => {
    const records = Array.from({ length: 1001 }, (_, index) => ({
      ...row('items'), id: '33333333-3333-4333-8333-' + String(index + 1).padStart(12, '0'),
    }));
    let pages = 0;
    const reader = new AnonymousPublicReader(api, key(), async input => {
      const url = new URL(new Request(input).url);
      const offset = Number(url.searchParams.get('offset'));
      pages++;
      return output(records.slice(offset, offset + 1000), records.length);
    });
    expect(await reader.table('items', scope)).toHaveLength(1001);
    expect(pages).toBe(2);
    let changingPage = 0;
    const changing = new AnonymousPublicReader(api, key(), async () => {
      changingPage++;
      return changingPage === 1 ? output(records.slice(0, 1000), 1001) : output([records[1000]], 1002);
    });
    await expect(changing.table('items', scope)).rejects.toThrow('Incomplete');
  });

  it('bounds parallel source reads and returns exactly the complete planned public table set', async () => {
    let active = 0, maximum = 0;
    const reader = new AnonymousPublicReader(api, key(), async () => {
      active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--; return output([]);
    });
    const result = await reader.capture(scope);
    expect(maximum).toBeLessThanOrEqual(4);
    expect(Object.keys(result).sort()).toEqual(Object.keys(publicColumns).sort());
    expect(Object.values(result).every(rows => rows.length === 0)).toBe(true);
  });
});
