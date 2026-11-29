import type { CachedRecord } from '@/lib/offline/types';
import type { PublicTableTypes, PublicView } from './view';

/** Read the same public presentation rows as the original offline store, without
 * touching a user's database, permissions or mutation queue. */
export function publicStore(view: PublicView) {
  function rows<K extends keyof PublicTableTypes>(table: K): Array<PublicTableTypes[K] & CachedRecord> {
    return view.rows[table].map(row => ({ ...structuredClone(row), _synced_at: view.capturedAt }));
  }
  const byOrder = <T extends { sort_order: number }>(values: T[]) => values.sort((a, b) => a.sort_order - b.sort_order);
  return {
    getItems: async (property: string) => rows('items').filter(row => row.property_id === property && row.status !== 'removed').sort((a, b) => a.created_at.localeCompare(b.created_at)),
    getItem: async (id: string) => rows('items').find(row => row.id === id),
    getItemTypes: async (org: string) => byOrder(rows('item_types').filter(row => row.org_id === org)),
    getCustomFields: async (org: string) => byOrder(rows('custom_fields').filter(row => row.org_id === org)),
    getItemUpdates: async (id: string) => rows('item_updates').filter(row => row.item_id === id).sort((a, b) => b.update_date.localeCompare(a.update_date)),
    getUpdateTypes: async (org: string) => byOrder(rows('update_types').filter(row => row.org_id === org)),
    getUpdateTypeFields: async (org: string) => byOrder(rows('update_type_fields').filter(row => row.org_id === org)),
    getPhotos: async (id: string) => rows('photos').filter(row => row.item_id === id),
    getEntities: async (org: string) => rows('entities').filter(row => row.org_id === org),
    getEntityTypes: async (org: string) => rows('entity_types').filter(row => row.org_id === org),
  };
}
