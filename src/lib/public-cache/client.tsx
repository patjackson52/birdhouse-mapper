'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { assertPublicView, publicRevision, type PublicView } from './view';
import { boundedPublicBytes } from './bounded';

type Freshness = 'checking' | 'current' | 'offline' | 'pending' | 'withdrawn' | 'unavailable';
type PublicState = { prepared: boolean; view: PublicView | null; freshness: Freshness };
const PublicContext = createContext<PublicState>({ prepared: false, view: null, freshness: 'current' });
type BrowserPublic = typeof window & { __fieldmapperPublicPhotos?: Record<string, string> };
const host = 'fairbanks-eagle-update-cache.patjackson52.workers.dev';

export function usePublicCache() { return useContext(PublicContext); }

/** Pure public alias lookup. The media endpoint still checks current published
 * eligibility; this map cannot grant access to any private object. */
export function preparedPhotoUrl(path: string): string | null {
  if (typeof window === 'undefined') return null;
  const aliases = (window as BrowserPublic).__fieldmapperPublicPhotos;
  return aliases ? aliases[path] ?? '/public/ui/media/unavailable' : null;
}

export function PublicCacheProvider({ initial, children }: { initial: PublicView | null; children: ReactNode }) {
  const [view, setView] = useState(initial);
  const [freshness, setFreshness] = useState<Freshness>(initial ? 'checking' : 'current');
  const [blocked, setBlocked] = useState(false);
  // Parent rendering precedes photo children. Values are public aliases only,
  // and are cleared whenever this is an ordinary/account-bound document.
  if (typeof window !== 'undefined') (window as BrowserPublic).__fieldmapperPublicPhotos = initial ? view?.photoUrls ?? {} : undefined;

  useEffect(() => {
    if (!initial || location.hostname !== host) return;
    let disposed = false, checking = false, queued = false;
    let currentRevision = initial.revision;
    let socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout> | undefined;
    let refreshRetry: ReturnType<typeof setTimeout> | undefined, failures = 0;
    function retryRefresh() {
      clearTimeout(refreshRetry);
      if (!disposed && !document.hidden && navigator.onLine) refreshRetry = setTimeout(() => void refresh(), Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)));
    }
    async function refresh() {
      if (disposed || document.hidden) return;
      if (!navigator.onLine) { setFreshness('offline'); return; }
      // A signed-in document must be rendered through live authorization and
      // its own account database. Never upgrade a public snapshot into authority.
      if (/(?:^|;\s*)sb-[^=]*auth-token(?:\.\d+)?=/.test(document.cookie)) {
        location.reload(); return;
      }
      if (checking) { queued = true; return; }
      checking = true;
      try {
        do {
          queued = false;
          const response = await fetch('/public/ui/current.json', {
            cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15_000),
          });
          if (disposed) return;
          if (response.status === 503) { setBlocked(true); setFreshness('pending'); retryRefresh(); return; }
          if ([401, 403, 404, 410].includes(response.status)) {
            if ('caches' in window) void Promise.all(['fairbanks-public-prepared-v1', 'fairbanks-native-public-media-v1']
              .map(name => caches.delete(name))).catch(() => {});
            setView(null); setFreshness('withdrawn'); return;
          }
          if (!response.ok || response.headers.has('set-cookie')) throw Error('Public view unavailable');
          const next: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await boundedPublicBytes(response, 8_000_000)));
          if (next && typeof next === 'object' && 'build' in next && typeof next.build === 'string' &&
              /^[A-Za-z0-9_-]{1,128}$/.test(next.build) && next.build !== initial!.build) {
            assertPublicView(next, { property: initial!.property.id, build: next.build });
            if (response.headers.get('x-public-revision') !== next.revision || BigInt(next.revision) < BigInt(currentRevision)) throw Error('Stale public build');
            // This public renderer owns no account queue. A document navigation
            // safely pairs a new build with its own HTML, actions and assets.
            location.reload(); return;
          }
          assertPublicView(next, { property: initial!.property.id, build: initial!.build });
          if (response.headers.get('x-public-revision') !== next.revision ||
              !publicRevision.test(next.revision) || BigInt(next.revision) < BigInt(currentRevision)) throw Error('Stale public view');
          if (disposed) return;
          currentRevision = next.revision;
          setView(previous => previous?.revision === next.revision ? previous : next);
          setBlocked(false); setFreshness('current'); clearTimeout(refreshRetry); failures = 0;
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
          if (JSON.parse(event.data).pending) { setBlocked(true); setFreshness('pending'); }
          else void refresh();
        } catch { /* Only the authoritative HTTP response supplies data. */ }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => { socket = undefined; if (!disposed && !document.hidden && navigator.onLine) retry = setTimeout(connect, 2000); };
    }
    const resume = () => { if (document.hidden) socket?.close(); else { connect(); void refresh(); } };
    const offline = () => setFreshness('offline');
    window.addEventListener('online', resume); window.addEventListener('offline', offline); window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    connect(); void refresh();
    return () => {
      disposed = true; clearTimeout(retry); clearTimeout(refreshRetry); socket?.close();
      window.removeEventListener('online', resume); window.removeEventListener('offline', offline); window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [initial?.property.id, initial?.build]); // eslint-disable-line react-hooks/exhaustive-deps

  const message: Record<Freshness, string> = {
    checking: 'Checking for updates…', current: '', offline: 'Offline — showing last-known public data.',
    pending: 'An update is being published…', withdrawn: 'This public page is no longer available.',
    unavailable: 'Unable to check for updates — showing last-known public data.',
  };
  return <PublicContext.Provider value={{ prepared: !!initial, view, freshness }}>
    {initial && freshness !== 'current' && <div role="status" className={freshness === 'checking' ? 'sr-only' :
      'fixed inset-x-0 top-0 z-[100] px-4 py-2 text-sm bg-sage-light text-forest-dark shadow-sm'}>
      {blocked && freshness === 'unavailable' ? 'Unable to verify this page. Reconnect to check for updates.' : message[freshness]}
    </div>}
    {initial ? <div className="contents" style={blocked ? { visibility: 'hidden' } : undefined}>{view ? children : null}</div> : children}
  </PublicContext.Provider>;
}
