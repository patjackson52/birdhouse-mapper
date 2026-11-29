import { nativeApiForHost, isNativeServerHost } from './site';
import { readFile } from 'node:fs/promises';
import { createPublicSqlReader } from './sql-reader';
import { readConfigForPublicCapture } from '@/lib/config/server';
import { AnonymousPublicReader } from './public-reader';
import { readRelatedPublicData } from './related-reader';
import { parsePublicDisplayRows } from './display-rows';
import { assertPublicView, publicRevision, publicUuid, type PublicView } from './view';
import { NativeArtifactWriter } from './artifact-writer';
import { prepareBuildAssets } from './build-assets';
import { prepareNativeMedia } from './media-publisher';
import { canonicalPublic, publicDigest, type NativePreparation } from './native-contract';
import { originalDocumentRoutes } from './document';
import { withPublicRenderContext } from './render-context';
import { capturePreparedRender } from './prepared-render';
import { createAppManifest } from '@/lib/config/app-manifest';
import { fetchLoopbackRender } from './loopback-render';

type Scope = { revision: string; openIntents: number; orgId: string; propertyId: string; eligible: boolean;
  canViewDetails: boolean; canViewMap: boolean; visibleFieldKeys: string[] | null };
function scope(value: unknown): Scope {
  const s = value as Scope;
  if (!s || !publicRevision.test(s.revision) || s.openIntents !== 0 || !s.eligible ||
      !publicUuid.test(s.orgId) || !publicUuid.test(s.propertyId) || typeof s.canViewDetails !== 'boolean' ||
      typeof s.canViewMap !== 'boolean' || s.visibleFieldKeys !== null && (!Array.isArray(s.visibleFieldKeys) ||
        s.visibleFieldKeys.some(key => typeof key !== 'string' || key.length > 200))) throw Error('Public scope unavailable');
  return s;
}

/** Apply access settings before rendering or serializing public data. These
 * settings are more restrictive than table RLS and must cover Flight data too. */
export function applyPublicPolicy(view: PublicView, access: Pick<Scope, 'canViewDetails' | 'canViewMap' | 'visibleFieldKeys'>) {
  // Rebuild aliases only from the newly eligible rows; never carry an older
  // generation's withdrawn image reference into a new public document.
  view.photoUrls = {};
  view.canViewDetails = access.canViewDetails; view.canViewMap = access.canViewMap;
  if (!access.canViewMap) { view.rows.items = []; view.geometry = { layers: [], assignments: [], body: null }; }
  if (!access.canViewDetails || !access.canViewMap) {
    view.rows.photos = []; view.rows.item_updates = []; view.rows.custom_fields = []; view.rows.update_type_fields = [];
    view.rows.entities = []; view.rows.entity_types = []; view.authorCards = []; view.maintenance = {};
    view.rows.items = view.rows.items.map(item => ({ ...item, description: null, custom_field_values: {}, created_by: null }));
  }
  const keys = access.visibleFieldKeys;
  if (keys === null) return;
  const visible = new Set(keys);
  view.rows.custom_fields = view.rows.custom_fields.filter(field => visible.has(field.id) || visible.has(field.name));
  view.rows.update_type_fields = view.rows.update_type_fields.filter(field => visible.has(field.id) || visible.has(field.name));
  const fields = new Set(view.rows.custom_fields.map(field => field.id)), updateFields = new Set(view.rows.update_type_fields.map(field => field.id));
  view.rows.items = view.rows.items.map(item => ({ ...item, name: visible.has('name') ? item.name : 'Item',
    description: visible.has('description') ? item.description : null, status: visible.has('status') ? item.status : 'active',
    created_by: null, custom_field_values: Object.fromEntries(Object.entries(item.custom_field_values).filter(([key]) => fields.has(key))) }));
  if (!visible.has('photos')) view.rows.photos = [];
  if (!visible.has('updates')) { view.rows.item_updates = []; view.authorCards = []; }
  else view.rows.item_updates = view.rows.item_updates.map(update => ({ ...update,
    custom_field_values: Object.fromEntries(Object.entries(update.custom_field_values).filter(([key]) => updateFields.has(key))) }));
  if (!visible.has('entities')) { view.rows.entities = []; view.rows.entity_types = []; }
  if (!visible.has('maintenance')) view.maintenance = {};
}

export async function prepareNativePublication(onStage: (stage: string) => void = () => {}): Promise<NativePreparation<PublicView>> {
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' ||
      !isNativeServerHost(process.env.FAIRBANKS_STAGING_HOST) ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== nativeApiForHost(process.env.FAIRBANKS_STAGING_HOST)) throw Error('Isolated native publisher required');
  const started = performance.now(), timings: Record<string, number> = {};
  onStage('scope');
  const query = createPublicSqlReader(process.env.PUBLIC_EDGE_ENCODER_DATABASE_URL!);
  const witness = async () => scope((await query('SELECT edge.original_public_scope() data'))[0]?.data);
  const before = await witness();
  const ids = { orgId: before.orgId, propertyId: before.propertyId };
  const api = process.env.NEXT_PUBLIC_SUPABASE_URL!, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  const build = (await readFile('.next/BUILD_ID', 'utf8')).trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(build)) throw Error('Invalid browser build');
  onStage('public-data');
  const [config, raw] = await Promise.all([readConfigForPublicCapture(ids), new AnonymousPublicReader(api, anon).capture(ids)]);
  const related = await readRelatedPublicData(api, anon, ids, raw);
  const view: PublicView = { protocol: 1, revision: before.revision, build, capturedAt: new Date().toISOString(),
    property: related.property, config, allowPublicContributions: related.allowPublicContributions,
    canViewDetails: before.canViewDetails, canViewMap: before.canViewMap, rows: parsePublicDisplayRows(raw),
    authorCards: related.authorCards, knowledge: related.knowledge, attachments: related.attachments,
    maintenance: related.maintenance, geometry: { layers: related.layers, assignments: related.assignments, body: null }, photoUrls: {} };
  applyPublicPolicy(view, before);
  const geometry = before.canViewMap ? related.geometry : [];
  if (geometry.length) view.geometry.body = '/public/map/body/' + await publicDigest(canonicalPublic(geometry)) + '.json';
  timings.captureMs = Math.round(performance.now() - started);
  const writer = new NativeArtifactWriter(process.env.PUBLIC_EDGE_FENCE_SECRET!);
  onStage('artifacts');
  const assetsStart = performance.now();
  const artifacts = await Promise.allSettled([prepareBuildAssets(build, writer),
    prepareNativeMedia(view, api, async (bucket, path, photo) =>
      (await query('SELECT edge.original_public_media($1,$2,$3::uuid) media', [bucket, path, photo]))[0]?.media ?? null, writer)]);
  if (artifacts[0].status === 'rejected') throw artifacts[0].reason;
  if (artifacts[1].status === 'rejected') throw artifacts[1].reason;
  const assets = artifacts[0].value, media = artifacts[1].value;
  timings.artifactsMs = Math.round(performance.now() - assetsStart);
  assertPublicView(view, { property: before.propertyId, build });
  onStage('render');
  const paths = originalDocumentRoutes(view.config).filter(path => before.canViewMap || !['/map', '/list'].includes(path));
  const renderStart = performance.now();
  const documents = await withPublicRenderContext({ revision: view.revision, build, config: view.config, view }, async token => {
    const result = [];
    const port = Number(process.env.PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid loopback application port');
    for (let offset = 0; offset < paths.length; offset += 2) {
      const batch = await Promise.allSettled(paths.slice(offset, offset + 2).map(async route => {
      const response = await fetchLoopbackRender(port, route, token);
      if (response.status !== 200) { await response.body?.cancel(); throw Error('Native render status ' + response.status); }
      return capturePreparedRender(response, token, route, paths);
      }));
      const failed = batch.find(entry => entry.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
      result.push(...batch.flatMap(entry => entry.status === 'fulfilled' ? [entry.value] : []));
    }
    return result;
  });
  timings.renderMs = Math.round(performance.now() - renderStart);
  onStage('final-witness');
  const after = await witness();
  if (canonicalPublic(before) !== canonicalPublic(after)) throw Error('Public source changed during preparation');
  timings.totalMs = Math.round(performance.now() - started);
  const resolveLogo = (path: string) => view.photoUrls[path] ?? '/public/ui/media/unavailable';
  return { native: { protocol: 1, revision: before.revision, property: before.propertyId, build, view, documents, assets, media,
    appManifest: createAppManifest(view.config, resolveLogo), timings }, geometry,
    legacyGeometry: geometry.map(layer => { const summary = related.layers.find(summary => summary.id === layer.id)!;
      return { ...layer, name: summary.name, color: summary.color, opacity: summary.opacity,
        visible_default: related.assignments.find(a => a.geo_layer_id === layer.id)?.visible_default ?? true }; }) };
}
