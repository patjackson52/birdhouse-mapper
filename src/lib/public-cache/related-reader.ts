import { createAnonymousReadClient, type PublicRows, type PublicScope } from './public-reader';
import type { PublicAttachment, PublicKnowledge, PublicMaintenance } from './view';
import type { OfflineProperty } from '@/lib/offline/types';
import type { GeoLayerProperty, GeoLayerSummary } from '@/lib/geo/types';
import type { AuthorCard } from '@/lib/types';
import type { FeatureCollection } from 'geojson';

type RecordRow = Record<string, unknown>;
type Page = PromiseLike<{ data: unknown; error: unknown; count: number | null }>;
const id = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const isRecord = (v: unknown): v is RecordRow => !!v && typeof v === 'object' && !Array.isArray(v);
function text(v: unknown, limit = 100_000): string { if (typeof v !== 'string' || v.length > limit) throw Error('Invalid public text'); return v; }
function nullable(v: unknown): string | null { return v === null ? null : text(v); }
function uuid(v: unknown): string { if (typeof v !== 'string' || !id.test(v)) throw Error('Invalid public identifier'); return v; }
function integer(v: unknown): number { if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw Error('Invalid public integer'); return v; }
function scoped(row: RecordRow, scope: PublicScope, property = false) {
  if (row.org_id !== scope.orgId || property && row.property_id !== scope.propertyId) throw Error('Related public scope rejected');
}

/** Bounded exact-count pagination also covers composite-key relationship rows.
 * The source revision witness brackets all calls at the publisher layer. */
async function all(query: (offset: number) => Page, key: (row: RecordRow) => string): Promise<RecordRow[]> {
  const rows: RecordRow[] = [], seen = new Set<string>();
  let count: number | null = null;
  for (let offset = 0; offset < 10_000; offset += 1000) {
    const result = await query(offset);
    if (result.error || !Array.isArray(result.data) || result.count === null || !Number.isSafeInteger(result.count) ||
        result.count < 0 || result.count > 10_000 || count !== null && count !== result.count) throw Error('Incomplete related public read');
    count = result.count;
    for (const value of result.data) {
      if (!isRecord(value)) throw Error('Invalid related row');
      const identity = key(value);
      if (seen.has(identity)) throw Error('Duplicate related row');
      seen.add(identity); rows.push(value);
    }
    if (rows.length === count) return rows;
    if (!result.data.length || rows.length > count || result.data.length > 1000) throw Error('Incomplete related page');
  }
  throw Error('Related public dataset exceeds bound');
}

export interface RelatedPublicData {
  property: OfflineProperty;
  allowPublicContributions: boolean;
  knowledge: PublicKnowledge[];
  attachments: Record<string, PublicAttachment[]>;
  maintenance: Record<string, Array<PublicMaintenance & { completed_at: string | null }>>;
  layers: GeoLayerSummary[];
  assignments: GeoLayerProperty[];
  geometry: Array<{ id: string; geojson: FeatureCollection }>;
  authorCards: AuthorCard[];
}

export async function readRelatedPublicData(api: string, anon: string, scope: PublicScope, base: PublicRows,
  transport: typeof fetch = fetch): Promise<RelatedPublicData> {
  if (!id.test(scope.orgId) || !id.test(scope.propertyId)) throw Error('Invalid related scope');
  const client = createAnonymousReadClient(api, anon, transport);
  // Four concurrent plans at most, followed by their dependent relationships.
  const [properties, orgs, knowledgeRows, projects] = await Promise.all([
    all(offset => client.from('properties').select('id,org_id,name,slug,map_default_lat,map_default_lng', { count: 'exact' })
      .eq('org_id', scope.orgId).eq('id', scope.propertyId).order('id').range(offset, offset + 999), row => uuid(row.id)),
    all(offset => client.from('orgs').select('id,allow_public_contributions', { count: 'exact' })
      .eq('id', scope.orgId).order('id').range(offset, offset + 999), row => uuid(row.id)),
    all(offset => client.from('knowledge_items').select('id,org_id,title,slug,body_html,excerpt,cover_image_url,tags,visibility,updated_at', { count: 'exact' })
      .eq('org_id', scope.orgId).eq('visibility', 'public').order('id').range(offset, offset + 999), row => uuid(row.id)),
    all(offset => client.from('maintenance_projects').select('id,org_id,property_id,title,description,status,scheduled_for,updated_at', { count: 'exact' })
      .eq('org_id', scope.orgId).eq('property_id', scope.propertyId).order('id').range(offset, offset + 999), row => uuid(row.id)),
  ]);
  if (properties.length !== 1) throw Error('Anonymous property unavailable');
  const p = properties[0]; scoped(p, scope);
  if (p.id !== scope.propertyId || [p.map_default_lat, p.map_default_lng].some(value => value !== null && (typeof value !== 'number' || !Number.isFinite(value)))) throw Error('Invalid public property');
  const property: OfflineProperty = { id: uuid(p.id), org_id: scope.orgId, name: text(p.name), slug: text(p.slug),
    map_default_lat: p.map_default_lat as number | null, map_default_lng: p.map_default_lng as number | null };
  if (orgs.length > 1 || orgs.some(o => o.id !== scope.orgId || typeof o.allow_public_contributions !== 'boolean')) throw Error('Invalid public contribution setting');
  const knowledge: PublicKnowledge[] = knowledgeRows.map(row => {
    scoped(row, scope);
    if (row.visibility !== 'public' || !Array.isArray(row.tags) || row.tags.some(tag => typeof tag !== 'string')) throw Error('Nonpublic knowledge rejected');
    return { id: uuid(row.id), org_id: scope.orgId, title: text(row.title), slug: text(row.slug), body_html: nullable(row.body_html),
      excerpt: nullable(row.excerpt), cover_image_url: nullable(row.cover_image_url), tags: row.tags as string[], visibility: 'public', updated_at: text(row.updated_at, 64) };
  });
  const projectById = new Map<string, PublicMaintenance>();
  for (const row of projects) {
    scoped(row, scope, true);
    if (!['planned', 'in_progress', 'completed', 'cancelled'].includes(String(row.status))) throw Error('Invalid public project');
    projectById.set(uuid(row.id), { id: uuid(row.id), title: text(row.title), description: nullable(row.description),
      status: row.status as PublicMaintenance['status'], scheduled_for: nullable(row.scheduled_for), updated_at: text(row.updated_at, 64) });
  }
  const visibleItems = new Set(base.items.map(row => uuid(row.id)));
  const [assignmentsRaw, maintenanceRaw, attachmentsRaw] = await Promise.all([
    all(offset => client.from('geo_layer_properties').select('geo_layer_id,property_id,org_id,visible_default', { count: 'exact' })
      .eq('org_id', scope.orgId).eq('property_id', scope.propertyId).order('geo_layer_id').range(offset, offset + 999), row => uuid(row.geo_layer_id)),
    projectById.size ? all(offset => client.from('maintenance_project_items').select('maintenance_project_id,item_id,org_id,completed_at', { count: 'exact' })
      .eq('org_id', scope.orgId).in('maintenance_project_id', Array.from(projectById.keys()))
      .order('maintenance_project_id').order('item_id').range(offset, offset + 999), row => uuid(row.maintenance_project_id) + ':' + uuid(row.item_id)) : [],
    knowledge.length ? all(offset => client.from('knowledge_attachments').select('knowledge_item_id,vault_item_id,sort_order,vault_items(id,org_id,file_name,mime_type,file_size,visibility,storage_bucket)', { count: 'exact' })
      .in('knowledge_item_id', knowledge.map(item => item.id)).order('knowledge_item_id').order('vault_item_id').range(offset, offset + 999),
      row => uuid(row.knowledge_item_id) + ':' + uuid(row.vault_item_id)) : [],
  ]);
  const maintenance: RelatedPublicData['maintenance'] = {};
  for (const row of maintenanceRaw) {
    scoped(row, scope);
    const project = projectById.get(uuid(row.maintenance_project_id));
    const item = uuid(row.item_id);
    if (!project) throw Error('Unscoped public project');
    if (visibleItems.has(item)) (maintenance[item] ??= []).push({ ...project, completed_at: nullable(row.completed_at) });
  }
  const attachments: RelatedPublicData['attachments'] = {};
  const visibleKnowledge = new Set(knowledge.map(item => item.id));
  for (const row of attachmentsRaw.sort((a, b) => Number(a.sort_order) - Number(b.sort_order))) {
    const parent = uuid(row.knowledge_item_id);
    if (!visibleKnowledge.has(parent)) throw Error('Unscoped public attachment');
    const file = row.vault_items;
    if (file === null) continue; // An RLS-hidden relationship supplies no public filename.
    if (!isRecord(file) || file.org_id !== scope.orgId || file.visibility !== 'public' || file.storage_bucket !== 'vault-public' || file.id !== row.vault_item_id) throw Error('Private attachment rejected');
    (attachments[parent] ??= []).push({ vault_item_id: uuid(row.vault_item_id), file_name: text(file.file_name),
      mime_type: nullable(file.mime_type), file_size: integer(file.file_size) });
  }
  const assignments = assignmentsRaw.map(row => {
    scoped(row, scope, true);
    if (typeof row.visible_default !== 'boolean') throw Error('Invalid layer assignment');
    return { geo_layer_id: uuid(row.geo_layer_id), property_id: scope.propertyId, org_id: scope.orgId, visible_default: row.visible_default };
  });
  if (assignments.length > 100) throw Error('Too many public layers');
  const layerRows = assignments.length ? await all(offset => client.from('geo_layers')
    .select('id,org_id,name,description,color,opacity,source_format,feature_count,bbox,is_property_boundary,created_at,updated_at,status,source,geojson', { count: 'exact' })
    .eq('org_id', scope.orgId).eq('status', 'published').in('id', assignments.map(a => a.geo_layer_id)).order('id').range(offset, offset + 999), row => uuid(row.id)) : [];
  const layers: GeoLayerSummary[] = [], geometry: RelatedPublicData['geometry'] = [];
  for (const row of layerRows) {
    scoped(row, scope);
    if (row.status !== 'published' || !isRecord(row.geojson) || row.geojson.type !== 'FeatureCollection' || !Array.isArray(row.geojson.features) ||
        typeof row.opacity !== 'number' || row.opacity < 0 || row.opacity > 1 || typeof row.is_property_boundary !== 'boolean' ||
        !['geojson', 'shapefile', 'kml', 'kmz'].includes(String(row.source_format)) || !['manual', 'ai', 'discovered', 'parcel_lookup'].includes(String(row.source)) ||
        row.bbox !== null && (!Array.isArray(row.bbox) || row.bbox.length !== 4 || row.bbox.some(v => typeof v !== 'number' || !Number.isFinite(v)))) throw Error('Invalid public geometry');
    const layerId = uuid(row.id);
    layers.push({ id: layerId, org_id: scope.orgId, name: text(row.name), description: nullable(row.description), color: text(row.color, 100),
      opacity: row.opacity, source_format: row.source_format as GeoLayerSummary['source_format'], source_filename: '',
      feature_count: integer(row.feature_count), bbox: row.bbox as GeoLayerSummary['bbox'], is_property_boundary: row.is_property_boundary,
      created_at: text(row.created_at, 64), updated_at: text(row.updated_at, 64), created_by: null, status: 'published', source: row.source as GeoLayerSummary['source'] });
    // The original public feature popup displays these anonymous-RLS-visible
    // properties. Source filenames and authors are deliberately not copied.
    geometry.push({ id: layerId, geojson: row.geojson as unknown as FeatureCollection });
  }
  const publishedLayerIds = new Set(layers.map(layer => layer.id));
  const userIds = Array.from(new Set(base.item_updates.map(row => row.created_by).filter((value): value is string => typeof value === 'string')));
  const authorCards: AuthorCard[] = [];
  if (userIds.length) {
    const result = await client.rpc('get_author_cards', { p_org_id: scope.orgId, p_user_ids: userIds }, { get: true });
    if (result.error || !Array.isArray(result.data)) throw Error('Public attribution unavailable');
    for (const row of result.data) {
      if (!isRecord(row) || !userIds.includes(uuid(row.id))) throw Error('Unscoped author card');
      authorCards.push({ id: uuid(row.id), display_name: nullable(row.display_name), avatar_url: nullable(row.avatar_url),
        role: text(row.role, 100), update_count: integer(row.update_count) });
    }
  }
  const result = { property, allowPublicContributions: orgs[0]?.allow_public_contributions === true,
    knowledge, attachments, maintenance, layers, assignments: assignments.filter(a => publishedLayerIds.has(a.geo_layer_id)), geometry, authorCards };
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 8_000_000) throw Error('Related public dataset exceeds bound');
  return result;
}
