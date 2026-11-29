import assert from 'node:assert/strict';
import { test } from 'node:test';
import handler, { runCleanup } from './index.mts';

const env = {
  PUBLIC_HOST: 'www.fairbankseagle.org',
  CLOUD_RUN_ORIGIN: 'https://fairbanks-production-89400879355.us-east1.run.app',
  PAGES_ORIGIN_SECRET: 'test-origin-'.padEnd(40, 'x'),
  CRON_SECRET: 'test-cron-'.padEnd(40, 'x'),
};

test('only the scheduled job sends both credentials to the fixed production route', async () => {
  let requests = 0;
  await runCleanup(env, async (url, options) => {
    requests++;
    assert.equal(url, env.CLOUD_RUN_ORIGIN + '/api/cron/cleanup-temp-accounts');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, 'Bearer ' + env.CRON_SECRET);
    assert.equal(options.headers['x-fieldmapper-origin-secret'], env.PAGES_ORIGIN_SECRET);
    assert.equal(options.headers['x-forwarded-host'], env.PUBLIC_HOST);
    assert.equal(options.headers['x-forwarded-proto'], 'https');
    return new Response('{"message":"Cleanup complete."}');
  });
  assert.equal(requests, 1);
  assert.equal(handler.fetch().status, 404);
});

test('missing credentials or a different host cannot cause a network request', async () => {
  for (const bad of [
    { CRON_SECRET: undefined },
    { PAGES_ORIGIN_SECRET: '' },
    { PUBLIC_HOST: 'example.com' },
    { CLOUD_RUN_ORIGIN: 'https://example.com' },
  ]) {
    await assert.rejects(runCleanup({ ...env, ...bad }, () => {
      throw new Error('Unexpected network request');
    }), /not configured/);
  }
});

test('upstream failures fail the scheduled job without exposing response content', async () => {
  for (const status of [302, 401, 403, 500, 503]) {
    await assert.rejects(runCleanup(env, async () => new Response('private diagnostic', { status })),
      new RegExp(`^Error: Production cleanup failed \\(HTTP ${status}\\)$`));
  }
});

test('transport errors propagate instead of reporting a successful cleanup', async () => {
  await assert.rejects(runCleanup(env, async () => { throw new Error('Network unavailable'); }),
    /Network unavailable/);
});
