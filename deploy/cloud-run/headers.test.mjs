import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import test from 'node:test';
import { createIngress } from './ingress.mjs';

test('ingress filters internal headers and preserves body, session and vetted client IP', async t => {
  const secret = 'x'.repeat(32);
  const host = 'fairbanks-stage.pages.dev';
  const ingress = createIngress({ secret, publicHosts: host, backendPort: 3081 });
  let forwarded;
  const upstream = new PassThrough();
  t.mock.method(http, 'request', (options, getResponse) => {
    forwarded = options;
    const response = Readable.from(['response']);
    response.statusCode = 200;
    response.headers = { 'set-cookie': ['a=b; Secure', 'c=d; HttpOnly'] };
    getResponse(response);
    return upstream;
  });
  async function send(headers) {
    const req = Readable.from(['marker']);
    Object.assign(req, { headers, url: '/admin?tab=map', method: 'POST' });
    const res = new PassThrough();
    res.writeHead = (status, headers) => { Object.assign(res, { status, headers }); return res; };
    const finished = once(res, 'finish');
    ingress.emit('request', req, res);
    await finished;
    return res;
  }
  assert.equal((await send({})).status, 403);
  const headers = {
    'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'x-fieldmapper-origin-secret': secret,
    'x-fieldmapper-client-ip': '192.0.2.11', 'x-forwarded-for': 'forged', 'x-middleware-subrequest': 'forged',
    'x-org-id': 'forged', cookie: 'session=abc', origin: 'https://' + host,
  };
  assert.equal((await send({ ...headers, 'x-forwarded-host': 'evil.invalid' })).status, 403);
  assert.equal((await send({ ...headers, 'x-fieldmapper-origin-secret': 'wrong' })).status, 403);
  assert.equal(forwarded, undefined);
  const res = await send(headers);
  assert.equal(res.status, 200);
  assert.equal(res.read().toString(), 'response');
  assert.equal(res.headers['set-cookie'].length, 2);
  assert.equal(upstream.read().toString(), 'marker');
  assert.equal(forwarded.headers.host, host);
  assert.equal(forwarded.headers.cookie, 'session=abc');
  assert.equal(forwarded.headers.origin, 'https://' + host);
  assert.equal(forwarded.path, '/admin?tab=map');
  assert.equal(forwarded.headers['x-forwarded-for'], '192.0.2.11');
  for (const name of ['x-org-id', 'x-middleware-subrequest', 'x-fieldmapper-client-ip', 'x-fieldmapper-origin-secret']) {
    assert.equal(forwarded.headers[name], undefined);
  }
});
