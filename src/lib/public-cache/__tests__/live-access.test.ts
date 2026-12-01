// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const propertyId = '11111111-1111-4111-8111-111111111111';
const state = vi.hoisted(() => ({
  user: null as null | { id: string }, query: vi.fn(), auth: vi.fn(), profile: vi.fn(), rpc: vi.fn(), from: vi.fn(),
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), cache: <T>(work: T) => work }));
vi.mock('@/lib/supabase/server', () => ({ createClient: () => ({
  auth: { getUser: state.auth }, rpc: state.rpc, from: state.from,
}) }));
vi.mock('../sql-reader', () => ({ createPublicSqlReader: () => state.query }));
import { originalUiLiveAccess } from '../live-access';
function enabled() {
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true');
  vi.stubEnv('FAIRBANKS_STAGING_HOST', 'fairbanks-eagle-update-cache.patjackson52.workers.dev');
  vi.stubEnv('PUBLIC_READINESS_PROPERTY_ID', propertyId);
  state.auth.mockImplementation(async () => ({ data: { user: state.user } }));
  state.from.mockReturnValue({ select: () => ({ eq: () => ({ is: () => ({ maybeSingle: state.profile }) }) }) });
  state.profile.mockResolvedValue({ data: { id: 'fixture', is_temporary: false }, error: null });
  state.rpc.mockResolvedValue({ data: null, error: null });
  state.query.mockResolvedValue([{ data: { eligible: false, openIntents: 0 } }]);
}
afterEach(() => { vi.unstubAllEnvs(); state.user = null; Object.values(state).forEach(v => { if (vi.isMockFunction(v)) v.mockReset(); }); });
it('checks fresh eligibility and open intents for anonymous live variants', async () => {
  enabled();
  state.query.mockResolvedValueOnce([{ data: { eligible: true, openIntents: 0 } }]);
  expect((await originalUiLiveAccess())?.restricted).toBe(false);
  expect((await originalUiLiveAccess())?.restricted).toBe(true);
  state.query.mockResolvedValueOnce([{ data: { eligible: true, openIntents: 1 } }]);
  expect((await originalUiLiveAccess())?.restricted).toBe(true);
  state.query.mockRejectedValueOnce(Error('Unavailable'));
  expect((await originalUiLiveAccess())?.restricted).toBe(true);
});
it('allows a freshly verified member of the fixed property, including protected live views', async () => {
  enabled(); state.user = { id: 'fixture' };
  state.rpc.mockResolvedValue({ data: { canSave: true, expiresAt: Date.now() + 60_000 }, error: null });
  expect(await originalUiLiveAccess()).toEqual({ user: state.user, restricted: false });
  expect(state.rpc).toHaveBeenCalledWith('offline_field_scope', { p_property_id: propertyId });
  expect(state.query).not.toHaveBeenCalled();
});
it('does not treat an account in another property/organization as private access', async () => {
  enabled(); state.user = { id: 'fixture' };
  state.rpc.mockResolvedValue({ data: null, error: null });
  expect(await originalUiLiveAccess()).toEqual({ user: null, restricted: true });
  state.query.mockResolvedValue([{ data: { eligible: true, openIntents: 0 } }]);
  expect(await originalUiLiveAccess()).toEqual({ user: null, restricted: false });
});
it.each([null, { id: 'fixture', is_temporary: true, session_expires_at: new Date(0).toISOString() },
  { id: 'fixture', is_temporary: true, session_expires_at: 'invalid' }])('denies private access for a deleted or expired profile: %j', async profile => {
  enabled(); state.user = { id: 'fixture' };
  state.profile.mockResolvedValue({ data: profile, error: null });
  state.rpc.mockResolvedValue({ data: { canSave: true, expiresAt: Date.now() + 60_000 }, error: null });
  expect(await originalUiLiveAccess()).toEqual({ user: null, restricted: true });
  expect(state.rpc).not.toHaveBeenCalled();
});
it('fails closed on permission errors and an absent property binding', async () => {
  enabled(); state.user = { id: 'fixture' };
  state.rpc.mockResolvedValue({ data: { canSave: true, expiresAt: Date.now() + 60_000 }, error: { message: 'Unavailable' } });
  expect((await originalUiLiveAccess())?.restricted).toBe(true);
  vi.stubEnv('PUBLIC_READINESS_PROPERTY_ID', ''); state.rpc.mockClear();
  expect((await originalUiLiveAccess())?.restricted).toBe(true);
  expect(state.rpc).not.toHaveBeenCalled();
});
it('does not activate on other deployments', async () => {
  enabled(); vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'false');
  expect(await originalUiLiveAccess()).toBeNull(); expect(state.auth).not.toHaveBeenCalled();
});
