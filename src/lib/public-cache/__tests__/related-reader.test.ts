// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readRelatedPublicData } from '../related-reader';
import { AnonymousPublicReader, type PublicRows } from '../public-reader';
import { article, item, itemType, org, property, view } from './fixture';
import { needsPublicationFence } from '../../../../deploy/compat/gateway.mjs';

const api = 'https://api-fixture.run.app';
const anon = 'fixture.' + Buffer.from(JSON.stringify({ role: 'anon', exp: Date.now() / 1000 + 3600 })).toString('base64url') + '.fixture';
const source = () => view().rows as unknown as PublicRows;
function transport(overrides: Record<string, unknown[]> = {}, inspect?: (request: Request) => void): typeof fetch {
  const fixture = view();
  const tables: Record<string, unknown[]> = {
    properties: [fixture.property], orgs: [], knowledge_items: fixture.knowledge,
    maintenance_projects: [{ ...fixture.maintenance[item][0], org_id: org, property_id: property, private_note: 'Not public' }],
    maintenance_project_items: [{ maintenance_project_id: itemType, item_id: item, org_id: org, completed_at: null }],
    geo_layer_properties: [], geo_layers: [], knowledge_attachments: [], ...overrides,
  };
  return async (input, init) => {
    const request = new Request(input, init); inspect?.(request);
    const table = new URL(request.url).pathname.slice('/rest/v1/'.length);
    if (!(table in tables)) throw Error('Unexpected public table');
    const rows = tables[table];
    return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
  };
}

describe('original-interface related public capture', () => {
  it('captures scoped knowledge and maintenance through anonymous RLS and drops nonpresentation fields', async () => {
    let reads = 0;
    const result = await readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, source(), transport({}, request => {
      reads++; const url = new URL(request.url);
      expect(request.method).toBe('GET'); expect(request.credentials).toBe('omit');
      expect(request.headers.get('authorization')).toBe('Bearer ' + anon);
      expect(request.headers.has('cookie')).toBe(false);
      if (url.pathname !== '/rest/v1/knowledge_attachments' && url.pathname !== '/rest/v1/orgs') {
        expect(url.searchParams.get('org_id')).toBe('eq.' + org);
      }
      expect(url.searchParams.get('select')).not.toContain('password');
      expect(url.searchParams.get('select')).not.toContain('source_filename');
    }));
    expect(reads).toBe(7);
    expect(result.property.id).toBe(property);
    expect(result.allowPublicContributions).toBe(false);
    expect(result.knowledge[0].title).toBe('Public article');
    expect(result.maintenance[item][0].title).toBe('Public maintenance');
    expect(JSON.stringify(result)).not.toContain('private_note');
    expect(JSON.stringify(result)).not.toContain('Not public');
  });

  it('fails tenant-crossing or denied reads rather than silently replacing their content with empty data', async () => {
    await expect(readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, source(),
      transport({ knowledge_items: [{ ...view().knowledge[0], org_id: property }] }))).rejects.toThrow('scope');
    const underlying = transport();
    await expect(readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, source(), async (input, init) =>
      new URL(new Request(input, init).url).pathname.endsWith('/knowledge_attachments')
        ? Response.json({ code: '42P17' }, { status: 500 }) : underlying(input, init))).rejects.toThrow('Incomplete');
  });

  it('captures a nonempty public update author through a bounded POST read without recursively fencing publication', async () => {
    const author = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', snapshot = source();
    snapshot.item_updates = [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', org_id: org, property_id: property,
      item_id: item, update_type_id: itemType, content: 'Public observation', update_date: '2026-11-28',
      created_at: '2026-11-28T12:00:00Z', created_by: author, anon_name: null, custom_field_values: {} }];
    const card = { id: author, display_name: 'Public author', avatar_url: null, role: 'viewer', update_count: 1 };
    const related = transport({ 'rpc/get_author_cards': [card] }); let authorReads = 0;
    const wire: typeof fetch = async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url), table = url.pathname.slice('/rest/v1/'.length);
      expect(needsPublicationFence(url.pathname + url.search, request.method)).toBe(false);
      if (table === 'rpc/get_author_cards') {
        authorReads++; expect(request.method).toBe('POST'); expect(request.url).toBe(api + '/rest/v1/rpc/get_author_cards');
        expect(await request.clone().json()).toEqual({ p_org_id: org, p_user_ids: [author] });
      }
      if (Object.hasOwn(snapshot, table)) {
        const rows = snapshot[table as keyof PublicRows];
        return Response.json(rows, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } });
      }
      return related(request);
    };
    const base = await new AnonymousPublicReader(api, anon, wire).capture({ orgId: org, propertyId: property });
    const captured = await readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, base, wire);
    expect(base.item_updates).toHaveLength(1); expect(captured.authorCards).toEqual([card]); expect(authorReads).toBe(1);
  });

  it('never publishes a hidden or private attachment filename, even if an upstream join is faulty', async () => {
    const attachment = { knowledge_item_id: article, vault_item_id: itemType, sort_order: 0, vault_items: null };
    const hidden = await readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, source(), transport({ knowledge_attachments: [attachment] }));
    expect(hidden.attachments).toEqual({});
    await expect(readRelatedPublicData(api, anon, { orgId: org, propertyId: property }, source(), transport({ knowledge_attachments: [{
      ...attachment, vault_items: { id: itemType, org_id: org, file_name: 'Private fixture name', mime_type: 'application/pdf', file_size: 12,
        visibility: 'private', storage_bucket: 'vault-private' },
    }] }))).rejects.toThrow('Private');
  });
});
