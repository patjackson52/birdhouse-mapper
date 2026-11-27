import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relay } from './site/_worker.js';

const host = 'fairbanks-eagle-staging.pages.dev';
const origin = 'https://fairbanks-123.run.app';
const env = { PUBLIC_HOSTS: host, CLOUD_RUN_ORIGIN: origin, PAGES_ORIGIN_SECRET: 'x'.repeat(32) };

test('authenticated action goes only to configured origin, with original host and body', async () => {
  const req = new Request(`https://${host}//example.com/edit?a=1`, {
    method: 'POST', body: 'change', headers: {
      'cf-connecting-ip': '192.0.2.20', 'x-fieldmapper-client-ip': 'forged', 'next-action': 'action123', origin: `https://${host}`, cookie: 'session=test',
      'x-org-id': 'forged', 'x-forwarded-host': 'other.example',
      'x-middleware-subrequest': 'invalid', 'x-fieldmapper-origin-secret': 'untrusted'
    }
  });
  const result = await relay(req, env, async (url, init) => {
    assert.equal(url, origin + '//example.com/edit?a=1');
    assert.equal(init.method, 'POST');
    assert.equal(await new Response(init.body).text(), 'change');
    assert.equal(init.headers.get('x-fieldmapper-client-ip'), '192.0.2.20');
    assert.equal(init.headers.get('next-action'), 'action123');
    assert.equal(init.headers.get('origin'), 'https://' + host);
    assert.equal(init.headers.get('x-forwarded-host'), host);
    assert.equal(init.headers.get('x-fieldmapper-origin-secret'), env.PAGES_ORIGIN_SECRET);
    assert.equal(init.headers.get('cookie'), 'session=test');
    assert.equal(init.headers.get('x-org-id'), null);
    assert.equal(init.headers.get('x-middleware-subrequest'), null);
    assert.equal(init.redirect, 'manual');
    assert.equal(init.cache, 'no-store');
    return new Response(null, {status: 303, headers: [
      ['location', origin + '/done'], ['set-cookie', 'a=one; HttpOnly'], ['set-cookie', 'b=two; Secure']
    ]});
  });
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), 'https://' + host + '/done');
  assert.deepEqual(result.headers.getSetCookie(), ['a=one; HttpOnly', 'b=two; Secure']);
  assert.match(result.headers.get('cache-control'), /no-store/);
});

test('unapproved hosts or invalid config never send requests', async () => {
  let calls = 0;
  const mock = () => { calls++; throw Error(); };
  for (const [url, config, status] of [
    ['https://other.example/', env, 404], ['http://' + host, env, 404],
    ['https://' + host, {...env, CLOUD_RUN_ORIGIN:'https://other.example'}, 503],
    ['https://' + host, {...env, PAGES_ORIGIN_SECRET:''}, 503]
  ]) {
    assert.equal((await relay(new Request(url), config, mock)).status, status);
  }
  assert.equal(calls, 0);
});

test('external redirects pass back to browser; errors are non-cacheable', async () => {
  const req = new Request('https://' + host);
  const location = 'https://accounts.google.com/o/oauth2/auth';
  const response = await relay(req, env, async () => Response.redirect(location, 302));
  assert.equal(response.headers.get('location'), location);
  assert.equal(response.status, 302);
  const failed = await relay(req, env, async () => { throw Error('upstream unavailable'); });
  assert.equal(failed.status, 502);
  assert.match(failed.headers.get('cache-control'), /no-store/);
});
