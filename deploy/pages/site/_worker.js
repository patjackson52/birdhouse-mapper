// Pages Advanced Mode. Next handles the request at the single configured Cloud Run service.
const requestHeaders = [
  'accept', 'accept-language', 'authorization', 'cache-control', 'content-type',
  'content-encoding', 'cookie', 'if-match', 'if-modified-since', 'if-none-match',
  'if-range', 'if-unmodified-since', 'origin', 'range', 'referer', 'user-agent',
  'next-action', 'next-router-prefetch', 'next-router-state-tree', 'next-url',
  'rsc', 'purpose', 'sec-fetch-dest', 'sec-fetch-mode', 'sec-fetch-site'
];

function unavailable(status) {
  return new Response(status === 404 ? 'Unknown site' : 'Service unavailable', {
    status, headers: { 'cache-control': 'no-store' }
  });
}

export async function relay(request, env, fetchOrigin = fetch) {
  const publicURL = new URL(request.url);
  const allowedHosts = (env.PUBLIC_HOSTS || '').split(',').map(host => host.trim().toLowerCase());
  if (publicURL.protocol !== 'https:' || !allowedHosts.includes(publicURL.host)) return unavailable(404);
  let target;
  try {
    target = new URL(env.CLOUD_RUN_ORIGIN);
  } catch {
    return unavailable(503);
  }
  if (target.protocol !== 'https:' || !target.hostname.endsWith('.run.app') ||
      target.port || target.username || target.password || target.pathname !== '/' ||
      target.hash || target.search || (env.PAGES_ORIGIN_SECRET || '').length < 32) {
    return unavailable(503);
  }
  // Copy URL components independently. A double slash in a path cannot select a new origin.
  target.pathname = publicURL.pathname;
  target.search = publicURL.search;
  const headers = new Headers();
  for (const name of requestHeaders) {
    if (request.headers.has(name)) headers.set(name, request.headers.get(name));
  }
  // CF-Connecting-IP is populated by Cloudflare at its edge.
  const clientIP = request.headers.get('cf-connecting-ip');
  if (clientIP) headers.set('x-fieldmapper-client-ip', clientIP);
  headers.set('x-forwarded-host', publicURL.host);
  headers.set('x-forwarded-proto', 'https');
  headers.set('x-fieldmapper-origin-secret', env.PAGES_ORIGIN_SECRET);
  let upstream;
  try {
    upstream = await fetchOrigin(target.href, {
      method: request.method, headers, body: request.body, redirect: 'manual', cache: 'no-store'
    });
  } catch {
    return unavailable(502);
  }
  const response = new Response(upstream.body, upstream);
  response.headers.set('cache-control', 'private, no-store');
  response.headers.set('cdn-cache-control', 'no-store');
  response.headers.set('cloudflare-cdn-cache-control', 'no-store');
  response.headers.delete('x-fieldmapper-origin-secret');
  // Preserve external OAuth and QR destinations and surface redirects to the browser.
  const location = response.headers.get('location');
  if (location) {
    let dest;
    try { dest = new URL(location, publicURL); } catch { return unavailable(502); }
    if (dest.origin === target.origin) {
      dest.host = publicURL.host;
      response.headers.set('location', dest.href);
    }
  }
  return response;
}

export default { fetch: (request, env) => relay(request, env) };
