import { createClient as createRawClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { currentOfflineIdentity } from '@/lib/offline/account-identity';
import { getAuthorCards } from '@/lib/attribution/getAuthorCards';
import { enrichUpdates } from '@/lib/timeline/enrichUpdates';
import type { Item, ItemWithDetails, ItemType, ItemUpdate, UpdateType, UpdateTypeField, Photo, CustomField, Entity, EntityType, ItemEntity, UpdateEntity, AuthorCard } from '@/lib/types';
import { nativeApiForHost } from './site';

export type SelectedDetailMedia = { paths: ReadonlySet<string>; readPhoto: (path: string, signal: AbortSignal) => Promise<Blob> };
export type SelectedAccountDetail = { item: ItemWithDetails; media: SelectedDetailMedia; expiresAt: number };
export type DetailRequest = {
  actorId: string; actorKey: string; orgId: string; propertyId: string; itemId: string;
  isCurrentActor: (key: string) => Promise<boolean>;
  publicAuthors: AuthorCard[];
};
const columns = {
  item: 'id,name,description,latitude,longitude,item_type_id,custom_field_values,status,created_at,updated_at,created_by,org_id,property_id',
  itemType: 'id,name,icon,color,sort_order,layout,created_at,org_id',
  update: 'id,item_id,update_type_id,content,update_date,created_at,created_by,anon_name,org_id,property_id,custom_field_values',
  photo: 'id,item_id,update_id,storage_path,caption,is_primary,created_at,org_id,property_id',
  customField: 'id,item_type_id,name,field_type,options,required,sort_order,org_id',
  updateType: 'id,name,icon,is_global,item_type_id,sort_order,org_id,min_role_create,min_role_edit,min_role_delete',
  updateField: 'id,update_type_id,org_id,name,field_type,options,required,sort_order',
  entity: 'id,entity_type_id,org_id,name,description,photo_path,external_link,external_id,custom_field_values,sort_order,created_at,updated_at',
  entityType: 'id,org_id,name,icon,color,link_to,sort_order,api_source,created_at,updated_at',
};
function fail(): never { throw Error('account_detail_unavailable'); }
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
async function rows<T extends { org_id: string }>(query: PromiseLike<{ data: unknown; error: unknown }>, orgId: string): Promise<T[]> {
  const result = await query;
  if (result.error || !Array.isArray(result.data) || result.data.some(row => record(row)?.org_id !== orgId)) fail();
  return result.data as T[];
}
function foreignGrant(value: unknown, orgId: string) {
  if (!Array.isArray(value)) return true;
  return value.some(value => {
    const row = record(value);
    if (!row || typeof row.org_id !== 'string' || typeof row.status !== 'string') return true;
    if (row.org_id === orgId || row.status !== 'active') return false;
    const from = Date.parse(String(row.valid_from ?? '')), until = Date.parse(String(row.valid_until ?? ''));
    return !Number.isFinite(from) || !Number.isFinite(until) || from <= Date.now() && until > Date.now();
  });
}

/** One selected item, one verified fixed credential, ordinary RLS reads only.
 * Results and media never enter the public view, an offline store or a queue. */
export async function loadSelectedAccountDetail(input: DetailRequest): Promise<SelectedAccountDetail> {
  const api = nativeApiForHost(location.hostname), publicKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!api || process.env.NEXT_PUBLIC_SUPABASE_URL !== api || !publicKey) fail();
  const scope = input.orgId + ':' + input.propertyId;
  let expiresAt = Infinity;
  async function active() {
    if (!navigator.onLine || expiresAt <= Date.now() || !await input.isCurrentActor(input.actorKey)) fail();
    const identity = await currentOfflineIdentity();
    if (!identity || identity.subject !== input.actorId || scope + ':' + identity.subject + ':' + identity.fingerprint !== input.actorKey) fail();
    return identity;
  }
  const hint = await active();
  const normal = createClient();
  const sessionResult = await normal.auth.getSession();
  await active();
  const session = sessionResult.data.session;
  if (sessionResult.error || !session || session.user.id !== input.actorId || !session.access_token) fail();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session.access_token));
  if (Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('') !== hint.fingerprint) fail();
  const verified = await normal.auth.getUser(session.access_token);
  await active();
  if (verified.error || verified.data.user?.id !== input.actorId) fail();
  const client = createRawClient(api, publicKey, {
    global: { headers: { Authorization: 'Bearer ' + session.access_token } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const [profile, scopeResult, grants] = await Promise.all([
    client.from('users').select('id,deleted_at,is_temporary,session_expires_at').eq('id', input.actorId).maybeSingle(),
    client.rpc('offline_field_scope', { p_property_id: input.propertyId }),
    client.from('temporary_access_grants').select('org_id,status,valid_from,valid_until').eq('user_id', input.actorId).is('property_id', null),
  ]);
  await active();
  const grantScope = record(scopeResult.data), scopeExpiry = grantScope?.expiresAt;
  const temporaryExpiry = profile.data?.is_temporary ? Date.parse(profile.data.session_expires_at ?? '') : Infinity;
  expiresAt = Math.min((session.expires_at ?? 0) * 1000, temporaryExpiry, typeof scopeExpiry === 'number' ? scopeExpiry : NaN);
  if (profile.error || !profile.data || profile.data.id !== input.actorId || profile.data.deleted_at ||
      scopeResult.error || grantScope?.canSave !== true || grants.error || foreignGrant(grants.data, input.orgId) ||
      !Number.isFinite(expiresAt) || expiresAt <= Date.now()) fail();

  const itemResult = await client.from('items').select(columns.item).eq('org_id', input.orgId)
    .eq('property_id', input.propertyId).eq('id', input.itemId).maybeSingle();
  await active();
  const item = itemResult.data as Item | null;
  if (itemResult.error || !item || item.org_id !== input.orgId || item.property_id !== input.propertyId || item.id !== input.itemId) fail();
  const [updates, photos, itemTypes, fields, itemLinks] = await Promise.all([
    rows<ItemUpdate>(client.from('item_updates').select(columns.update).eq('org_id', input.orgId).eq('property_id', input.propertyId)
      .eq('item_id', input.itemId).is('deleted_at', null).order('update_date', { ascending: false }), input.orgId),
    rows<Photo>(client.from('photos').select(columns.photo).eq('org_id', input.orgId).eq('property_id', input.propertyId).eq('item_id', input.itemId), input.orgId),
    rows<ItemType>(client.from('item_types').select(columns.itemType).eq('org_id', input.orgId).eq('id', item.item_type_id), input.orgId),
    rows<CustomField>(client.from('custom_fields').select(columns.customField).eq('org_id', input.orgId).eq('item_type_id', item.item_type_id).order('sort_order'), input.orgId),
    rows<ItemEntity>(client.from('item_entities').select('item_id,entity_id,org_id').eq('org_id', input.orgId).eq('item_id', input.itemId), input.orgId),
  ]);
  await active();
  if (updates.some(row => row.item_id !== input.itemId || row.property_id !== input.propertyId) ||
      photos.some(row => row.item_id !== input.itemId || row.property_id !== input.propertyId) ||
      itemLinks.some(row => row.item_id !== input.itemId) || fields.some(row => row.item_type_id !== item.item_type_id)) fail();
  const itemType = itemTypes.find(row => row.id === item.item_type_id);
  if (!itemType) fail();
  const updateIds = updates.map(row => row.id), typeIds = Array.from(new Set(updates.map(row => row.update_type_id)));
  const [updateTypes, updateFields, updateLinks] = updates.length ? await Promise.all([
    rows<UpdateType>(client.from('update_types').select(columns.updateType).eq('org_id', input.orgId).in('id', typeIds), input.orgId),
    rows<UpdateTypeField>(client.from('update_type_fields').select(columns.updateField).eq('org_id', input.orgId).in('update_type_id', typeIds).order('sort_order'), input.orgId),
    rows<UpdateEntity>(client.from('update_entities').select('update_id,entity_id,org_id').eq('org_id', input.orgId).in('update_id', updateIds), input.orgId),
  ]) : [[], [], []];
  await active();
  if (updateTypes.some(row => !typeIds.includes(row.id)) || updateFields.some(row => !typeIds.includes(row.update_type_id)) || updateLinks.some(row => !updateIds.includes(row.update_id))) fail();
  const entityIds = Array.from(new Set([...itemLinks, ...updateLinks].map(row => row.entity_id)));
  const entities = entityIds.length ? await rows<Entity>(client.from('entities').select(columns.entity).eq('org_id', input.orgId).in('id', entityIds), input.orgId) : [];
  await active();
  if (entities.some(row => !entityIds.includes(row.id))) fail();
  const entityTypeIds = Array.from(new Set(entities.map(row => row.entity_type_id)));
  const entityTypes = entityTypeIds.length ? await rows<EntityType>(client.from('entity_types').select(columns.entityType).eq('org_id', input.orgId).in('id', entityTypeIds), input.orgId) : [];
  await active();
  const typedEntities = entities.flatMap(entity => {
    const type = entityTypes.find(row => row.id === entity.entity_type_id);
    return type ? [{ ...entity, entity_type: type }] : [];
  });
  const entitiesByUpdateId = new Map<string, typeof typedEntities>();
  for (const link of updateLinks) {
    const entity = typedEntities.find(row => row.id === link.entity_id);
    if (entity) entitiesByUpdateId.set(link.update_id, [...entitiesByUpdateId.get(link.update_id) ?? [], entity]);
  }
  let authors = new Map(input.publicAuthors.map(author => [author.id, author]));
  try { authors = await getAuthorCards(client, input.orgId, updates.flatMap(update => update.created_by ? [update.created_by] : [])); }
  catch { /* Keep the already-public attribution fallback on author RPC failure. */ }
  await active();
  const photosByUpdateId = new Map<string, Photo[]>();
  for (const photo of photos) if (photo.update_id && updateIds.includes(photo.update_id)) photosByUpdateId.set(photo.update_id, [...photosByUpdateId.get(photo.update_id) ?? [], photo]);
  const enriched = enrichUpdates({ updates, updateTypes, updateTypeFields: updateFields, photosByUpdateId, entitiesByUpdateId, authorCards: authors });
  const paths = new Set(photos.map(photo => photo.storage_path));
  const media: SelectedDetailMedia = { paths, readPhoto: async (path, signal) => {
    if (!paths.has(path)) fail();
    await active();
    const url = client.storage.from('vault-public').getPublicUrl(path).data.publicUrl;
    if (new URL(url).origin !== api) fail();
    const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { Authorization: 'Bearer ' + session.access_token, apikey: publicKey } });
    await active();
    if (!response.ok || !/^image\/(?:png|jpeg|webp|avif|gif)$/.test(response.headers.get('content-type')?.split(';')[0] ?? '')) fail();
    const blob = await response.blob();
    await active();
    return blob;
  } };
  return { item: { ...item, item_type: itemType, custom_fields: fields, photos, updates: enriched,
    entities: typedEntities.filter(entity => itemLinks.some(link => link.entity_id === entity.id)),
    stats: { updatesCount: updates.length, speciesCount: new Set(enriched.flatMap(update => update.species.map(species => species.external_id))).size,
      contributorsCount: new Set(updates.flatMap(update => update.created_by ? [update.created_by] : [])).size } }, media, expiresAt };
}
