import { preparedDocumentRoute } from '../../../src/lib/public-cache/document.ts';
import { hasNativeAccountCookie } from '../../../src/lib/public-cache/account-cookie.ts';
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
  // An unavailable public alias is a terminal image response. Forwarding it
  // to Next would wake the application/database just to render a missing image.
  if (path === '/public/ui/media/unavailable') return reply(['GET','HEAD'].includes(req.method) ? 410 : 404);
  if (path.startsWith('/public/ui/media/') && !media) return reply(404);
  const data = path === '/public/ui/current.json';
  const appManifest = env.PUBLIC_DOCUMENT_MODE === 'native' && path === '/api/manifest.json';
  const legacyDocument = env.PUBLIC_DOCUMENT_MODE === 'native' && path === '/public/site/document';
  const savedDocument = env.PUBLIC_DOCUMENT_MODE === 'native' && path === '/public/ui/document';
  // Cookies select account state in the live application, never the bytes of
  // this currently published public document. Account checks run separately.
  const route = env.PUBLIC_DOCUMENT_MODE === 'native' ? preparedDocumentRoute(req, { publishedPaths: [path], publicBrowsing: true }) : null;
  if (!data && !media && !appManifest && !legacyDocument && !savedDocument && !route) return null;
  if (!["GET", "HEAD"].includes(req.method) || (data || media || appManifest) && url.search) return reply(404);
  if (legacyDocument && url.search && url.search !== '?map=1') return reply(404);
  let savedPath = '';
  if (savedDocument) {
    const entries = [...url.searchParams]; savedPath = entries[0]?.[1] ?? '';
    if (entries.length !== 1 || entries[0][0] !== 'path' || !savedPath.startsWith('/') || savedPath.includes('?') ||
        preparedDocumentRoute(new Request(url.origin + savedPath, { headers: { accept: 'text/html' } }), { publishedPaths: [savedPath] }) !== savedPath) return reply(404);
  }
  if (route === '/' && url.search) return reply(307, null, { location: '/map' + url.search });
  const directory = env.DIRECTORY.get(env.DIRECTORY.idFromName(env.PUBLIC_HOST));
  let current;
  const key = media ? media[1] : savedDocument ? savedPath : legacyDocument ? (url.search ? '/map' : '/') : route ?? '';
  try { current = await directory.nativePart(data ? 'view' : appManifest ? 'manifest' : media ? 'media' : 'document', key); } catch {
    if (route || legacyDocument || savedDocument) return reply(503, req.method === 'HEAD' ? null :
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><p role="status">An update is being published…</p></body></html>',
      { 'content-type': 'text/html; charset=utf-8', 'retry-after': '1', refresh: '2' });
    return reply(503);
  }
  if (current.status !== 200) {
    // A withdrawn/protected public route may still have a live member view.
    // The cookie only selects that fresh auth/RLS check; public protocol paths
    // and pending publications remain terminal and never use this fallback.
    if (route && [401, 403, 404, 410].includes(current.status) && hasNativeAccountCookie(req, env.PUBLIC_HOST, env.COMPAT_API_URL)) return null;
    const witness = { 'x-public-revision': current.revision };
    if (current.status === 503 && (route || legacyDocument || savedDocument)) return reply(503, req.method === 'HEAD' ? null :
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><p role="status">An update is being published…</p></body></html>',
      { ...witness, 'content-type':'text/html; charset=utf-8', 'retry-after':'1', refresh:'2' });
    return reply(current.status,null,witness);
  }
  if (current.json === null || current.build === null) return reply(503);
  const revision = current.revision;
  const witness = { 'x-public-revision': revision, 'x-public-build': current.build };
  if (data) return reply(200, req.method === 'HEAD' ? null : current.json, { ...witness, 'content-type': 'application/json' });
  if (appManifest) return reply(200, req.method === 'HEAD' ? null : current.json, { ...witness, 'content-type': 'application/manifest+json' });
  if (media) {
    const ref = JSON.parse(current.json) as NativeArtifact | null;
    if (!ref) return reply(410,null,witness);
    const response = await nativeBlob(req, env, ref);
    const after = await directory.current();
    if (after?.revision !== revision) { await response.body?.cancel(); return reply(503); }
    response.headers.set('x-public-revision', revision); response.headers.set('x-public-build', current.build);
    return response;
  }
  const document = JSON.parse(current.json) as NativeDocument | null;
  // The original About route redirects home when that page is disabled.
  // Its absence from the prepared route set must preserve that behavior.
  if (!document && route === '/about') return reply(307, null, { location: '/' });
  // This is an admitted public document candidate. Absence in the current
  // generation is authoritative, including after a custom page was removed.
  if (!document) return route && hasNativeAccountCookie(req, env.PUBLIC_HOST, env.COMPAT_API_URL) ? null : reply(404,null,witness);
  return reply(200, req.method === 'HEAD' ? null : document.html, { ...witness, 'x-public-prepared': 'native',
    'x-public-document-sha256': document.sha256, 'content-type': 'text/html; charset=utf-8' });
}
