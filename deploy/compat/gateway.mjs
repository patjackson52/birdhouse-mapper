import http from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const services = new Map([['rest', 3000], ['auth', 9999], ['storage', 5000]]);
const methods = 'GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE';
const allowedHeaders = [
  'accept', 'accept-encoding', 'accept-profile', 'apikey', 'authorization',
  'cache-control', 'content-encoding', 'content-language', 'content-profile',
  'content-type', 'if-match', 'if-modified-since', 'if-none-match',
  'prefer', 'range', 'range-unit', 'x-client-info', 'x-supabase-api-version',
  'x-upsert', 'x-metadata', 'upload-length', 'upload-offset', 'upload-metadata',
  'tus-resumable', 'upload-concat', 'upload-defer-length'
];
const digest = value => createHash('sha256').update(value).digest();
const error = (status, message) => ({status, message});
const returnsWithoutKey = (service, path, method) =>
  ['GET','HEAD'].includes(method) && (
    (service === 'auth' && ['/authorize', '/callback', '/verify'].includes(path)) ||
    (service === 'storage' && /^\/object\/(public|sign)\//.test(path))
  );

export function makeGatewayConfig(env) {
  const site = new URL(env.STAGING_SITE_URL);
  const api = new URL(env.STAGING_API_URL);
  const production = site.origin === 'https://www.fairbankseagle.org';
  if (!(production || /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(pages|workers)\.dev$/.test(site.origin)) ||
      (production && api.origin !== 'https://fairbanks-compat-production-89400879355.us-east1.run.app') ||
      !/^https:\/\/[a-z0-9.-]+\.run\.app$/.test(api.origin) ||
      env.STAGING_SITE_URL !== site.origin || env.STAGING_API_URL !== api.origin) {
    throw Error('Expected exact staging Pages and Cloud Run HTTPS origins');
  }
  const keys = ['ANON_KEY', 'SERVICE_KEY'].map((name, index) => {
    const token = env[name];
    const claims = JSON.parse(Buffer.from(token?.split('.')[1] || '', 'base64url').toString());
    if (claims.role !== ['anon', 'service_role'][index] || claims.ref !== (production ? 'fairbanks-production' : 'fairbanks-staging')) {
      throw Error('Expected distinct staging API keys');
    }
    return digest(token);
  });
  const fence = env.PUBLIC_EDGE_FENCE_URL;
  if (fence && (fence !== site.origin + '/_edge/fence' || (env.PUBLIC_EDGE_FENCE_SECRET || '').length < 32)) {
    throw Error('Expected the same isolated public edge fence');
  }
  if (env.PUBLIC_MEDIA_PUBLISH_ORIGIN && (!fence ||
      !/^https:\/\/fairbanks-(?:perf|cache|production)-[a-z0-9.-]+\.run\.app$/.test(env.PUBLIC_MEDIA_PUBLISH_ORIGIN) ||
      (env.PAGES_ORIGIN_SECRET || '').length < 32)) throw Error('Invalid publication origin');
  return {site:site.origin, api:api.origin, keys,
    fence:fence ? {url:fence,secret:env.PUBLIC_EDGE_FENCE_SECRET} : null,
    publisher:env.PUBLIC_MEDIA_PUBLISH_ORIGIN ? {
      origin:env.PUBLIC_MEDIA_PUBLISH_ORIGIN,secret:env.PAGES_ORIGIN_SECRET} : null};
}

export function needsPublicationFence(url, method) {
  // This audited RPC changes scan_count and redirect_scans only. Fencing an
  // actual QR visit would close the landing while its analytics service wakes.
  if (/^\/rest\/v1\/rpc\/(?:check_permission|get_author_cards|is_anon_update|offline_field_scope|offline_field_properties|user_active_org_ids|user_org_admin_org_ids|is_platform_admin)$/.test(url)) return false;
  if (method === 'POST' && url === '/rest/v1/rpc/log_scan') return false;
  if (/^\/storage\/v1\/object\/(?:public\/|sign\/)?vault-private(?:\/|\?|$)/.test(url)) return false;
  // OAuth callbacks/verification may create profiles even though they use GET.
  // OTP, id-token/PKCE grants and admin link generation may also create users.
  if (['GET','POST'].includes(method) && /^\/auth\/v1\/(?:callback|verify)(?:\?|$)/.test(url)) return true;
  if (!['GET','HEAD','OPTIONS'].includes(method) && /^\/auth\/v1\//.test(url)) {
    if (/^\/auth\/v1\/logout(?:\?|$)/.test(url)) return false;
    if (method === 'POST' && /^\/auth\/v1\/token(?:\?|$)/.test(url)) {
      const grants = new URLSearchParams(url.split('?')[1] || '').getAll('grant_type');
      // These two grants operate on an existing profile. Unknown/duplicate
      // parameters fail safely into the fence instead of skipping publication.
      if (grants.length === 1 && ['password','refresh_token'].includes(grants[0])) return false;
    }
    return true;
  }
  return /^\/(rest|storage)\/v1(?:\/|$)/.test(url) && (
    !['GET','HEAD','OPTIONS'].includes(method) || /^\/rest\/v1\/rpc\//.test(url));
}

async function fenceWrite(config, nonce, action) {
  const response = await fetch(config.fence.url, {method:'POST', redirect:'error',
    headers:{authorization:'Bearer ' + config.fence.secret,'user-agent':'Fairbanks-Publication/1.0',
      'x-fence-action':action,'x-fence-nonce':nonce},
    signal:AbortSignal.timeout(10000)});
  if (response.status !== 204) throw Error('Publication fence unavailable');
}

export function routeRequest(req, config) {
  const origin = req.headers.origin;
  if (origin && origin !== config.site && origin !== config.api) return error(403, 'Unapproved origin');
  if (req.headers.host !== new URL(config.api).host) return error(404, 'Unknown API host');
  const match = /^\/(rest|auth|storage)\/v1(?=\/|\?|$)([^?]*)(\?.*)?$/.exec(req.url);
  if (!match || /[\\#]/.test(req.url)) return error(404, 'Unknown endpoint');
  const [,service, suffix, query = ''] = match;
  const path = suffix || '/';
  if (req.method === 'OPTIONS') return {status:204};
  const key = req.headers.apikey;
  if (!returnsWithoutKey(service, path, req.method) &&
      (typeof key !== 'string' || !config.keys.some(value => timingSafeEqual(value, digest(key))))) {
    return error(401, 'Invalid API key');
  }
  const headers = {};
  for (const name of allowedHeaders) if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  const length = req.headers['content-length'];
  const transfer = req.headers['transfer-encoding'];
  if (transfer !== undefined) {
    if (length !== undefined) return error(400, 'Conflicting request framing');
    if (transfer.trim().toLowerCase() !== 'chunked') return error(501, 'Unsupported transfer coding');
    // Node de-chunks the incoming stream. Explicitly frame the new hop even for DELETE.
    headers['transfer-encoding'] = 'chunked';
  } else if (length !== undefined) {
    headers['content-length'] = length;
  }
  if (!headers.authorization && typeof key === 'string' && config.keys.some(value => timingSafeEqual(value, digest(key)))) {
    headers.authorization = 'Bearer ' + key;
  }
  if (service === 'auth' && req.headers.cookie) headers.cookie = req.headers.cookie;
  headers.host = new URL(config.api).host;
  headers['x-forwarded-host'] = headers.host;
  headers['x-forwarded-proto'] = 'https';
  headers['x-forwarded-prefix'] = '/' + service + '/v1';
  headers['x-forwarded-path'] = req.url.split('?')[0];
  return {port:services.get(service), path:path + query, headers};
}

export function createGateway(config) {
  return http.createServer(async (req,res) => {
    const route = routeRequest(req, config);
    // Sidecars validate the bearer token and enforce DB and object policies.
    const cors = { 'cache-control':'private, no-store', 'vary':'Origin' };
    if ([config.site,config.api].includes(req.headers.origin)) Object.assign(cors, {
      'access-control-allow-origin':req.headers.origin,
      'access-control-allow-headers':allowedHeaders.join(', '),
      'access-control-allow-methods':methods,
      'access-control-expose-headers':'content-range, range, content-location, location, preference-applied, etag, upload-offset, tus-resumable, x-publication-state, x-publication-ticket',
      'access-control-allow-credentials':'true'
    });
    if (route.status) {
      res.writeHead(route.status, cors).end(route.message);
      return;
    }
    let nonce;
    let renewal;
    if (config.fence && needsPublicationFence(req.url,req.method)) {
      nonce=randomUUID();
      try { await fenceWrite(config,nonce,'begin'); }
      catch { res.writeHead(503,cors).end('Publication temporarily unavailable'); return; }
      // Renew only during an actual upstream request, including long uploads.
      renewal=setInterval(()=>{void fenceWrite(config,nonce,'renew').catch(()=>{});},45000);
      renewal.unref();
    }
    const upstream = http.request({hostname:'127.0.0.1', port:route.port, method:req.method, path:route.path, headers:route.headers}, incoming => {
      const headers = {...incoming.headers};
      const hop = (headers.connection || '').split(',').map(k => k.trim().toLowerCase());
      for (const name of [...Object.keys(headers).filter(k => k.startsWith('access-control-')),
        ...hop, 'connection','keep-alive','transfer-encoding','upgrade','trailer']) delete headers[name];
      if(nonce){
        headers['x-publication-state']='queued';headers['x-publication-ticket']=nonce;
        // Otherwise a client/front proxy can complete on the declared byte
        // count before end() and throttle request-billed CPU during the ACK.
        delete headers['content-length'];
      }
      const acknowledge=async()=>{
        clearInterval(renewal);
        if(nonce){try {await fenceWrite(config,nonce,'end');} catch {/* durable lease/alarm recovers */}}
      };
      incoming.on('error', () => {clearInterval(renewal);res.destroy();});
      // A redirect or bodyless response can complete as soon as its headers
      // arrive. Hold those headers until the upstream operation and durable
      // end acknowledgement finish. Redirect bodies are explicitly bounded.
      const deferHeaders=nonce && (req.method==='HEAD' || incoming.statusCode===204 ||
        incoming.statusCode===304 || incoming.statusCode>=300 && incoming.statusCode<400);
      if(deferHeaders){
        const chunks=[];let bytes=0;
        incoming.on('data',chunk=>{
          bytes+=chunk.length;
          if(bytes>2_000_000){incoming.destroy(Error('Redirect response exceeds bound'));return;}
          chunks.push(chunk);
        });
        incoming.on('end',async()=>{
          await acknowledge();
          res.writeHead(incoming.statusCode,{...headers,...cors});res.end(Buffer.concat(chunks));
        });
      }else{
        res.writeHead(incoming.statusCode,{...headers,...cors});
        // Stream normal bodies byte-for-byte, but hold the terminal chunk
        // until the durable job ACK. Snapshot preparation runs independently.
        incoming.pipe(res,{end:false});
        incoming.on('end',async()=>{await acknowledge();res.end();});
      }
    });
    upstream.on('error', () => {
      clearInterval(renewal);
      if (res.headersSent) res.destroy();
      else res.writeHead(502,cors).end('Service unavailable');
    });
    req.on('error', () => upstream.destroy());
    res.on('close', () => { if (!res.writableEnded) {clearInterval(renewal);upstream.destroy();} });
    req.pipe(upstream);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createGateway(makeGatewayConfig(process.env)).listen(Number(process.env.PORT || 8080), '0.0.0.0');
}
