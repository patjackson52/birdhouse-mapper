// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const actions = vi.hoisted(() => ({ remove: vi.fn(), undo: vi.fn() }));
vi.mock('@/app/items/[itemId]/updates/actions', () => ({ softDeleteUpdate: actions.remove, undoDeleteUpdate: actions.undo }));
import { POST as remove } from '@/app/api/item-updates/delete/route';
import { POST as undo } from '@/app/api/item-updates/undo/route';
const host = 'www.fairbankseagle.org', actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', update = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const body = { updateId: update, expectedActorId: actor };
function request(kind = 'delete', value: unknown = body, extras: Record<string, string> = {}, query = '') {
  return new Request('https://' + host + '/api/item-updates/' + kind + query, { method: 'POST',
    headers: { host, origin: 'https://' + host, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...extras }, body: JSON.stringify(value) });
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true'); vi.stubEnv('FAIRBANKS_STAGING_HOST', host);
  vi.stubEnv('PUBLIC_HOSTS', host);
  actions.remove.mockResolvedValue({ undoToken: 'signed.token', expiresAtMs: 123, deletedAt: '2026-12-01T00:00:00Z' });
  actions.undo.mockResolvedValue({ success: true });
});
afterEach(() => vi.unstubAllEnvs());
it('returns private JSON commands with the exact expected actor and no Flight', async () => {
  const response = await remove(request());
  expect(response.status).toBe(200); expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.has('x-action-redirect')).toBe(false);
  expect(await response.json()).toEqual({ undoToken: 'signed.token', expiresAtMs: 123, deletedAt: '2026-12-01T00:00:00Z' });
  expect(actions.remove).toHaveBeenCalledExactlyOnceWith(update, actor);
  const args = { ...body, undoToken: 'signed.token' };
  expect(await (await undo(request('undo', args))).json()).toEqual({ success: true });
  expect(actions.undo).toHaveBeenCalledExactlyOnceWith(args);
});
it.each([
  [{ origin: 'https://other.example' }, '', 403], [{ origin: '' }, '', 403],
  [{ host: 'other.example' }, '', 403],
  [{ 'sec-fetch-site': 'cross-site' }, '', 403], [{ 'content-type': 'text/plain' }, '', 400],
  [{ rsc: '1' }, '', 400], [{ 'next-action': 'fixture' }, '', 400], [{ accept: 'text/x-component' }, '', 400],
  [{}, '?', 400], [{}, '?x=1', 400],
])('rejects foreign origin and stateful/non-JSON variants before authorization', async (headers, query, status) => {
  expect((await remove(request('delete', body, headers, query))).status).toBe(status);
  expect(actions.remove).not.toHaveBeenCalled();
});
it('uses the ingress-validated public host when Next supplies a loopback URL', async () => {
  const response = await remove(new Request('http://127.0.0.1:3081/api/item-updates/delete', {
    method: 'POST', headers: { host, origin: 'https://' + host, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  expect(response.status).toBe(200); expect(actions.remove).toHaveBeenCalledExactlyOnceWith(update, actor);
});
it.each([{}, { ...body, expectedActorId: 'invalid' }, { ...body, updateId: null }, { ...body, undoToken: 'extra' }, null, []])(
  'rejects malformed or expanded delete bodies before authorization', async value => {
    expect((await remove(request('delete', value))).status).toBe(400); expect(actions.remove).not.toHaveBeenCalled();
  });
it('bounds bodies and undo capabilities before invoking server code', async () => {
  expect((await remove(request('delete', { ...body, padding: 'x'.repeat(512) }))).status).toBe(413);
  expect((await undo(request('undo', { ...body, undoToken: 'x'.repeat(4097) }))).status).toBe(400);
  expect((await undo(request('undo', { ...body, undoToken: '../?secret' }))).status).toBe(400);
  expect(actions.remove).not.toHaveBeenCalled(); expect(actions.undo).not.toHaveBeenCalled();
});
it('admits only the configured native host and never an ordinary Vercel deployment', async () => {
  vi.stubEnv('FAIRBANKS_STAGING_HOST', 'fairbanks-eagle-update-cache.patjackson52.workers.dev');
  expect((await remove(request())).status).toBe(403);
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'false'); expect((await remove(request())).status).toBe(404);
  expect(actions.remove).not.toHaveBeenCalled();
});
it('preserves authorization failures, conceals internal errors and never retries commands', async () => {
  actions.remove.mockResolvedValueOnce({ error: 'account_changed' });
  expect((await remove(request())).status).toBe(409);
  actions.undo.mockResolvedValueOnce({ error: 'gone' });
  expect((await undo(request('undo', { ...body, undoToken: 'signed.token' }))).status).toBe(410);
  actions.remove.mockRejectedValueOnce(Error('private backend diagnostic'));
  const response = await remove(request()); expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'unavailable' }); expect(actions.remove).toHaveBeenCalledTimes(2);
});
