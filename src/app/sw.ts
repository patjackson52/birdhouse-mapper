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

function requiresNetwork(url: URL) {
  if (!experiment) return false;
  if (url.origin !== experimentalOrigin) {
    return /^\/(?:auth|storage|rest)\/v1(?:\/|$)/.test(url.pathname) ||
      Array.from(url.searchParams.keys()).some(key => /^(?:x-(?:amz|goog)-signature|signature|token)$/i.test(key));
  }
  const path = url.pathname;
  if (path.startsWith('/_edge/static/')) return false;
  if (path === '/' || path === '/map' || path.startsWith('/_edge/') || path === '/_next/image') return true;
  if (url.searchParams.get('preview') === 'true' || /\/site-builder(?:\/|$)/.test(path)) return true;
  return /^\/(?:api|admin|org|platform|account|auth|storage|rest|login|signin|signup|session-expired|invite|setup|onboard|go)(?:\/|$)/.test(path) ||
    /^\/p\/[^/]+(?:\/?$|\/admin(?:\/|$))/.test(path);
}

const precacheEntries = self.__SW_MANIFEST;
const approvedEntries = experiment ? precacheEntries?.filter(entry => {
  const url = new URL(typeof entry === 'string' ? entry : entry.url, self.location.origin);
  return !requiresNetwork(url);
}) : precacheEntries;

// A returning visitor may already have a worker with the older default
// NetworkFirst rules. Remove its protected responses without scanning tiles
// or touching the editor's IndexedDB records and outbound mutation queue.
if (experiment) {
  self.addEventListener('activate', event => {
    const affected = new Set(['pages', 'pages-rsc', 'pages-rsc-prefetch', 'others', 'apis',
      'cross-origin', 'next-image', 'static-image-assets', 'static-data-assets', 'supabase-storage']);
    event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => affected.has(name)).map(async name => {
      const cache = await caches.open(name);
      await Promise.all((await cache.keys()).filter(request => requiresNetwork(new URL(request.url))).map(request => cache.delete(request)));
    }))));
  });
}

const serwist = new Serwist({
  precacheEntries: approvedEntries,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Serwist Cache Storage can retain a response even when its HTTP policy is
    // no-store. These reads have to pass the current edge fence/auth checks.
    { matcher: ({ url }) => requiresNetwork(url), handler: new NetworkOnly() },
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
