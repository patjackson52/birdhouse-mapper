import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createIngress } from './ingress.mjs';

test('only Pages can forward tenant traffic to Next', async t => {
  const secret = 's'.repeat(48);
  const host = 'staging.pages.dev';
  const input = { secret, publicHosts: host, backendPort: 1 };
  assert.throws(() => createIngress({ ...input, publicHosts: '*' }));
  assert.throws(() => createIngress({ ...input, secret: '' }));
  let forwarded = 0;
  const backend = createServer(async (req, res) => {
    forwarded++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader('set-cookie', ['a=1; HttpOnly', 'b=2; Secure']);
    res.end(JSON.stringify({ headers: req.headers, path: req.url, body: Buffer.concat(chunks).toString() }));
  });
  const listen = async server => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return server.address().port;
  };
  const backendPort = await listen(backend);
  const port = await listen(createIngress({ ...input, backendPort }));
  const url = `http://127.0.0.1:${port}/admin?tab=map`;
  const headers = { 'x-fieldmapper-origin-secret': secret, 'x-forwarded-host': host, 'x-forwarded-proto': 'https' };
  for (const altered of [
    {}, { ...headers, 'x-fieldmapper-origin-secret': 'invalid' },
    { ...headers, 'x-forwarded-host': 'untrusted.pages.dev' }, { ...headers, 'x-forwarded-proto': 'http' },
  ]) {
    assert.equal((await fetch(url, { headers: altered })).status, 403);
  }
  assert.equal(forwarded, 0);
  const response = await fetch(url, {
    method: 'POST', body: 'marker=123',
    headers: { ...headers, origin: 'https://' + host, cookie: 'sid=1', 'x-org-id': 'untrusted', 'x-fieldmapper-client-ip': '192.0.2.14', 'x-forwarded-for': 'bogus', 'x-middleware-subrequest': 'bad' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.getSetCookie().length, 2);
  const result = await response.json();
  assert.equal(result.body, 'marker=123');
  assert.equal(result.path, '/admin?tab=map');
  assert.equal(result.headers.host, host);
  assert.equal(result.headers.cookie, 'sid=1');
  assert.equal(result.headers['x-forwarded-for'], '192.0.2.14');
  assert.equal(result.headers['x-fieldmapper-client-ip'], undefined);
  assert.equal(result.headers.origin, 'https://' + host);
  assert.equal(result.headers['x-fieldmapper-origin-secret'], undefined);
  assert.equal(result.headers['x-org-id'], undefined);
  assert.equal(result.headers['x-middleware-subrequest'], undefined);
});
