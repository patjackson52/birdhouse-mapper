// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const prepare = vi.hoisted(() => vi.fn());
vi.mock('../publisher', () => ({ prepareNativePublication: prepare }));
import { POST } from '@/app/api/public-cache/route';
afterEach(() => { vi.unstubAllEnvs(); prepare.mockReset(); });
it('accepts a framed empty POST and rejects nonempty, stateful or unauthorized publication requests', async () => {
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true'); vi.stubEnv('PUBLIC_EDGE_FENCE_SECRET', 'F'.repeat(40));
  prepare.mockResolvedValue({ native: { protocol: 1 } });
  const headers = { 'x-public-publisher': 'F'.repeat(40), 'content-length': '0' };
  const req = new Request('https://fixture.invalid/api/public-cache', { method: 'POST', body: '', headers });
  expect(req.body).not.toBe(null); expect((await POST(req)).status).toBe(200); expect(prepare).toHaveBeenCalledTimes(1);
  for (const request of [
    new Request(req.url, { method: 'POST', body: 'x', headers: { 'x-public-publisher': 'F'.repeat(40) } }),
    new Request(req.url, { method: 'POST', headers: { ...headers, cookie: 'private=fixture' } }),
    new Request(req.url, { method: 'POST', headers: { 'x-public-publisher': 'wrong' } }),
  ]) expect((await POST(request)).status).toBe(404);
  expect(prepare).toHaveBeenCalledTimes(1);
});
