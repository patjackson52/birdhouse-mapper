import { z } from 'zod';
import type { TypeLayout } from '@/lib/layout/types';
import type { PublicDisplayRows } from './view';

// PostgreSQL also accepts the application's historical seeded UUIDs, whose
// version/variant nibbles are not RFC4122-generated values.
const id = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
const text = z.string().max(100_000);
const date = z.string().max(64).refine(value => Number.isFinite(Date.parse(value)));
const icon = z.object({ set: z.enum(['emoji', 'lucide', 'heroicons']), name: z.string().max(500), style: z.enum(['outline', 'solid']).optional() }).strict();
const values = z.record(z.string(), z.union([z.string().max(100_000), z.number().finite(), z.boolean(), z.null()]));
const field = {
  id, org_id: id, name: text, options: z.array(text).max(1000).nullable(),
  required: z.boolean(), sort_order: z.number().finite(),
};
const list = <T extends z.ZodType>(schema: T) => z.array(schema).max(10_000);

/** Strict closed projections are validated before generating HTML, not merely
 * asserted into TypeScript types. Nonpresentation entity fields omitted by the
 * source plan receive inert defaults rather than copying unknown JSON fields. */
export const displayRowsSchema = z.object({
  items: list(z.object({
    id, org_id: id, property_id: id, name: text, description: text.nullable(),
    latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    item_type_id: id, custom_field_values: values, status: z.enum(['active', 'planned', 'damaged', 'removed']),
    created_at: date, updated_at: date, created_by: id.nullable(),
  }).strict()),
  item_types: list(z.object({
    id, org_id: id, name: text, icon, color: text, sort_order: z.number().finite(), created_at: date,
    layout: z.custom<TypeLayout | null>(value => value === null || !!value && typeof value === 'object' && !Array.isArray(value)),
  }).strict()),
  custom_fields: list(z.object({ ...field, item_type_id: id, field_type: z.enum(['text', 'number', 'dropdown', 'date']) }).strict()),
  item_updates: list(z.object({
    id, org_id: id, property_id: id, item_id: id, update_type_id: id,
    content: text.nullable(), update_date: date, created_at: date, created_by: id.nullable(),
    anon_name: text.nullable(), custom_field_values: values,
  }).strict()),
  update_types: list(z.object({
    id, org_id: id, name: text, icon: text, is_global: z.boolean(), item_type_id: id.nullable(), sort_order: z.number().finite(),
    min_role_create: text.nullable(), min_role_edit: text.nullable(), min_role_delete: text.nullable(),
  }).strict()),
  update_type_fields: list(z.object({ ...field, update_type_id: id, field_type: z.enum(['text', 'number', 'dropdown', 'date', 'url']) }).strict()),
  photos: list(z.object({
    id, org_id: id, property_id: id, item_id: id.nullable(), update_id: id.nullable(),
    storage_path: text, caption: text.nullable(), is_primary: z.boolean(), created_at: date,
  }).strict()),
  entities: list(z.object({
    id, org_id: id, entity_type_id: id, name: text, external_id: text.nullable(), created_at: date, updated_at: date,
    description: z.null().default(null), photo_path: z.null().default(null), external_link: z.null().default(null),
    custom_field_values: z.object({}).strict().default({}), sort_order: z.literal(0).default(0),
  }).strict()),
  entity_types: list(z.object({
    id, org_id: id, name: text, icon, created_at: date, updated_at: date,
    color: z.literal('#5D7F3A').default('#5D7F3A'), link_to: z.array(z.never()).max(0).default([]),
    sort_order: z.literal(0).default(0), api_source: z.null().default(null),
  }).strict()),
}).strict();

export function parsePublicDisplayRows(value: unknown): PublicDisplayRows {
  return displayRowsSchema.parse(value);
}
