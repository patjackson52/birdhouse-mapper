import type { FeatureCollection } from 'geojson';
import { publicHash } from './view';
import { boundedPublicBytes } from './bounded';

const bodies = new Map<string, Promise<Map<string, FeatureCollection>>>();
/** A current public view supplies the content-addressed reference. Reusing an
 * unchanged geometry body never revalidates against or wakes the SQL backend. */
export function loadPublicGeometry(path: string): Promise<Map<string, FeatureCollection>> {
  const match = /^\/public\/map\/body\/([a-f0-9]{64})\.json$/.exec(path);
  if (!match || !publicHash.test(match[1])) return Promise.reject(Error('Invalid public geometry reference'));
  const existing = bodies.get(path);
  if (existing) return existing;
  const loading = (async () => {
    const response = await fetch(path, { credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
    if (!response.ok || response.headers.has('set-cookie')) throw Error('Public geometry unavailable');
    const bytes = await boundedPublicBytes(response, 8_000_000);
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))), n => n.toString(16).padStart(2, '0')).join('');
    if (digest !== match[1]) throw Error('Public geometry digest mismatch');
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(data) || data.length > 100) throw Error('Invalid public geometry');
    const result = new Map<string, FeatureCollection>();
    for (const layer of data) {
      if (!layer || typeof layer.id !== 'string' || layer.geojson?.type !== 'FeatureCollection' || !Array.isArray(layer.geojson.features)) throw Error('Invalid public layer');
      result.set(layer.id, layer.geojson);
    }
    return result;
  })();
  bodies.set(path, loading);
  loading.catch(() => bodies.delete(path));
  // Retain only a small number of independently versioned layer bodies.
  if (bodies.size > 4) bodies.delete(bodies.keys().next().value!);
  return loading;
}
