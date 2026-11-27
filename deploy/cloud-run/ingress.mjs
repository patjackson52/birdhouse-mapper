import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { isIP } from 'node:net';

const digest = value => createHash('sha256').update(value).digest();
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'proxy-connection'];

function stripHopHeaders(headers) {
  const names = (headers.connection || '').split(',').map(name => name.trim().toLowerCase());
  for (const name of [...names, ...hopHeaders]) delete headers[name];
}

// The origin is reachable through Cloud Run's public endpoint. Only requests
// from the configured Pages project may enter Next or influence tenant routing.
export function createIngress({ secret, publicHosts, backendPort }) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32)
    throw new Error('PAGES_ORIGIN_SECRET must have at least 32 bytes');
  const hosts = new Set((publicHosts || '').split(',').map(s => s.trim().toLowerCase()));
  for (const host of hosts) {
    if (!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]+$/.test(host))
      throw new Error('PUBLIC_HOSTS must list exact public DNS hostnames');
  }
  const expected = digest(secret);
  return http.createServer((req, res) => {
    const host = req.headers['x-forwarded-host'];
    const credential = req.headers['x-fieldmapper-origin-secret'];
    if (typeof credential !== 'string' || !timingSafeEqual(expected, digest(credential)) ||
        !hosts.has(host) || req.headers['x-forwarded-proto'] !== 'https') {
      res.writeHead(403, { 'cache-control': 'no-store' }).end();
      return;
    }
    const headers = { ...req.headers };
    stripHopHeaders(headers);
    for (const name of Object.keys(headers)) {
      if (name === 'forwarded' || name.startsWith('x-fieldmapper-') ||
          name.startsWith('x-forwarded-') || name.startsWith('x-middleware-') ||
          name.startsWith('x-invoke-') || name.startsWith('x-now-') ||
          name.startsWith('x-matched-') || name.startsWith('x-tenant-') ||
          name.startsWith('x-org-') || name.startsWith('x-property-') ||
          name === 'x-preview' || name === 'x-is-admin-route') delete headers[name];
    }
    const clientIP = req.headers['x-fieldmapper-client-ip'];
    if (typeof clientIP === 'string' && isIP(clientIP)) headers['x-forwarded-for'] = clientIP;
    Object.assign(headers, { host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'x-forwarded-port': '443' });
    const upstream = http.request({ hostname: '127.0.0.1', port: backendPort, path: req.url, method: req.method, headers }, response => {
      const responseHeaders = { ...response.headers };
      stripHopHeaders(responseHeaders);
      res.writeHead(response.statusCode, responseHeaders);
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'cache-control': 'no-store' });
      res.end();
    });
    res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  });
}
