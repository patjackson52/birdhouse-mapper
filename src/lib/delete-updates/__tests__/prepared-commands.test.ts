import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deletePreparedUpdate, undoPreparedUpdate } from '../prepared-commands';
const origin = 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
let network: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('location', { origin }); vi.stubEnv('NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE', 'false');
  network = vi.fn(); vi.stubGlobal('fetch', network);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe('prepared page JSON commands', () => {
  it('uses same-origin no-store JSON without Next action headers or Flight parsing', async () => {
    const deleted = { undoToken: 'opaque-undo', expiresAtMs: Date.now() + 13000, deletedAt: new Date().toISOString() };
    network.mockResolvedValueOnce(Response.json(deleted));
    network.mockResolvedValueOnce(Response.json({ success: true }));
    expect(await deletePreparedUpdate('update-id', 'actor-id')).toEqual(deleted);
    expect(await undoPreparedUpdate({ updateId: 'update-id', expectedActorId: 'actor-id', undoToken: 'opaque-undo' })).toEqual({ success: true });
    expect(network.mock.calls.map(call => call[0])).toEqual(['/api/item-updates/delete', '/api/item-updates/undo']);
    expect(network.mock.calls[0][1]).toEqual({ method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ updateId: 'update-id', expectedActorId: 'actor-id' }) });
    expect(JSON.parse(network.mock.calls[1][1].body)).toEqual({ updateId: 'update-id', expectedActorId: 'actor-id', undoToken: 'opaque-undo' });
    expect(network.mock.calls.every(call => !('next-action' in call[1].headers))).toBe(true);
  });
  it('returns a structured transport error without retrying an uncertain mutation', async () => {
    network.mockRejectedValue(Error('network unavailable'));
    expect(await deletePreparedUpdate('update-id', 'actor-id')).toEqual({ error: 'network_error' });
    expect(network).toHaveBeenCalledTimes(1);
  });
  it('preserves actor errors and rejects HTML, malformed or failed success responses', async () => {
    network.mockResolvedValueOnce(Response.json({ error: 'account_changed' }, { status: 403 }));
    network.mockResolvedValueOnce(new Response('Flight/HTML', { headers: { 'content-type': 'text/html' } }));
    network.mockResolvedValueOnce(Response.json({ undoToken: 'missing-expiry' }));
    network.mockResolvedValueOnce(Response.json({ success: true }, { status: 500 }));
    expect(await deletePreparedUpdate('update', 'actor')).toEqual({ error: 'account_changed' });
    expect(await deletePreparedUpdate('update', 'actor')).toEqual({ error: 'invalid_response' });
    expect(await deletePreparedUpdate('update', 'actor')).toEqual({ error: 'invalid_response' });
    expect(await undoPreparedUpdate({ updateId: 'update', expectedActorId: 'actor', undoToken: 'token' })).toEqual({ error: 'command_failed' });
    expect(network).toHaveBeenCalledTimes(4);
  });
  it('does not issue commands outside the exact admitted native origin', async () => {
    vi.stubGlobal('location', { origin: 'https://unrelated.example' });
    expect(await deletePreparedUpdate('update', 'actor')).toEqual({ error: 'unsupported_origin' });
    expect(network).not.toHaveBeenCalled();
  });
});
