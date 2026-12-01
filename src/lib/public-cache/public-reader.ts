import { createClient } from '@supabase/supabase-js';

/** Public presentation fields only. Never copy memberships, roles, sessions,
 * signed URLs or arbitrary service-role rows into a public generation. */
export const publicColumns = {
  items: ['id', 'org_id', 'property_id', 'name', 'description', 'latitude', 'longitude', 'item_type_id',
    'custom_field_values', 'status', 'created_at', 'updated_at', 'created_by'],
  item_types: ['id', 'org_id', 'name', 'icon', 'color', 'sort_order', 'layout', 'created_at'],
  custom_fields: ['id', 'org_id', 'item_type_id', 'name', 'field_type', 'options', 'required', 'sort_order'],
  item_updates: ['id', 'org_id', 'property_id', 'item_id', 'update_type_id', 'content', 'update_date',
    'created_at', 'created_by', 'anon_name', 'custom_field_values'],
  update_types: ['id', 'org_id', 'name', 'icon', 'is_global', 'item_type_id', 'sort_order',
    'min_role_create', 'min_role_edit', 'min_role_delete'],
  update_type_fields: ['id', 'org_id', 'update_type_id', 'name', 'field_type', 'options', 'required', 'sort_order'],
  photos: ['id', 'org_id', 'property_id', 'item_id', 'update_id', 'storage_path', 'caption', 'is_primary', 'created_at'],
  entities: ['id', 'org_id', 'entity_type_id', 'name', 'external_id', 'created_at', 'updated_at'],
  entity_types: ['id', 'org_id', 'name', 'icon', 'created_at', 'updated_at'],
} as const;

export type PublicTable = keyof typeof publicColumns;
export type PublicRows = Record<PublicTable, Record<string, unknown>[]>;
export type PublicScope = { orgId: string; propertyId: string };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const propertyTables = new Set<PublicTable>(['items', 'item_updates', 'photos']);
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** A JSON value is visible only with its anonymous-readable field definition.
 * The original panel does not display orphaned/private custom-field keys. */
export function publicFieldValues(rows: PublicRows): PublicRows {
  const project = (values: unknown, fields: Record<string, unknown>[]): Record<string, unknown> => {
    if (!isRecord(values)) throw Error('Invalid public custom fields');
    const allowed = new Set(fields.map(field => field.id));
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      if (!allowed.has(key)) continue;
      if (value !== null && !['string', 'number', 'boolean'].includes(typeof value) ||
          typeof value === 'number' && !Number.isFinite(value)) throw Error('Invalid public custom field value');
      result[key] = value;
    }
    return result;
  };
  return {
    ...rows,
    items: rows.items.map(item => ({ ...item, custom_field_values: project(item.custom_field_values,
      rows.custom_fields.filter(field => field.item_type_id === item.item_type_id)) })),
    item_updates: rows.item_updates.map(update => ({ ...update, custom_field_values: project(update.custom_field_values,
      rows.update_type_fields.filter(field => field.update_type_id === update.update_type_id)) })),
  };
}

function assertAnonKey(value: string): void {
  try {
    const segments = value.split('.');
    const claims: unknown = JSON.parse(atob(segments[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (!claims || typeof claims !== 'object' || !('role' in claims) || claims.role !== 'anon' ||
        !('exp' in claims) || typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) throw Error();
  } catch { throw Error('A current anonymous API key is required'); }
}

async function boundedResponse(response: Response, limit = 2_000_000): Promise<Response> {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) {
    await response.body?.cancel(); throw Error('Public response exceeds bound');
  }
  const reader = response.body?.getReader();
  if (!reader) return response;
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error('Public response exceeds bound');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined); throw error;
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  const headers = new Headers(response.headers);
  headers.delete('content-encoding'); headers.delete('transfer-encoding');
  headers.set('content-length', String(size));
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

/** This reader always exercises the real API's anonymous RLS. Source revision
 * checks before/after the whole capture are the publisher's responsibility. */
export function createAnonymousReadClient(api: string, anonKey: string, transport: typeof fetch = fetch) {
    const origin = new URL(api);
    if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash ||
        origin.pathname !== '/' || !origin.hostname.endsWith('.run.app')) throw Error('Expected the isolated HTTPS API');
    assertAnonKey(anonKey);
    const guardedFetch: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const table = url.pathname.replace('/rest/v1/', '');
      const related = ['properties', 'orgs', 'knowledge_items', 'knowledge_attachments',
        'maintenance_projects', 'maintenance_project_items', 'geo_layers', 'geo_layer_properties'];
      const authorCards = request.method === 'POST' && request.url === origin.origin + '/rest/v1/rpc/get_author_cards';
      const tableRead = request.method === 'GET' && (Object.hasOwn(publicColumns, table) || related.includes(table));
      if (url.origin !== origin.origin || !(tableRead || authorCards) ||
          !url.pathname.startsWith('/rest/v1/') || request.headers.has('cookie') ||
          request.headers.get('authorization') !== 'Bearer ' + anonKey ||
          request.headers.get('apikey') !== anonKey) throw Error('Public reader request boundary rejected');
      let forwarded = request;
      if (authorCards) {
        // This audited STABLE RPC is the only POST read. A queried GET would
        // acquire a gateway publication intent and recursively fence capture.
        if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) throw Error('Invalid public attribution request');
        const body = await (await boundedResponse(new Response(request.body, { headers: request.headers }), 400_000)).text();
        const args: unknown = JSON.parse(body);
        if (!isRecord(args) || Object.keys(args).length !== 2 || typeof args.p_org_id !== 'string' || !uuid.test(args.p_org_id) ||
            !Array.isArray(args.p_user_ids) || args.p_user_ids.length < 1 || args.p_user_ids.length > 10_000 ||
            args.p_user_ids.some(value => typeof value !== 'string' || !uuid.test(value)) ||
            new Set(args.p_user_ids).size !== args.p_user_ids.length) throw Error('Invalid public attribution request');
        forwarded = new Request(request, { body });
      }
      const response = await transport(forwarded, {
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      });
      if (response.redirected || response.headers.has('set-cookie')) throw Error('Stateful public response rejected');
      return boundedResponse(response, table === 'geo_layers' ? 8_000_000 : 2_000_000);
    };
    return createClient(origin.origin, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: 'Bearer ' + anonKey }, fetch: guardedFetch },
    });
}

export class AnonymousPublicReader {
  private readonly client;

  constructor(api: string, anonKey: string, transport: typeof fetch = fetch) {
    this.client = createAnonymousReadClient(api, anonKey, transport);
  }

  async table(table: PublicTable, scope: PublicScope): Promise<Record<string, unknown>[]> {
    if (!Object.hasOwn(publicColumns, table) || !uuid.test(scope.orgId) || !uuid.test(scope.propertyId)) {
      throw Error('Invalid public read scope');
    }
    const fields = publicColumns[table];
    const records: Record<string, unknown>[] = [];
    const ids = new Set<string>();
    const pageSize = 1000;
    let expected: number | null = null;
    for (let offset = 0; offset < 10_000; offset += pageSize) {
      let query = this.client.from(table).select(fields.join(','), { count: 'exact' })
        .eq('org_id', scope.orgId).order('id').range(offset, offset + pageSize - 1);
      if (propertyTables.has(table)) query = query.eq('property_id', scope.propertyId);
      const response = await query;
      const { error, count } = response;
      const data: unknown = response.data;
      if (error || !Array.isArray(data) || !Number.isInteger(count) || count === null || count < 0 ||
          count > 10_000 || expected !== null && count !== expected) throw Error('Incomplete anonymous public read');
      expected = count;
      if (data.length > pageSize || records.length + data.length > expected) throw Error('Invalid public page');
      for (const entry of data) {
        if (!isRecord(entry) || typeof entry.id !== 'string' || !uuid.test(entry.id) ||
            entry.org_id !== scope.orgId || propertyTables.has(table) && entry.property_id !== scope.propertyId ||
            ids.has(entry.id) || fields.some(field => !(field in entry))) {
          throw Error('Public row scope or shape rejected');
        }
        // Projection remains closed even if a faulty upstream returns extra fields.
        records.push(Object.fromEntries(fields.map(field => [field, entry[field]])));
        ids.add(entry.id);
      }
      if (records.length === expected) return records;
      if (data.length === 0) throw Error('Missing public page');
    }
    throw Error('Public dataset exceeds bound');
  }

  async capture(scope: PublicScope): Promise<PublicRows> {
    const tables = Object.keys(publicColumns) as PublicTable[];
    const result: Partial<PublicRows> = {};
    let next = 0;
    let failure: unknown;
    const worker = async () => {
      while (!failure && next < tables.length) {
        const table = tables[next++];
        try { result[table] = await this.table(table, scope); }
        catch (error) { failure = error; }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    if (failure) throw failure;
    if (tables.some(table => !result[table])) throw Error('Incomplete public dataset');
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 8_000_000) {
      throw Error('Public dataset exceeds bound');
    }
    // All keys are established by the complete table plan above.
    return publicFieldValues(result as PublicRows);
  }
}
