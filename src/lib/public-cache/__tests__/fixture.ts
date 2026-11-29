import { DEFAULT_CONFIG } from '@/lib/config/defaults';
import type { PublicView } from '../view';

export const org = '11111111-1111-4111-8111-111111111111';
export const property = '22222222-2222-4222-8222-222222222222';
export const item = '33333333-3333-4333-8333-333333333333';
export const itemType = '44444444-4444-4444-8444-444444444444';
export const article = '55555555-5555-4555-8555-555555555555';
export const photo = '66666666-6666-4666-8666-666666666666';
export const now = '2026-11-28T12:00:00.000Z';
export function view(revision = '42'): PublicView {
  return {
    protocol: 1, revision, build: 'native-test-build', capturedAt: now,
    property: { id: property, org_id: org, name: 'Public fixture', slug: 'fixture', map_default_lat: 47.6, map_default_lng: -122.5 },
    config: { ...DEFAULT_CONFIG, propertyId: property, setupComplete: true, siteName: 'Public fixture',
      puckPages: { '/': { root: { props: {} }, content: [{ type: 'RichText', props: { id: 'text', html: '<p>Public article</p>' } }] } } },
    allowPublicContributions: false, canViewDetails: true, canViewMap: true,
    rows: {
      items: [{ id: item, org_id: org, property_id: property, item_type_id: itemType, name: 'Public marker ' + revision,
        description: null, latitude: 47.6, longitude: -122.5, status: 'active', custom_field_values: { public: 'Visible' },
        created_at: now, updated_at: now, created_by: null }],
      item_types: [{ id: itemType, org_id: org, name: 'Birdhouse', color: '#5D7F3A', icon: { set: 'emoji', name: '🐦' }, sort_order: 0, layout: null, created_at: now }],
      custom_fields: [], item_updates: [], update_types: [], update_type_fields: [], entities: [], entity_types: [],
      photos: [{ id: photo, org_id: org, property_id: property, item_id: item, update_id: null,
        storage_path: 'public-fixture/photo.jpg', caption: null, is_primary: true, created_at: now }],
    },
    authorCards: [], knowledge: [{ id: article, org_id: org, title: 'Public article', slug: 'public-article',
      body_html: '<p>Published content</p>', excerpt: null, cover_image_url: null, tags: ['birds'], visibility: 'public', updated_at: now }],
    attachments: {}, maintenance: { [item]: [{ id: itemType, title: 'Public maintenance', description: null,
      status: 'planned', scheduled_for: null, updated_at: now, completed_at: null }] },
    geometry: { layers: [], assignments: [], body: null },
    photoUrls: { 'public-fixture/photo.jpg': '/public/ui/media/' + 'a'.repeat(64) },
  };
}
