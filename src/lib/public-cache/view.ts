import type { SiteConfig } from '@/lib/config/types';
import type { GeoLayerProperty, GeoLayerSummary } from '@/lib/geo/types';
import type { KnowledgeItem } from '@/lib/knowledge/types';
import type { MaintenanceStatus } from '@/lib/maintenance/types';
import type { OfflineProperty } from '@/lib/offline/types';
import type { AuthorCard, CustomField, Entity, EntityType, Item, ItemType, ItemUpdate, Photo, UpdateType, UpdateTypeField } from '@/lib/types';
import { displayRowsSchema } from './display-rows';
import { DEFAULT_CONFIG } from '@/lib/config/defaults';

/** Presentation only. No session, membership, role permissions, draft, signed
 * file authority or outbound mutation queue is part of this contract. */
export interface PublicTableTypes {
  items: Item;
  item_types: ItemType;
  custom_fields: CustomField;
  item_updates: ItemUpdate;
  update_types: UpdateType;
  update_type_fields: UpdateTypeField;
  photos: Photo;
  entities: Entity;
  entity_types: EntityType;
}
export type PublicDisplayRows = { [K in keyof PublicTableTypes]: PublicTableTypes[K][] };
export type PublicKnowledge = Pick<KnowledgeItem,
  'id' | 'org_id' | 'title' | 'slug' | 'body_html' | 'excerpt' | 'cover_image_url' | 'tags' | 'visibility' | 'updated_at'>;
export type PublicAttachment = { vault_item_id: string; file_name: string; mime_type: string | null; file_size: number };
export type PublicMaintenance = {
  id: string; title: string; description: string | null; status: MaintenanceStatus;
  scheduled_for: string | null; updated_at: string;
};

export interface PublicView {
  protocol: 1;
  revision: string;
  build: string;
  capturedAt: string;
  property: OfflineProperty;
  config: SiteConfig;
  allowPublicContributions: boolean;
  canViewDetails: boolean;
  canViewMap: boolean;
  rows: PublicDisplayRows;
  authorCards: AuthorCard[];
  knowledge: PublicKnowledge[];
  attachments: Record<string, PublicAttachment[]>;
  maintenance: Record<string, Array<PublicMaintenance & { completed_at: string | null }>>;
  geometry: {
    layers: GeoLayerSummary[];
    assignments: GeoLayerProperty[];
    body: string | null;
  };
  photoUrls: Record<string, string>;
}

export const publicRevision = /^[1-9][0-9]{0,17}$/;
export const publicHash = /^[a-f0-9]{64}$/;
export const publicUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

/** The immutable body digest is checked separately. Scope/build checks here
 * prevent applying a valid response belonging to a different property/build. */
export function assertPublicView(value: unknown, expected: { property: string; build: string }): asserts value is PublicView {
  if (!value || typeof value !== 'object') throw Error('Invalid public view');
  const v = value as Partial<PublicView>;
  const closed = (object: object, allowed: string[]) => Object.keys(object).every(key => allowed.includes(key));
  if (!closed(value, ['protocol', 'revision', 'build', 'capturedAt', 'property', 'config', 'allowPublicContributions',
    'canViewDetails', 'canViewMap', 'rows', 'authorCards', 'knowledge', 'attachments', 'maintenance', 'geometry', 'photoUrls'])) throw Error('Unexpected public view fields');
  if (v.protocol !== 1 || !publicRevision.test(v.revision ?? '') ||
      v.build !== expected.build || !/^[A-Za-z0-9_-]{1,128}$/.test(v.build) ||
      v.property?.id !== expected.property || !publicUuid.test(v.property.id) ||
      !publicUuid.test(v.property.org_id) || v.config?.propertyId !== expected.property ||
      !v.rows || typeof v.allowPublicContributions !== 'boolean' || typeof v.canViewDetails !== 'boolean' || typeof v.canViewMap !== 'boolean' ||
      !Array.isArray(v.authorCards) || !Array.isArray(v.knowledge) ||
      !v.attachments || !v.maintenance || !v.photoUrls || !v.geometry ||
      !Array.isArray(v.geometry.layers) || !Array.isArray(v.geometry.assignments)) throw Error('Public view scope rejected');
  if (!closed(v.config, Object.keys(DEFAULT_CONFIG))) throw Error('Unexpected public config fields');
  const parsed = displayRowsSchema.safeParse(v.rows);
  if (!parsed.success) throw Error('Invalid public presentation rows');
  v.rows = parsed.data;
  for (const table of ['items', 'item_types', 'custom_fields', 'item_updates', 'update_types',
    'update_type_fields', 'photos', 'entities', 'entity_types'] as const) {
    const rows = v.rows[table];
    if (!Array.isArray(rows) || rows.length > 10_000 || rows.some(row =>
      !row || row.org_id !== v.property!.org_id || !publicUuid.test(row.id))) throw Error('Public row scope rejected');
  }
  for (const table of ['items', 'item_updates', 'photos'] as const) {
    if (v.rows[table].some(row => row.property_id !== expected.property)) throw Error('Public property scope rejected');
  }
  if (v.knowledge.some(item => item.org_id !== v.property!.org_id || item.visibility !== 'public' ||
      !closed(item, ['id', 'org_id', 'title', 'slug', 'body_html', 'excerpt', 'cover_image_url', 'tags', 'visibility', 'updated_at']))) throw Error('Nonpublic knowledge rejected');
  if (v.authorCards.some(card => !closed(card, ['id', 'display_name', 'avatar_url', 'role', 'update_count']))) throw Error('Unexpected public profile fields');
  if (v.geometry.layers.some(layer => layer.org_id !== v.property!.org_id || layer.status !== 'published') ||
      v.geometry.assignments.some(a => a.property_id !== expected.property || a.org_id !== v.property!.org_id)) throw Error('Public geometry scope rejected');
  if (v.geometry.body !== null && !/^\/public\/map\/body\/[a-f0-9]{64}\.json$/.test(v.geometry.body)) throw Error('Invalid geometry reference');
  if (Object.values(v.photoUrls).some(url => !/^\/public\/ui\/media\/[a-f0-9]{64}$/.test(url))) throw Error('Invalid public media reference');
  if (v.rows.photos.some(photo => !v.photoUrls![photo.storage_path])) throw Error('Missing public photo alias');
}
