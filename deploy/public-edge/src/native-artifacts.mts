import { artifactHash, artifactTypeForPath, artifactTypes, canonicalPublic, nativeStaticPath, publicDigest, type NativeArtifact } from '../../../src/lib/public-cache/native-contract.ts';

const noStore = { 'cache-control': 'no-store', 'cdn-cache-control': 'no-store', 'cloudflare-cdn-cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const reply = (status: number, body: BodyInit | null = null, extra: HeadersInit = {}) => new Response(body, { status, headers: { ...noStore, ...extra } });
async function bytes(request: Request, limit: number): Promise<Uint8Array> {
  const size = request.headers.get('content-length');
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > limit)) throw Error('Artifact exceeds bound');
  const reader = request.body?.getReader(); if (!reader) throw Error('Missing artifact');
  const chunks: Uint8Array[] = []; let count = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; count += value.byteLength;
    if (count > limit) throw Error('Artifact exceeds bound'); chunks.push(value); }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; } finally { reader.releaseLock(); }
  const output = new Uint8Array(count); let offset = 0; for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; } return output;
}
const blobKey = (hash: string) => 'native/blob/' + hash;
const staticKey = async (path: string) => 'native/static/' + await publicDigest(path);
export async function nativeArtifactAdmin(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url); if (url.search) return reply(404);
  const blob = /^\/_edge\/native\/blob\/([a-f0-9]{64})$/.exec(url.pathname);
  if (blob) {
    const hash = blob[1];
    if (req.method === 'HEAD') return reply(await env.MEDIA.head(blobKey(hash)) ? 204 : 404);
    if (req.method !== 'POST') return reply(404);
    const type = req.headers.get('content-type') ?? '', version = req.headers.get('x-native-source');
    if (!artifactTypes.has(type) || version !== null && !artifactHash.test(version)) return reply(400);
    const raw = await bytes(req, 16_000_000);
    if (!raw.byteLength || await publicDigest(raw) !== hash) return reply(400);
    const ref: NativeArtifact = { hash, type, bytes: raw.byteLength };
    const existing = await env.MEDIA.head(blobKey(hash));
    if (existing && (existing.size !== ref.bytes || existing.httpMetadata?.contentType !== type)) return reply(409);
    if (!existing) await env.MEDIA.put(blobKey(hash), raw, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: type }, customMetadata: { sha256: hash } });
    const stored = await env.MEDIA.head(blobKey(hash));
    if (!stored || stored.size !== ref.bytes || stored.httpMetadata?.contentType !== type) return reply(503);
    if (version) {
      const key = 'native/source/' + version, old = await env.MEDIA.get(key);
      if (old && await old.text() !== canonicalPublic(ref)) return reply(409);
      if (!old) await env.MEDIA.put(key, canonicalPublic(ref), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
      const mapping = await env.MEDIA.get(key);
      if (!mapping || await mapping.text() !== canonicalPublic(ref)) return reply(409);
    }
    return reply(204);
  }
  const source = /^\/_edge\/native\/source\/([a-f0-9]{64})$/.exec(url.pathname);
  if (source && req.method === 'GET') {
    const object = await env.MEDIA.get('native/source/' + source[1]);
    if (!object) return reply(404);
    const ref = JSON.parse(await object.text()) as NativeArtifact;
    const blob = artifactHash.test(ref.hash) ? await env.MEDIA.head(blobKey(ref.hash)) : null;
    if (!blob || blob.size !== ref.bytes || blob.httpMetadata?.contentType !== ref.type) return reply(404);
    return reply(200, canonicalPublic(ref), { 'content-type': 'application/json' });
  }
  if (url.pathname === '/_edge/native/static' && req.method === 'POST') {
    const refs: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(await bytes(req, 100_000)));
    if (!Array.isArray(refs) || !refs.length || refs.length > 24) return reply(400);
    const missing: string[] = [];
    for (const ref of refs as Array<NativeArtifact & { path: string }>) {
      if (!ref || nativeStaticPath(ref.path) !== ref.path || artifactTypeForPath(ref.path) !== ref.type ||
          !artifactHash.test(ref.hash) || !Number.isSafeInteger(ref.bytes) || ref.bytes <= 0 || ref.bytes > 16_000_000) return reply(400);
    }
    // Bound concurrent R2 operations. Serial round trips for an entire build
    // otherwise keep a cold publisher open unnecessarily long.
    const register = async (ref: NativeArtifact & { path: string }): Promise<{ error?: number; missing?: string }> => {
      const key = await staticKey(ref.path), old = await env.MEDIA.get(key);
      if (old && await old.text() !== canonicalPublic(ref)) return { error: 409 };
      const blob = await env.MEDIA.head(blobKey(ref.hash));
      if (!blob) return { missing: ref.hash };
      if (blob.size !== ref.bytes || blob.httpMetadata?.contentType !== ref.type) return { error: 409 };
      if (!old) await env.MEDIA.put(key, canonicalPublic(ref), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
      const mapping = await env.MEDIA.get(key);
      if (!mapping || await mapping.text() !== canonicalPublic(ref)) return { error: 409 };
      return {};
    };
    for (let at = 0; at < refs.length; at += 6) {
      const batch = await Promise.all((refs as Array<NativeArtifact & { path: string }>).slice(at, at + 6).map(register));
      const error = batch.find(result => result.error); if (error) return reply(error.error!);
      missing.push(...batch.flatMap(result => result.missing ? [result.missing] : []));
    }
    return reply(200, JSON.stringify(missing), { 'content-type': 'application/json' });
  }
  return reply(404);
}

/** Compiled browser code contains no account data. Its immutable aliases can
 * remain available across builds, including while a publication is pending. */
export async function nativeStatic(req: Request, env: Env): Promise<Response | null> {
  const path = nativeStaticPath(new URL(req.url).pathname);
  if (!path || !['GET', 'HEAD'].includes(req.method)) return null;
  const mapping = await env.MEDIA.get(await staticKey(path)); if (!mapping) return null;
  const ref = JSON.parse(await mapping.text()) as NativeArtifact & { path: string };
  if (ref.path !== path || !artifactHash.test(ref.hash) || artifactTypeForPath(path) !== ref.type) return reply(503);
  const body = req.method === 'HEAD' ? await env.MEDIA.head(blobKey(ref.hash)) : await env.MEDIA.get(blobKey(ref.hash));
  if (!body || body.size !== ref.bytes || body.httpMetadata?.contentType !== ref.type) return reply(503);
  return new Response(req.method === 'HEAD' ? null : (body as R2ObjectBody).body, { status: 200, headers: {
    'content-type': ref.type, 'content-length': String(ref.bytes), 'cache-control': 'public, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff', etag: '"' + ref.hash + '"',
  } });
}
export async function nativeBlob(req: Request, env: Env, ref: NativeArtifact): Promise<Response> {
  const body = req.method === 'HEAD' ? await env.MEDIA.head(blobKey(ref.hash)) : await env.MEDIA.get(blobKey(ref.hash));
  if (!body || body.size !== ref.bytes || body.httpMetadata?.contentType !== ref.type) return reply(503);
  return reply(200, req.method === 'HEAD' ? null : (body as R2ObjectBody).body, { 'content-type': ref.type, 'content-length': String(ref.bytes),
    'x-public-media': 'native', etag: '"' + ref.hash + '"' });
}
