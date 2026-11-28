import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { Serwist, CacheFirst, ExpirationPlugin, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope & typeof globalThis;

const experimentalOrigin = 'https://fairbanks-eagle-performance.patjackson52.workers.dev';
const experiment = self.location.origin === experimentalOrigin;

function codeAsset(url: URL) {
  if (url.origin !== experimentalOrigin || url.search) return false;
  return /^\/_edge\/static\/(?:map|intent)-[A-Z0-9]{8}\.js$/.test(url.pathname) ||
    /^\/_edge\/static\/site-[A-Z0-9]{8}\.css$/.test(url.pathname) ||
    /^\/_next\/static\/css\/[a-f0-9]{16,64}\.css$/.test(url.pathname) ||
    /^\/_next\/static\/chunks\/(?:(?:[a-z0-9_@.()~-]|%5[bBdD])+\/)*(?:[a-z0-9_-]+-)?[a-f0-9]{16,64}\.js$/i.test(url.pathname);
}

function publicTile(url: URL) {
  if (url.protocol !== 'https:' || url.port || url.search || url.username || url.password) return false;
  if (/^(?:[abc]\.)?tile\.(?:openstreetmap|opentopomap)\.org$/.test(url.hostname))
    return /^\/\d{1,2}\/\d+\/\d+\.png$/.test(url.pathname);
  if (/^(?:[abcd]\.)?basemaps\.cartocdn\.com$/.test(url.hostname))
    return /^\/(?:rastertiles\/voyager|light_all|dark_all)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.png$/.test(url.pathname);
  if (url.hostname === 'tiles.stadiamaps.com')
    return /^\/tiles\/(?:outdoors|alidade_smooth|alidade_smooth_dark|stamen_watercolor)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.(?:png|jpg)$/.test(url.pathname);
  if (url.hostname === 'server.arcgisonline.com')
    return /^\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/\d{1,2}\/\d+\/\d+$/.test(url.pathname);
  return false;
}

function requiresNetwork(url: URL, request?: Request) {
  if (!experiment) return false;
  if (request?.headers.has('authorization') || request?.headers.has('rsc') || request?.headers.has('next-action')) return true;
  return !codeAsset(url) && !publicTile(url);
}

function cacheableCode(request: Request, response: Response) {
  if (response.status !== 200 || response.redirected || !codeAsset(new URL(request.url))) return false;
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const isCode = new URL(request.url).pathname.endsWith('.css') ? type === 'text/css' :
    type === 'application/javascript' || type === 'text/javascript';
  const policy = (response.headers.get('cache-control') ?? '').toLowerCase().split(',').map(value => value.trim());
  return isCode && policy.includes('public') && policy.includes('immutable') &&
    !policy.some(value => /^(?:private|no-cache|no-store)(?:=|$)/.test(value));
}

const precacheEntries = self.__SW_MANIFEST;
const approvedEntries = experiment ? precacheEntries?.filter(entry =>
  codeAsset(new URL(typeof entry === 'string' ? entry : entry.url, self.location.origin))
).map(entry => ({ ...(typeof entry === 'string' ? {url:entry} : entry), revision:null })) : precacheEntries;

if (experiment) {
  // Legacy Serwist rules could cache arbitrary pages, redirects and remote
  // images in several caches. Apply the same allowlist to each stored key.
  self.addEventListener('activate', event => {
    event.waitUntil((async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const url = new URL(request.url);
          if (requiresNetwork(url, request)) {
            await cache.delete(request);
          } else if (codeAsset(url)) {
            const response = await cache.match(request);
            if (response && !cacheableCode(request, response)) await cache.delete(request);
          }
        }
      }
    })());
  });
}

const serwist = new Serwist({
  precacheEntries: approvedEntries,
  ...(experiment && {precacheOptions: {ignoreURLParametersMatching: [], cleanURLs: false,
    plugins: [{cacheWillUpdate: ({request, response}: {request: Request; response: Response}) =>
      cacheableCode(request, response) ? response : null}]}}),
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Serwist Cache Storage can retain a response even when its HTTP policy is
    // no-store. These reads have to pass the current edge fence/auth checks.
    { matcher: ({ url, request }) => requiresNetwork(url, request), handler: new NetworkOnly({ fetchOptions: { cache: 'no-store' } }) },
    {
      matcher: ({url}) => experiment && codeAsset(url),
      handler: new CacheFirst({
        cacheName: 'experiment-immutable-code',
        fetchOptions: { credentials: 'omit', redirect: 'error' },
        plugins: [{cacheWillUpdate: ({request, response}) => cacheableCode(request, response) ? response : null}],
      }),
    },
    // Private previews and editor responses must recheck the current session, including offline.
    {
      matcher: ({ url, sameOrigin }) => sameOrigin && (
        url.searchParams.get('preview') === 'true' ||
        url.pathname === '/api/debug-puck-data' ||
        /\/site-builder(?:\/|$)/.test(url.pathname)
      ),
      handler: new NetworkOnly(),
    },
    // Override defaultCache's CacheFirst for /_next/static JS with
    // StaleWhileRevalidate so deployments aren't blocked by stale chunks.
    {
      matcher: /\/_next\/static.+\.js$/i,
      handler: new StaleWhileRevalidate({
        cacheName: 'next-static-js-assets',
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 24 * 60 * 60,
          }),
        ],
      }),
    },
    {
      matcher: ({ url }) => {
        if (experiment) return publicTile(url);
        return (
          url.hostname.includes('tile.openstreetmap.org') ||
          url.hostname.includes('basemaps.cartocdn.com') ||
          url.hostname.includes('tiles.stadiamaps.com') ||
          url.hostname.includes('server.arcgisonline.com') ||
          url.hostname.includes('stamen-tiles.a.ssl.fastly.net')
        );
      },
      handler: new CacheFirst({
        cacheName: 'map-tiles',
        ...(experiment && {fetchOptions: {credentials: 'omit' as const, redirect: 'error' as const}}),
        plugins: [
          new ExpirationPlugin({
            maxEntries: 30000,
            maxAgeSeconds: 60 * 60 * 24 * 30,
          }),
        ],
      }),
    },
    {
      matcher: ({ url }) => {
        return url.hostname.includes('supabase.co') && url.pathname.includes('/storage/');
      },
      handler: new NetworkFirst({
        cacheName: 'supabase-storage',
        plugins: [
          new ExpirationPlugin({
            maxEntries: 500,
            maxAgeSeconds: 60 * 60 * 24 * 7,
          }),
        ],
      }),
    },
    ...defaultCache,
  ],
});

serwist.addEventListeners();
