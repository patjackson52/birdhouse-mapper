import { nativeBrowserHost } from './site';
import type { PublicView } from './view';
import { boundedPublicBytes } from './bounded';
import { publicDigest } from './native-contract';
import { preparedDocumentRoute } from './document';

export const nativeDocumentCache = 'fairbanks-public-prepared-v1';
export const nativeRasterCache = 'fairbanks-native-public-media-v1';
export const nativeStateCache = 'fairbanks-native-public-state-v1';
const origin = 'https://' + nativeBrowserHost();
const stateKey = origin + '/_edge/offline/native-state';
const lock = 'fieldmapper-native-public-offline-v1';
const revision = /^[1-9][0-9]{0,17}$/, hash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type State = { protocol: 1; revision: string; build: string | null; property: string | null; media: string[]; pending: boolean; withdrawn: boolean; barrier: number };
export type NativeOfflineBarrier = number | undefined;

function supported() {
  return typeof caches !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.locks &&
    typeof location !== 'undefined' && location.origin === origin;
}
async function locked<T>(work: () => Promise<T>): Promise<T | undefined> {
  // No unsafe concurrent-write fallback. Ordinary/private offline workspaces
  // are independent of this optional public-cache capability.
  if (!supported()) return;
  return navigator.locks.request(lock, work);
}
async function readState(): Promise<State | null> {
  const response = await (await caches.open(nativeStateCache)).match(stateKey);
  if (!response) return null;
  const value = JSON.parse(new TextDecoder().decode(await boundedPublicBytes(response, 300_000))) as State;
  if (value?.protocol !== 1 || !(value.revision === '0' || revision.test(value.revision)) ||
      !(value.property === null && (value.pending || value.withdrawn) || typeof value.property === 'string' && uuid.test(value.property)) ||
      Object.keys(value).some(key => !['protocol','revision','build','property','media','pending','withdrawn','barrier'].includes(key)) ||
      !(value.build === null && (value.pending || value.withdrawn) || typeof value.build === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.build)) || !Array.isArray(value.media) || value.media.length > 2000 ||
      !Number.isSafeInteger(value.barrier) || value.barrier < 0 ||
      value.media.some(v => typeof v !== 'string' || !hash.test(v)) || typeof value.pending !== 'boolean' || typeof value.withdrawn !== 'boolean') throw Error('Invalid public offline state');
  return value;
}
async function writeState(value: State) {
  await (await caches.open(nativeStateCache)).put(stateKey, Response.json(value));
}
export function isNativeOfflineStateKey(input: string) { return input === stateKey; }
export async function nativeOfflineStateAvailable() { return locked(async () => !!await readState()); }
export async function clearNativeOfflineCache() {
  return locked(async () => {
    // Recovery may discard bytes, never a newer tab's monotonic authority.
    const state = await readState();
    if (state) { state.pending = true; state.barrier++; await writeState(state); }
    await Promise.allSettled([nativeDocumentCache,nativeRasterCache].map(name => caches.delete(name)));
  });
}
export async function nativeOfflineBarrier(): Promise<NativeOfflineBarrier> {
  return locked(async () => (await readState())?.barrier ?? 0);
}
function stamp(response: Response) {
  const value = response.headers.get('x-public-revision') ?? '';
  return revision.test(value) ? value : null;
}
function documentPath(input: string) {
  const url = new URL(input, origin);
  if (url.origin !== origin || preparedDocumentRoute(new Request(url, { headers: { accept: 'text/html' } }), { publishedPaths: [url.pathname] }) === null) return null;
  return url.pathname === '/' && url.search ? '/map' : url.pathname;
}
function stateFor(view: PublicView): State {
  return { protocol: 1, revision: view.revision, build: view.build, property: view.property.id,
    media: Array.from(new Set(Object.values(view.photoUrls).map(url => url.slice('/public/ui/media/'.length)))), pending: false, withdrawn: false, barrier: 0 };
}

/** The revision floor is public metadata, never an account/permission grant.
 * Commit it before a new view is accepted, after pruning obsolete documents
 * and rasters. The same origin-wide lock guards late SW writes and fallbacks. */
export async function acceptNativeOfflineView(view: PublicView, expectedBarrier?: NativeOfflineBarrier) {
  return locked(async () => {
    const next = stateFor(view), previous = await readState();
    if (expectedBarrier !== undefined && expectedBarrier !== (previous?.barrier ?? 0)) return false;
    if (previous && (BigInt(previous.revision) > BigInt(next.revision) || previous.withdrawn && previous.revision === next.revision)) return false;
    next.barrier = previous?.barrier ?? 0;
    const documents = await caches.open(nativeDocumentCache);
    for (const request of await documents.keys()) {
      const response = await documents.match(request), rev = response && stamp(response);
      if (!rev || BigInt(rev) < BigInt(next.revision) || rev === next.revision && response!.headers.get('x-public-build') !== next.build)
        await documents.delete(request);
    }
    const media = await caches.open(nativeRasterCache), approved = new Set(next.media);
    for (const request of await media.keys()) {
      const id = new URL(request.url).pathname.split('/').pop()!, response = await media.match(request), rev = response && stamp(response);
      if (!approved.has(id) && (!rev || BigInt(rev) <= BigInt(next.revision))) await media.delete(request);
    }
    await writeState(next); return true;
  });
}
export async function blockNativeOfflineView(view: Pick<PublicView, 'revision' | 'build' | 'property'>, withdrawn = false) {
  return locked(async () => {
    let value = await readState();
    if (value && BigInt(view.revision) < BigInt(value.revision)) return;
    value ??= { protocol: 1, revision: view.revision, build: view.build, property: view.property.id, media: [], pending: false, withdrawn: false, barrier: 0 };
    if (BigInt(view.revision) > BigInt(value.revision)) { value.revision = view.revision; value.withdrawn = false; }
    value.pending = !withdrawn; value.withdrawn ||= withdrawn; value.barrier++;
    await writeState(value);
    if (withdrawn) { await caches.delete(nativeDocumentCache); await caches.delete(nativeRasterCache); }
  });
}

/** A document denial can be the only response a tab receives: neutral 503 and
 * missing-page HTML do not mount the provider. Record it before any late puts. */
export async function denyNativeDocument(input: string, response: Response) {
  const path = documentPath(input), rev = stamp(response);
  if (!path || ![401,403,404,410,503].includes(response.status) || response.headers.has('set-cookie')) return;
  // Unstamped ordinary-origin denials do not establish public authority.
  if (!rev && response.status !== 503) return;
  return locked(async () => {
    const previous = await readState();
    if (rev && previous && BigInt(rev) < BigInt(previous.revision)) return;
    const state: State = previous ?? { protocol: 1, revision: rev ?? '0', build: null, property: null,
      media: [], pending: true, withdrawn: false, barrier: 0 };
    if (rev && BigInt(rev) > BigInt(state.revision)) { state.revision = rev; state.withdrawn = false; }
    state.pending = true; state.barrier++;
    await writeState(state);
    const cache = await caches.open(nativeDocumentCache), saved = await cache.match(origin + path), old = saved && stamp(saved);
    if (saved && (!old || !rev || BigInt(old) <= BigInt(rev))) await cache.delete(origin + path);
    return true;
  });
}
export async function saveNativeDocument(input: string, response: Response) {
  const path = documentPath(input), rev = stamp(response), build = response.headers.get('x-public-build');
  if (!path || !rev || !build || response.status !== 200 || response.headers.get('x-public-prepared') !== 'native' || response.headers.has('set-cookie')) return;
  return locked(async () => {
    const state = await readState();
    if (state && (BigInt(rev) < BigInt(state.revision) || state.pending || state.withdrawn && BigInt(rev) <= BigInt(state.revision))) return;
    const cache = await caches.open(nativeDocumentCache), current = await cache.match(origin + path), older = current && stamp(current);
    if (older && BigInt(older) > BigInt(rev)) return;
    await cache.put(origin + path, response.clone());
  });
}
export async function savedNativeDocument(input: string): Promise<Response | undefined> {
  const path = documentPath(input); if (!path) return;
  return locked(async () => {
    const state = await readState(); if (!state || state.pending) return;
    const response = await (await caches.open(nativeDocumentCache)).match(origin + path), rev = response && stamp(response);
    if (!response || response.headers.get('x-public-prepared') !== 'native' || !rev || BigInt(rev) < BigInt(state.revision) ||
        state.withdrawn && BigInt(rev) <= BigInt(state.revision)) return;
    return response;
  });
}
export async function saveNativeRaster(request: Request, response: Response) {
  const id = new URL(request.url).pathname.split('/').pop()!, rev = stamp(response);
  if (!hash.test(id)) return;
  if (response.status === 503 && rev) return locked(async () => {
    const previous = await readState();
    if (previous && BigInt(rev) < BigInt(previous.revision)) return;
    const state: State = previous ?? { protocol: 1, revision: rev, build: null, property: null,
      media: [], pending: true, withdrawn: false, barrier: 0 };
    if (BigInt(rev) > BigInt(state.revision)) { state.revision = rev; state.withdrawn = false; }
    state.pending = true; state.barrier++; await writeState(state);
  });
  if ([401,403,404,410].includes(response.status)) return locked(async () => {
    const state = await readState();
    if (state && rev && BigInt(rev) < BigInt(state.revision)) return;
    const cache = await caches.open(nativeRasterCache), saved = await cache.match(request), old = saved && stamp(saved);
    if (!old || !rev || BigInt(old) <= BigInt(rev)) await cache.delete(request);
    if (state && rev && BigInt(rev) >= BigInt(state.revision)) {
      if (BigInt(rev) > BigInt(state.revision)) { state.revision = rev; state.withdrawn = false; }
      state.pending = true; state.barrier++; await writeState(state);
    }
  });
  if (response.status !== 200 || response.redirected || !rev || response.headers.has('set-cookie') ||
      response.headers.get('x-public-media') !== 'native' || !/^image\/(?:png|jpeg|webp|avif|gif)$/.test(response.headers.get('content-type') ?? '')) return;
  const bytes = await boundedPublicBytes(response.clone(), 10_485_760);
  if (await publicDigest(bytes) !== id) return;
  return locked(async () => {
    const state = await readState();
    if (state && (state.pending || state.withdrawn && BigInt(rev) <= BigInt(state.revision) ||
      !state.media.includes(id) && BigInt(rev) <= BigInt(state.revision))) return;
    await (await caches.open(nativeRasterCache)).put(request, response.clone());
  });
}
export async function savedNativeRaster(request: Request): Promise<Response | undefined> {
  const id = new URL(request.url).pathname.split('/').pop()!;
  return locked(async () => {
    const state = await readState(); if (!state || state.pending) return;
    const response = await (await caches.open(nativeRasterCache)).match(request), rev = response && stamp(response);
    if (!response || response.headers.get('x-public-media') !== 'native' ||
        state.withdrawn && (!rev || BigInt(rev) <= BigInt(state.revision)) ||
        !state.media.includes(id) && (!rev || BigInt(rev) <= BigInt(state.revision))) return;
    return response;
  });
}

/** Refresh the saved original HTML without navigating or altering the live
 * React tree. This endpoint is an attested document read from the durable
 * generation, not a general fetch of cookie/RSC visitor responses. */
export async function refreshNativeOfflineDocument(view: PublicView, input: string, current: () => boolean) {
  if (!supported()) return;
  const path = documentPath(input); if (!path) return;
  const response = await fetch('/public/ui/document?path=' + encodeURIComponent(path), { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000) });
  if (current() && [401,403,404,410,503].includes(response.status)) {
    const blocked = await denyNativeDocument(path,response); await response.body?.cancel();
    return blocked ? 'blocked' as const : undefined;
  }
  if (!current() || response.status !== 200 || stamp(response) !== view.revision || response.headers.get('x-public-build') !== view.build ||
      response.headers.get('x-public-prepared') !== 'native' || response.headers.has('set-cookie')) { await response.body?.cancel(); return; }
  const bytes = await boundedPublicBytes(response, 2_000_000);
  const digest = response.headers.get('x-public-document-sha256');
  if (!current() || !digest || !hash.test(digest) || await publicDigest(bytes) !== digest) return;
  const html = new TextDecoder().decode(bytes);
  if (!html.includes('data-native-public="' + view.build + '"') || !/<\/html>\s*$/i.test(html)) return;
  await saveNativeDocument(path, new Response(new Uint8Array(bytes), { headers: {
    'content-type': 'text/html; charset=utf-8', 'x-public-prepared': 'native', 'x-public-revision': view.revision,
    'x-public-build': view.build, 'x-public-document-sha256': digest,
  } }));
}
