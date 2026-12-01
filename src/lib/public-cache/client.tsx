'use client';

import { nativeBrowserHost } from './site';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { assertPublicView, publicRevision, type PublicView } from './view';
import { boundedPublicBytes } from './bounded';
import { acceptNativeOfflineView, blockNativeOfflineView, nativeOfflineBarrier, refreshNativeOfflineDocument, clearNativeOfflineCache } from './offline';
import { PublicAccountProvider } from './account';

type Freshness = 'checking' | 'current' | 'offline' | 'pending' | 'withdrawn' | 'unavailable';
type PublicState = { prepared: boolean; view: PublicView | null; freshness: Freshness };
const PublicContext = createContext<PublicState>({ prepared: false, view: null, freshness: 'current' });
type BrowserPublic = typeof window & { __fieldmapperPublicPhotos?: Record<string, string> };
const host = nativeBrowserHost();

export function usePublicCache() { return useContext(PublicContext); }

/** Pure public alias lookup. The media endpoint still checks current published
 * eligibility; this map cannot grant access to any private object. */
export function preparedPhotoUrl(path: string): string | null {
  if (typeof window === 'undefined') return null;
  const aliases = (window as BrowserPublic).__fieldmapperPublicPhotos;
  return aliases ? aliases[path] ?? '/public/ui/media/unavailable' : null;
}

export function PublicCacheProvider({ initial: incoming, children }: { initial: PublicView | null; children: ReactNode }) {
  const [initial] = useState(incoming);
  const mismatch = useRef(false);
  if (!!incoming !== !!initial || incoming && initial && (incoming.build !== initial.build ||
      incoming.property.id !== initial.property.id || incoming.property.org_id !== initial.property.org_id)) mismatch.current = true;
  const documentMismatch = mismatch.current;
  const [view, setView] = useState(initial);
  const [freshness, setFreshness] = useState<Freshness>(initial ? 'checking' : 'current');
  const [blocked, setBlocked] = useState(false);
  // Parent rendering precedes photo children. Values are public aliases only,
  // and are cleared whenever this is an ordinary/account-bound document.
  if (typeof window !== 'undefined') (window as BrowserPublic).__fieldmapperPublicPhotos = initial && !documentMismatch ? view?.photoUrls ?? {} : undefined;

  useEffect(() => {
    if (!initial || documentMismatch || location.hostname !== host) return;
    let disposed = false, checking = false, queued = false;
    let currentRevision = initial.revision, authorityGeneration = 0;
    let socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout> | undefined;
    let refreshRetry: ReturnType<typeof setTimeout> | undefined, failures = 0;
    let documentRetry: ReturnType<typeof setTimeout> | undefined, preparingDocument = false;
    function saveDocument(next: PublicView) {
      clearTimeout(documentRetry);
      const generation = authorityGeneration;
      // Public HTML refresh is separate from the live React update and starts
      // after critical loading. It never fetches cookie/RSC visitor responses.
      documentRetry = setTimeout(() => {
        if (disposed || preparingDocument || !navigator.onLine) return;
        preparingDocument = true;
        void refreshNativeOfflineDocument(next, location.pathname + location.search, () => !disposed && authorityGeneration === generation && currentRevision === next.revision)
          .then(result => { if (result === 'blocked' && !disposed && authorityGeneration === generation) {
            authorityGeneration++; rejectOlderRequest(); void refresh();
          } })
          .catch(() => {}).finally(() => { preparingDocument = false; });
      }, 1000);
    }
    function retryRefresh() {
      clearTimeout(refreshRetry);
      if (!disposed && !document.hidden && navigator.onLine) refreshRetry = setTimeout(() => void refresh(), Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)));
    }
    async function discardOfflineBytes() { await clearNativeOfflineCache().catch(() => {}); }
    function rejectOlderRequest() { setBlocked(true); setFreshness('pending'); retryRefresh(); }
    async function refresh() {
      if (disposed || document.hidden) return;
      if (!navigator.onLine) { setFreshness('offline'); return; }
      // Public browsing stays public when account state changes. Account
      // controls validate independently and never promote this view into a queue.
      if (checking) { queued = true; return; }
      checking = true;
      try {
        do {
          queued = false;
          const generation = authorityGeneration;
          const barrier = await nativeOfflineBarrier().catch(() => undefined);
          if (disposed) return;
          if (generation !== authorityGeneration) { queued = true; continue; }
          const response = await fetch('/public/ui/current.json', {
            cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
          });
          if (disposed) return;
          if (generation !== authorityGeneration) { await response.body?.cancel(); rejectOlderRequest(); return; }
          const observed = response.headers.get('x-public-revision');
          const floor = observed && publicRevision.test(observed) ? observed : currentRevision;
          if ([401,403,404,410,503].includes(response.status) && BigInt(floor) < BigInt(currentRevision)) throw Error('Stale public denial');
          if (response.status === 503) { authorityGeneration++; setBlocked(true); setFreshness('pending'); await blockNativeOfflineView({ ...initial!, revision: floor }).catch(discardOfflineBytes); retryRefresh(); return; }
          if ([401, 403, 404, 410].includes(response.status)) {
            authorityGeneration++; setBlocked(true); await blockNativeOfflineView({ ...initial!, revision: floor }, true).catch(discardOfflineBytes);
            setView(null); setFreshness('withdrawn'); return;
          }
          if (!response.ok || response.headers.has('set-cookie')) throw Error('Public view unavailable');
          const next: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await boundedPublicBytes(response, 8_000_000)));
          if (generation !== authorityGeneration) { rejectOlderRequest(); return; }
          if (next && typeof next === 'object' && 'build' in next && typeof next.build === 'string' &&
              /^[A-Za-z0-9_-]{1,128}$/.test(next.build) &&
              (next.build !== initial!.build || 'property' in next && !!next.property && typeof next.property === 'object' && 'id' in next.property && next.property.id !== initial!.property.id)) {
            const property = 'property' in next && next.property && typeof next.property === 'object' && 'id' in next.property ? next.property.id : null;
            if (typeof property !== 'string') throw Error('Invalid public property');
            assertPublicView(next, { property, build: next.build });
            if (response.headers.get('x-public-revision') !== next.revision || BigInt(next.revision) < BigInt(currentRevision)) throw Error('Stale public build');
            // This public renderer owns no account queue. A document navigation
            // safely pairs a new build with its own HTML, actions and assets.
            setBlocked(true);
            const accepted = await acceptNativeOfflineView(next, barrier).catch(discardOfflineBytes);
            if (disposed) return;
            if (accepted === false || generation !== authorityGeneration) { rejectOlderRequest(); return; }
            location.reload(); return;
          }
          assertPublicView(next, { property: initial!.property.id, build: initial!.build });
          if (response.headers.get('x-public-revision') !== next.revision ||
              !publicRevision.test(next.revision) || BigInt(next.revision) < BigInt(currentRevision)) throw Error('Stale public view');
          if (disposed) return;
          const accepted = await acceptNativeOfflineView(next, barrier).catch(discardOfflineBytes);
          if (disposed) return;
          if (accepted === false || generation !== authorityGeneration) { rejectOlderRequest(); return; }
          currentRevision = next.revision;
          setView(previous => previous?.revision === next.revision ? previous : next);
          setBlocked(false); setFreshness('current'); clearTimeout(refreshRetry); failures = 0;
          saveDocument(next);
        } while (queued && !disposed);
      } catch {
        if (!disposed) { setFreshness(navigator.onLine ? 'unavailable' : 'offline'); retryRefresh(); }
      } finally { checking = false; if (queued && !disposed) { queued = false; void refresh(); } }
    }
    function connect() {
      if (disposed || document.hidden || !navigator.onLine || socket && socket.readyState <= 1) return;
      socket = new WebSocket('wss://' + host + '/public/site/events?last=' + encodeURIComponent(currentRevision));
      socket.onopen = () => void refresh();
      socket.onmessage = event => {
        try {
          const value = JSON.parse(event.data);
          if (value.pending) {
            const source = value.binding?.sourceRevision;
            if (typeof source === 'string' && publicRevision.test(source) && BigInt(source) < BigInt(currentRevision)) return;
            authorityGeneration++; setBlocked(true); setFreshness('pending'); void blockNativeOfflineView({ ...initial!, revision: typeof source === 'string' && publicRevision.test(source) ? source : currentRevision }).catch(discardOfflineBytes);
          }
          else void refresh();
        } catch { /* Only the authoritative HTTP response supplies data. */ }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => { socket = undefined; if (!disposed && !document.hidden && navigator.onLine) retry = setTimeout(connect, 2000); };
    }
    const resume = () => { if (document.hidden) socket?.close(); else { connect(); void refresh(); } };
    const offline = () => setFreshness('offline');
    const workerMessage = (event: MessageEvent) => {
      if (event.data?.type === 'PUBLIC_NATIVE_REFRESH') { authorityGeneration++; rejectOlderRequest(); void refresh(); }
    };
    window.addEventListener('online', resume); window.addEventListener('offline', offline); window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    navigator.serviceWorker?.addEventListener('message', workerMessage);
    connect(); void refresh();
    return () => {
      disposed = true; clearTimeout(retry); clearTimeout(refreshRetry); clearTimeout(documentRetry); socket?.close();
      window.removeEventListener('online', resume); window.removeEventListener('offline', offline); window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
      navigator.serviceWorker?.removeEventListener('message', workerMessage);
    };
  }, [initial?.property.id, initial?.build, documentMismatch]); // eslint-disable-line react-hooks/exhaustive-deps

  // A live Flight patch cannot promote a prepared document into an account
  // workspace or render its incoming private children. Require a new document.
  if (documentMismatch) return <PublicContext.Provider value={{ prepared: !!initial, view: null, freshness: 'unavailable' }}>
    <div role="status" className="p-6 text-forest-dark">This page needs to be reloaded.{' '}
      <a href={typeof location !== 'undefined' && location.href ? location.href : '/'} className="underline">Reload page</a>
    </div>
  </PublicContext.Provider>;

  const message: Record<Freshness, string> = {
    checking: 'Checking for updates…', current: '', offline: 'Offline — showing last-known public data.',
    pending: 'An update is being published…', withdrawn: 'This public page is no longer available.',
    unavailable: 'Unable to check for updates — showing last-known public data.',
  };
  return <PublicContext.Provider value={{ prepared: !!initial, view, freshness }}>
    <PublicAccountProvider prepared={!!initial} view={initial ? view : null}>
    {initial && freshness !== 'current' && <div role="status" className={freshness === 'checking' ? 'sr-only' :
      'fixed inset-x-0 top-0 z-[100] px-4 py-2 text-sm bg-sage-light text-forest-dark shadow-sm'}>
      {blocked && freshness === 'unavailable' ? 'Unable to verify this page. Reconnect to check for updates.' :
        blocked && freshness === 'offline' ? 'Offline — reconnect to verify the update.' : message[freshness]}
    </div>}
    {initial ? <div className="contents" style={blocked ? { visibility: 'hidden' } : undefined}>{view ? children : null}</div> : children}
    </PublicAccountProvider>
  </PublicContext.Provider>;
}
