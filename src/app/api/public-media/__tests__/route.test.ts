// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const query = vi.hoisted(() => vi.fn(async () => [{ snapshot: { media: [] } }]));
vi.mock('@neondatabase/serverless', () => ({ neon: () => query }));
import { POST } from '../route';

const secret = 'synthetic-publication-credential-'.repeat(2);
beforeEach(() => {
  vi.stubEnv('FAIRBANKS_PUBLIC_EDGE_ENABLED','true');
  vi.stubEnv('PUBLIC_EDGE_FENCE_SECRET',secret);
  vi.stubEnv('FAIRBANKS_STAGING_HOST','www.fairbankseagle.org');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://fairbanks-compat-production-89400879355.us-east1.run.app');
});
afterEach(() => { vi.unstubAllEnvs(); query.mockClear(); });
const request = (credential = secret) => new Request('https://www.fairbankseagle.org/api/public-media', {
  method:'POST',headers:{'x-public-publisher':credential},
});

it('permits the exact production host/API pair to reach the authorized public encoder', async () => {
  expect((await POST(request())).status).toBe(200);
  expect(query).toHaveBeenCalledOnce();
});
it('retains the existing B encoder', async () => {
  vi.stubEnv('FAIRBANKS_STAGING_HOST','fairbanks-eagle-update-cache.patjackson52.workers.dev');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL','https://fairbanks-compat-cache-89400879355.us-east1.run.app');
  expect((await POST(request())).status).toBe(200);
});
it.each(['https://fairbanks-compat-cache-89400879355.us-east1.run.app','https://untrusted.example'])('rejects a production host paired with %s', async api => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',api);
  expect((await POST(request())).status).toBe(503);
  expect(query).not.toHaveBeenCalled();
});
it('rejects an uncredentialed encoder request before accessing SQL', async () => {
  expect((await POST(request('untrusted'))).status).toBe(404);
  expect(query).not.toHaveBeenCalled();
});
