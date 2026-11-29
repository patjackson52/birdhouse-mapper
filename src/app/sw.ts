import { offlineShell } from '../lib/offline/workspace-shell';
import { isExperimentalOrigin } from '../lib/experimental-sites';
import { nativeStaticPath, artifactTypeForPath } from '../lib/public-cache/native-contract';
import { preparedDocumentRoute } from '../lib/public-cache/document';
import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { Serwist, CacheFirst, CacheableResponsePlugin, ExpirationPlugin, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope & typeof globalThis;

const experimentalOrigin = self.location.origin;
const experiment = isExperimentalOrigin(experimentalOrigin);

function codeAsset(url: URL) {
  if (url.origin !== experimentalOrigin || url.search) return false;
  return /^\/_edge\/static\/(?:map|intent|offline|live)-[A-Z0-9]{8}\.js$/.test(url.pathname) ||
    /^\/_edge\/static\/(?:site|workspace)-[A-Z0-9]{8}\.css$/.test(url.pathname) ||
    nativeStaticPath(url.pathname) !== null;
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
  const path = new URL(request.url).pathname;
  const expected = artifactTypeForPath(path);
  const isCode = path.startsWith('/_next/static/') ? type === expected || expected === 'application/javascript' && type === 'text/javascript' :
    path.endsWith('.css') ? type === 'text/css' : type === 'application/javascript' || type === 'text/javascript';
  const policy = (response.headers.get('cache-control') ?? '').toLowerCase().split(',').map(value => value.trim());
  const varies = (response.headers.get('vary') ?? '').toLowerCase().split(',').map(v => v.trim());
  const privateCdn = ['cdn-cache-control','cloudflare-cdn-cache-control'].some(
    header => /(?:private|no-store|no-cache)/i.test(response.headers.get(header) ?? ''));
  return isCode && !privateCdn && !response.headers.has('set-cookie') &&
    varies.every(v => v === '' || v === 'accept-encoding') && policy.includes('public') && policy.includes('immutable') &&
    !policy.some(value => /^(?:private|no-cache|no-store)(?:=|$)/.test(value));
}

const shellEndpoint = experimentalOrigin + '/_edge/offline/shell';
const shellCache = 'experiment-offline-workspace-v1';
const codeCache = 'experiment-immutable-code';
const publicCache = 'fairbanks-public-prepared-v1';
const nativeMediaCache = 'fairbanks-native-public-media-v1';
function nativeMedia(url: URL) { return updateCache && url.origin === experimentalOrigin && !url.search && /^\/public\/ui\/media\/[a-f0-9]{64}$/.test(url.pathname); }
function nativePublicLocation(request: Request) {
  const u = new URL(request.url);
  // Cache keys created from a URL have no Accept header. This checks the safe
  // public path only; server provenance is checked separately on the response.
  return preparedDocumentRoute(new Request(u.href, { headers: { accept: 'text/html' } }), { publishedPaths: [u.pathname] }) !== null;
}
function publicLocation(url:URL){
  return ['/', '/map'].includes(url.pathname) && (!url.search || url.pathname==='/map' &&
    Array.from(url.searchParams).length===1 && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(url.searchParams.get('item')??''));
}
const updateCache = experimentalOrigin === 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
function publicDocument(request: Request, response: Response) {
  const u=new URL(request.url);
  const native = response.headers.get('x-public-prepared') === 'native';
  return updateCache && request.method==='GET' && (native ? nativePublicLocation(request) : publicLocation(u)) && u.origin===experimentalOrigin && response.status===200 && !response.redirected &&
    (native || response.headers.get('x-public-prepared')==='1') && /^[1-9][0-9]{0,17}$/.test(response.headers.get('x-public-revision')??'') &&
    response.headers.get('content-type')?.startsWith('text/html') && !response.headers.has('set-cookie');
}
async function savedPublic(request: Request) {
  const u=new URL(request.url);
  if(!updateCache || request.method!=='GET' || request.mode!=='navigate' || u.origin!==experimentalOrigin || !(publicLocation(u) || nativePublicLocation(request)))return;
  const response=await (await caches.open(publicCache)).match(u.origin+u.pathname);
  if(response && publicDocument(request,response)) {
    // Native HTML contains only a public initial view. Its existing provider
    // labels navigator.offline after hydration; never rewrite Flight/React HTML.
    if (response.headers.get('x-public-prepared') === 'native') return response;
    const html=(await response.text()).replace('<html lang="en">','<html lang="en" data-public-state="stale">')
      .replace('<div id="public-status" role="status"></div>','<div id="public-status" role="status" data-state="stale">Offline — showing last-known public data. Reconnect to check for updates.</div>');
    return new Response(html,{status:200,headers:response.headers});
  }
}

function shellAssets(headers: Headers) {
  const script = headers.get('x-offline-script') ?? '';
  const style = headers.get('x-offline-style') ?? '';
  if (headers.get('x-offline-shell') !== '1' ||
      !/^\/_edge\/static\/offline-[A-Z0-9]{8}\.js$/.test(script) ||
      !/^\/_edge\/static\/workspace-[A-Z0-9]{8}\.css$/.test(style)) return null;
  return {script, style};
}

function storedAssets(response: Response | undefined) {
  if (!response || response.status !== 204) return null;
  const allowed = ['x-offline-shell', 'x-offline-script', 'x-offline-style'];
  if (Array.from(response.headers.keys()).some(header => !allowed.includes(header))) return null;
  return shellAssets(response.headers);
}

async function prepareWorkspace() {
  const options = {credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.timeout(8000)} as const;
  const meta = await fetch(shellEndpoint, {...options, method: 'HEAD'});
  if (meta.status !== 200 || meta.redirected || meta.url !== shellEndpoint ||
      meta.headers.get('content-type')?.split(';')[0].trim() !== 'text/html') return;
  const assets = shellAssets(meta.headers);
  if (!assets) return;
  const code = await caches.open(codeCache);
  await Promise.all(Object.values(assets).map(async path => {
    const req = new Request(experimentalOrigin + path, options);
    const cached = await code.match(req);
    if (cached && cacheableCode(req, cached)) return;
    const response = await fetch(req);
    if (response.url !== req.url || !cacheableCode(req, response)) throw new Error('Offline code unavailable');
    await code.put(req, response);
  }));
  // One atomic pointer commits only after both code files exist. No fetched
  // HTML, account payload or credential ever enters the workspace cache.
  await (await caches.open(shellCache)).put(shellEndpoint, new Response(null, {
    status: 204, headers: {'x-offline-shell': '1', 'x-offline-script': assets.script, 'x-offline-style': assets.style},
  }));
}

let preparation: Promise<void> | undefined;
function refreshWorkspace() {
  return preparation ??= prepareWorkspace().catch(() => {}).finally(() => { preparation = undefined; });
}

function eligibleWorkspaceNavigation(request: Request) {
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.destination !== 'document' ||
      ['authorization','rsc','next-action','next-router-prefetch','next-router-state-tree'].some(h => request.headers.has(h))) return false;
  const url = new URL(request.url);
  if (url.origin !== experimentalOrigin) return false;
  const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
  const item = url.searchParams.get('item');
  if (Array.from(url.searchParams).some(([key]) => key !== 'full' && key !== 'item') ||
      url.searchParams.getAll('full').length > 1 || url.searchParams.getAll('item').length > 1 ||
      (url.searchParams.has('full') && url.searchParams.get('full') !== '1') ||
      (item !== null && !new RegExp('^' + uuid + '$', 'i').test(item))) return false;
  if (['/', '/map', '/list'].includes(url.pathname)) return true;
  const scoped = new RegExp('^/p/[a-z0-9][a-z0-9_-]*(?:/list|/edit/(' + uuid + '))?/?$', 'i').exec(url.pathname);
  const legacy = new RegExp('^/manage/edit/(' + uuid + ')/?$', 'i').exec(url.pathname);
  const match = scoped ?? legacy;
  return !!match && (!match[1] || !item || item === match[1]);
}

async function savedWorkspace(request: Request) {
  if (!eligibleWorkspaceNavigation(request)) return;
  const meta = await (await caches.open(shellCache)).match(shellEndpoint);
  const assets = storedAssets(meta);
  if (!assets) return;
  const code = await caches.open(codeCache);
  for (const path of Object.values(assets)) {
    const req = new Request(experimentalOrigin + path);
    const response = await code.match(req);
    if (!response || !cacheableCode(req, response)) return;
  }
  return offlineShell(assets.script, assets.style, 'GET');
}

const precacheEntries = self.__SW_MANIFEST;
const approvedEntries = experiment ? precacheEntries?.filter(entry =>
  codeAsset(new URL(typeof entry === 'string' ? entry : entry.url, self.location.origin))
).map(entry => ({ ...(typeof entry === 'string' ? {url:entry} : entry), revision:null })) : precacheEntries;

if (experiment) {
  self.addEventListener('install', event => event.waitUntil(refreshWorkspace()));
  // Legacy Serwist rules could cache arbitrary pages, redirects and remote
  // images in several caches. Apply the same allowlist to each stored key.
  self.addEventListener('activate', event => {
    event.waitUntil((async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) {
          const url = new URL(request.url);
          if (name === publicCache && updateCache) {
            const response=await cache.match(request);
            if(response && publicDocument(request,response))continue;
          }
          if (name === nativeMediaCache && nativeMedia(url)) {
            const response = await cache.match(request);
            if (response?.status === 200 && response.headers.get('x-public-media') === 'native') continue;
          }
          if (name === shellCache && request.url === shellEndpoint) {
            const meta = await cache.match(request);
            if (storedAssets(meta)) continue;
          }
          if (requiresNetwork(url, request)) {
            await cache.delete(request);
          } else if (codeAsset(url)) {
            const response = await cache.match(request);
            if (response && !cacheableCode(request, response)) await cache.delete(request);
          }
        }
      }
      await refreshWorkspace();
      if(updateCache) for(const client of await self.clients.matchAll({type:"window"})) client.postMessage({type:"PUBLIC_PROTOCOL_AVAILABLE"});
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
    // A remembered public version never substitutes for this online authority.
    // Keep this ahead of every precache/runtime/offline document fallback.
    { matcher: ({url}) => experiment && url.origin === experimentalOrigin &&
      /^\/public\/(?:map|site|ui)\/current\.json$/.test(url.pathname),
      handler: new NetworkOnly({fetchOptions: {cache: 'no-store', credentials: 'omit', redirect: 'error'}}) },
    // A body hash names immutable, explicitly public bytes. Browser HTTP
    // caching is safe here; only the separate pointer establishes authority.
    { matcher: ({url}) => updateCache && url.origin===experimentalOrigin &&
      /^\/public\/map\/body\/[a-f0-9]{64}\.json$/.test(url.pathname),
      handler: new NetworkOnly({fetchOptions:{credentials:'omit',redirect:'error'}}) },
    // Public bytes are saved only after an eligible server response. A real
    // denial never falls back to Cache Storage; only a transport error may use
    // last-known bytes offline. Private files never match this namespace.
    { matcher: ({url}) => nativeMedia(url), handler: new NetworkOnly({
      fetchOptions: { cache: 'no-store', credentials: 'omit', redirect: 'error' }, plugins: [{
        handlerDidError: async ({request}) => (await caches.open(nativeMediaCache)).match(request),
        fetchDidSucceed: async ({request, response}) => {
          const cache = await caches.open(nativeMediaCache);
          if ([401,403,404,410].includes(response.status)) { await cache.delete(request); return response; }
          if (response?.status !== 200 || response.redirected || response.headers.get('x-public-media') !== 'native' ||
              !/^image\/(?:png|jpeg|webp|avif|gif)$/.test(response.headers.get('content-type') ?? '') || response.headers.has('set-cookie')) return response;
          const bytes = await response.clone().arrayBuffer();
          if (bytes.byteLength > 10_485_760) return response;
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2,'0')).join('');
          if (new URL(request.url).pathname !== '/public/ui/media/' + hash) return response;
          await cache.put(request, response.clone());
          return response;
        },
      }],
    }) },
    // Serwist Cache Storage can retain a response even when its HTTP policy is
    // no-store. These reads have to pass the current edge fence/auth checks.
    { matcher: ({ url, request }) => requiresNetwork(url, request), handler: new NetworkOnly({ fetchOptions: { cache: 'no-store' }, plugins: experiment ? [{
      handlerDidError: async ({request}) => (await savedPublic(request)) ?? (await savedWorkspace(request)),
      // Navigation preloads bypass fetchDidSucceed. Clone before respondWith
      // consumes the body, including when the response came from preload.
      handlerWillRespond: async ({request, response}) => {
        if (updateCache && response && [401,403,404,410].includes(response.status) && nativePublicLocation(request))
          await (await caches.open(publicCache)).delete(new URL(request.url).origin+new URL(request.url).pathname);
        if(response && publicDocument(request,response))
          await (await caches.open(publicCache)).put(new URL(request.url).origin+new URL(request.url).pathname,response.clone());
        return response;
      },
      handlerDidRespond: async ({request, response}) => {
        // A successful private grant fetch is a real connected full-app visit.
        if (response?.status === 200 && request.url === experimentalOrigin + '/api/offline-capability')
          await refreshWorkspace();
      },
    }] : [] }) },
    {
      matcher: ({url}) => experiment && codeAsset(url),
      handler: new CacheFirst({
        cacheName: codeCache,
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
        // Cross-origin image requests are no-cors; Fetch requires follow even
        // without an actual redirect. Keep credentials omitted for public tiles.
        ...(experiment && {fetchOptions: {credentials: 'omit' as const, redirect: 'follow' as const}}),
        plugins: [
          ...(experiment ? [new CacheableResponsePlugin({statuses:[0,200]})] : []),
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
