import { artifactHash, artifactTypeForPath, artifactTypes, rasterTypes, nativeStaticPath, publicDigest,
  type NativeArtifact, type NativePreparation, type NativePublication } from '../../../src/lib/public-cache/native-contract.ts';
import { canonical, digest, type Prepared } from './publication.mts';
import { uuid } from './snapshot.mts';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
function artifact(ref: NativeArtifact) {
  if (!ref || !artifactHash.test(ref.hash) || !artifactTypes.has(ref.type) || !Number.isSafeInteger(ref.bytes) || ref.bytes < 1 || ref.bytes > 16_000_000) throw Error('Invalid native artifact');
}
export function nativeView(publication: NativePublication): Record<string, unknown> {
  const view = publication.view;
  if (!record(view) || view.protocol !== 1 || view.revision !== publication.revision || view.build !== publication.build ||
      !record(view.property) || view.property.id !== publication.property || !uuid.test(String(view.property.org_id)) ||
      !record(view.config) || view.config.propertyId !== publication.property || !record(view.rows) || !record(view.photoUrls) ||
      !record(view.geometry) || typeof view.canViewMap !== 'boolean') throw Error('Native view scope mismatch');
  return view;
}
export async function validateNative(publication: NativePublication, expected: { revision: string; property: string }, env: Env) {
  if (!publication || publication.protocol !== 1 || publication.revision !== expected.revision || publication.property !== expected.property ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(publication.build) || !Array.isArray(publication.documents) || !publication.documents.length || publication.documents.length > 24 ||
      !Array.isArray(publication.assets) || !publication.assets.length || publication.assets.length > 2000 ||
      !Array.isArray(publication.media) || publication.media.length > 2000) throw Error('Invalid native publication');
  const view = nativeView(publication), routes = new Set<string>();
  for (const doc of publication.documents) {
    if (!doc || doc.protocol !== 1 || doc.revision !== publication.revision || doc.build !== publication.build ||
        typeof doc.route !== 'string' || !/^\/(?:[a-z0-9][a-z0-9/-]{0,319})?$/.test(doc.route) || routes.has(doc.route) ||
        typeof doc.html !== 'string' || new TextEncoder().encode(doc.html).length !== doc.bytes || doc.bytes > 2_000_000 ||
        !doc.html.includes('data-native-public="' + publication.build + '"') || await publicDigest(doc.html) !== doc.sha256) throw Error('Invalid native document');
    routes.add(doc.route);
  }
  if (!routes.has('/') || view.canViewMap && !routes.has('/map')) throw Error('Missing original public page');
  const media = new Set(publication.media.map(ref => ref.hash));
  if (publication.media.some(ref => !rasterTypes.has(ref.type))) throw Error('Nonraster public media rejected');
  for (const url of Object.values(view.photoUrls as Record<string, unknown>)) {
    if (typeof url !== 'string' || !/^\/public\/ui\/media\/[a-f0-9]{64}$/.test(url) || !media.has(url.slice('/public/ui/media/'.length))) throw Error('Unprepared photo alias');
  }
  const paths = new Set<string>();
  for (const ref of publication.assets) {
    if (nativeStaticPath(ref.path) !== ref.path || artifactTypeForPath(ref.path) !== ref.type || paths.has(ref.path)) throw Error('Invalid native build alias');
    paths.add(ref.path);
  }
  const refs = [...publication.assets, ...publication.media];
  for (const ref of refs) artifact(ref);
  for (let at = 0; at < refs.length; at += 16) await Promise.all(refs.slice(at, at + 16).map(async ref => {
    const object = await env.MEDIA.head('native/blob/' + ref.hash);
    if (!object || object.size !== ref.bytes || object.httpMetadata?.contentType !== ref.type) throw Error('Native artifact unavailable');
  }));
  // The immutable path mappings must also be durable before advertising HTML.
  for (let at = 0; at < publication.assets.length; at += 16) await Promise.all(publication.assets.slice(at, at + 16).map(async ref => {
    const mapping = await env.MEDIA.get('native/static/' + await publicDigest(ref.path));
    if (!mapping || await mapping.text() !== canonical(ref)) throw Error('Native build alias unavailable');
  }));
}
export async function attachNative(prepared: Prepared, data: NativePreparation, env: Env): Promise<Prepared> {
  await validateNative(data.native, prepared, env);
  const json = canonical(data.native);
  if (new TextEncoder().encode(json).length > 8_000_000) throw Error('Native component exceeds bound');
  prepared.bodies = prepared.bodies.filter(body => body.kind !== 'map');
  const hash = await digest(json);
  prepared.bodies.push({ kind: 'native', hash, json }); prepared.manifest.components.native = hash;
  const view = nativeView(data.native), geometry = view.geometry as Record<string, unknown>;
  if (data.geometry.length) {
    const geometryJson = canonical(data.geometry), geometryHash = await digest(geometryJson);
    if (new TextEncoder().encode(geometryJson).length > 8_000_000 || geometry.body !== '/public/map/body/' + geometryHash + '.json') throw Error('Native geometry mismatch');
    prepared.bodies.push({ kind: 'nativeGeometry', hash: geometryHash, json: geometryJson });
    prepared.manifest.components.nativeGeometry = geometryHash;
  } else if (geometry.body !== null) throw Error('Missing native geometry');
  const manifest = canonical(prepared.manifest); prepared.bodies.push({ kind: 'map', json: manifest, hash: await digest(manifest) });
  return prepared;
}
export async function readNativePreparation(response: Response): Promise<NativePreparation> {
  if (!response.ok || response.headers.has('set-cookie') || !response.body) throw Error('Native preparation failed');
  const limit = 12_000_000, size = response.headers.get('content-length');
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > limit)) { await response.body.cancel(); throw Error('Native preparation exceeds bound'); }
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let count = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; count += value.length;
    if (count > limit) throw Error('Native preparation exceeds bound'); chunks.push(value); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
  const raw = new Uint8Array(count); let offset = 0; for (const chunk of chunks) { raw.set(chunk, offset); offset += chunk.length; }
  const value = JSON.parse(new TextDecoder().decode(raw)) as NativePreparation;
  if (!value || !Array.isArray(value.geometry) || !Array.isArray(value.legacyGeometry) || value.geometry.length > 100 || value.legacyGeometry.length > 100) throw Error('Invalid native preparation');
  return value;
}
