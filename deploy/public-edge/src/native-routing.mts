import { preparedDocumentRoute } from '../../../src/lib/public-cache/document.ts';
import { nativeBlob } from './native-artifacts.mts';
import type { NativeArtifact, NativeDocument } from '../../../src/lib/public-cache/native-contract.ts';

const noStore = { 'cache-control': 'private, no-store', 'cdn-cache-control': 'no-store',
  'cloudflare-cdn-cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const reply = (status: number, body: BodyInit | null = null, headers: HeadersInit = {}) => new Response(body, { status, headers: { ...noStore, ...headers } });

/** Every mutable/public-media read is checked against the same durable
 * generation. These paths never call an application or database origin. */
export async function nativeRouting(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url), path = url.pathname;
  const media = /^\/public\/ui\/media\/([a-f0-9]{64})$/.exec(path);
  const data = path === '/public/ui/current.json';
  const appManifest = env.PUBLIC_DOCUMENT_MODE === 'native' && path === '/api/manifest.json';
  const legacyDocument = env.PUBLIC_DOCUMENT_MODE === 'native' && path === '/public/site/document';
  const route = env.PUBLIC_DOCUMENT_MODE === 'native' ? preparedDocumentRoute(req, { publishedPaths: [path], allowSetupMarker: true }) : null;
  if (!data && !media && !appManifest && !legacyDocument && !route) return null;
  if (!["GET", "HEAD"].includes(req.method) || (data || media || appManifest) && url.search) return reply(404);
  if (legacyDocument && url.search && url.search !== '?map=1') return reply(404);
  const directory = env.DIRECTORY.get(env.DIRECTORY.idFromName(env.PUBLIC_HOST));
  let current;
  const key = media ? media[1] : legacyDocument ? (url.search ? '/map' : '/') : route ?? '';
  try { current = await directory.nativePart(data ? 'view' : appManifest ? 'manifest' : media ? 'media' : 'document', key); } catch {
    if (route || legacyDocument) return reply(503, req.method === 'HEAD' ? null :
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><p role="status">An update is being published…</p></body></html>',
      { 'content-type': 'text/html; charset=utf-8', 'retry-after': '1', refresh: '2' });
    return reply(503);
  }
  if (!current) return reply(404);
  const revision = current.revision;
  const witness = { 'x-public-revision': revision, 'x-public-build': current.build };
  if (data) return reply(200, req.method === 'HEAD' ? null : current.json, { ...witness, 'content-type': 'application/json' });
  if (appManifest) return reply(200, req.method === 'HEAD' ? null : current.json, { ...witness, 'content-type': 'application/manifest+json' });
  if (media) {
    const ref = JSON.parse(current.json) as NativeArtifact | null;
    if (!ref) return reply(410);
    const response = await nativeBlob(req, env, ref);
    const after = await directory.current();
    if (after?.revision !== revision) { await response.body?.cancel(); return reply(503); }
    return response;
  }
  const document = JSON.parse(current.json) as NativeDocument | null;
  // The original About route redirects home when that page is disabled.
  // Its absence from the prepared route set must preserve that behavior.
  if (!document && route === '/about') return reply(307, null, { location: '/' });
  if (!document) return legacyDocument || ['/','/map','/list'].includes(route ?? '') ? reply(404) : null;
  return reply(200, req.method === 'HEAD' ? null : document.html, { ...witness, 'x-public-prepared': 'native', 'content-type': 'text/html; charset=utf-8' });
}
