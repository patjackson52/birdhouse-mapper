import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicAccountProvider, usePublicAccount } from '../account';
import { useDeleteStore } from '@/stores/deleteSlice';
import { org, property, view } from './fixture';

const mocks = vi.hoisted(() => ({ identity: vi.fn(), create: vi.fn(), getUser: vi.fn(), getSession: vi.fn(), from: vi.fn(), rpc: vi.fn(),
  callback: null as null | ((event: string) => void), unsubscribe: vi.fn() }));
vi.mock('@/lib/offline/account-identity', () => ({ currentOfflineIdentity: mocks.identity }));
vi.mock('@/lib/supabase/client', () => ({ createClient: mocks.create }));
const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let identity: { subject: string; fingerprint: string } | null;
let frames: Map<number, FrameRequestCallback>, frameId: number;
let filters: { table: string; field: string; value: unknown }[];
let profile: { is_platform_admin: boolean; deleted_at: string | null; is_temporary: boolean; session_expires_at: string | null };
let fieldScope: unknown;
let grants: unknown[];
let grantReject: boolean;
let grantError: { message: string } | null;
let rights: Record<string, boolean>;
let membership: () => Promise<{ data: unknown; error: null }>;
const hint = (subject = userA, fingerprint = 'credential-a') => ({ subject, fingerprint });
function Probe() {
  const account = usePublicAccount();
  return <><p>Public content is already visible</p><p data-testid="actor">{account?.user?.id ?? 'public'}</p>
    <p data-testid="role">{account?.userBaseRole}</p><p data-testid="edit">{String(account?.permissions.items.edit_any)}</p>
    <p data-testid="delete-any">{String(account?.canDeleteAnyUpdate)}</p><p data-testid="loading">{String(account?.loading)}</p></>;
}
function mount() { return render(<PublicAccountProvider prepared view={view()}><Probe /></PublicAccountProvider>); }
async function paint() {
  await act(async () => {
    for (let i = 0; i < 2; i++) { const ready = Array.from(frames.values()); frames.clear(); ready.forEach(callback => callback(i)); await Promise.resolve(); }
  });
}
beforeEach(() => {
  frames = new Map(); frameId = 0; filters = []; identity = hint();
  mocks.callback = null; mocks.identity.mockReset(); mocks.identity.mockImplementation(async () => identity);
  mocks.getUser.mockReset(); mocks.getUser.mockResolvedValue({ data: { user: { id: userA, email: 'a@example.test' } }, error: null });
  profile = { is_platform_admin: false, deleted_at: null, is_temporary: false, session_expires_at: null };
  rights = {}; grants = []; grantError = null; grantReject = false; fieldScope = { canSave: true, expiresAt: Date.now() + 3600000 };
  mocks.getSession.mockReset(); mocks.getSession.mockImplementation(async () => ({ data: { session: { user: { id: identity?.subject }, expires_at: Math.floor(Date.now() / 1000) + 3600 } }, error: null }));
  mocks.rpc.mockReset(); mocks.rpc.mockImplementation(async (name, args) => ({ data: name === 'offline_field_scope' ? fieldScope : rights[args.p_category + '.' + args.p_action] ?? true, error: null }));
  membership = async () => ({ data: { roles: { base_role: 'org_admin', permissions: {} } }, error: null });
  mocks.from.mockReset(); mocks.from.mockImplementation((table: string) => {
    const query = { select: () => query, eq: (field: string, value: unknown) => { filters.push({ table, field, value }); return query; },
      is: (field: string, value: unknown) => { filters.push({ table, field, value }); return grantReject ? Promise.reject(Error('network unavailable')) : Promise.resolve({ data: grants, error: grantError }); },
      maybeSingle: () => table === 'users' ? Promise.resolve({ data: profile, error: null }) : membership() };
    return query;
  });
  mocks.create.mockReset(); mocks.create.mockReturnValue({ auth: { getUser: mocks.getUser, getSession: mocks.getSession,
    onAuthStateChange: (callback: (event: string) => void) => { mocks.callback = callback; return { data: { subscription: { unsubscribe: mocks.unsubscribe } } }; } }, from: mocks.from, rpc: mocks.rpc });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { const id = ++frameId; frames.set(id, callback); return id; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  useDeleteStore.getState().clearPrepared();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('nonblocking public account controls', () => {
  it('paints public content before starting a delayed fresh account check', async () => {
    let finish!: (value: unknown) => void;
    mocks.getUser.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    mount();
    expect(screen.getByText('Public content is already visible')).toBeVisible();
    expect(mocks.create).not.toHaveBeenCalled();
    await paint();
    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(screen.getByText('Public content is already visible')).toBeVisible();
    await act(async () => finish({ data: { user: { id: userA, email: 'a@example.test' } }, error: null }));
    await screen.findByText(userA);
    expect(screen.getByTestId('edit')).toHaveTextContent('true');
    expect(filters).toContainEqual({ table: 'org_memberships', field: 'org_id', value: org });
    expect(filters).toContainEqual({ table: 'org_memberships', field: 'user_id', value: userA });
    expect(mocks.rpc).toHaveBeenCalledWith('check_permission', { p_user_id: userA, p_property_id: property, p_category: 'items', p_action: 'edit_any' });
    expect(mocks.rpc).toHaveBeenCalledWith('offline_field_scope', { p_property_id: property });
    expect(mocks.rpc).toHaveBeenCalledTimes(15);
    expect(mocks.rpc.mock.calls.every(call => call.length === 2)).toBe(true);
  });

  it('never starts Supabase for absent, unrelated or malformed session hints', async () => {
    identity = null; document.cookie = 'unrelated=present';
    mount(); await paint();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(screen.getByTestId('loading')).toHaveTextContent('false');
    document.cookie = 'unrelated=; Max-Age=0';
  });

  it('does not accept a different authenticated user than the cookie identity', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: userB } }, error: null });
    mount(); await paint();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not apply a delayed former-account result after a switch', async () => {
    let finishA!: (value: unknown) => void;
    mocks.getUser.mockReturnValueOnce(new Promise(resolve => { finishA = resolve; }));
    mount(); await paint();
    identity = hint(userB, 'credential-b');
    mocks.getUser.mockResolvedValue({ data: { user: { id: userB, email: 'b@example.test' } }, error: null });
    act(() => window.dispatchEvent(new Event('storage'))); await paint();
    await screen.findByText(userB);
    await act(async () => finishA({ data: { user: { id: userA, email: 'a@example.test' } }, error: null }));
    expect(screen.getByTestId('actor')).toHaveTextContent(userB);
    expect(screen.queryByText(userA)).not.toBeInTheDocument();
  });

  it('parks same-actor undo during focus validation, then discards it on logout', async () => {
    mount(); await paint(); await screen.findByText(userA);
    const key = org + ':' + property + ':' + userA + ':credential-a';
    useDeleteStore.getState().setPreparedPending(key, { updateId: 'update', undoToken: 'token', expiresAtMs: Date.now() + 8000, update: null });
    let finish!: (value: { data: unknown; error: null }) => void;
    membership = () => new Promise(resolve => { finish = resolve; });
    act(() => window.dispatchEvent(new Event('focus'))); await paint();
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(useDeleteStore.getState().preparedPending?.updateId).toBe('update');
    await act(async () => finish({ data: { roles: { base_role: 'org_admin' } }, error: null }));
    await screen.findByText(userA);
    expect(useDeleteStore.getState().preparedPending?.updateId).toBe('update');
    identity = null;
    act(() => window.dispatchEvent(new Event('storage'))); await paint();
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(useDeleteStore.getState().preparedPending).toBeNull();
  });

  it('uses exact property permissions over an org editor role', async () => {
    membership = async () => ({ data: { roles: { base_role: 'org_staff' } }, error: null });
    rights = Object.fromEntries(['items.create', 'items.edit_any', 'items.edit_assigned', 'items.delete',
      'updates.create', 'updates.edit_own', 'updates.edit_any', 'updates.delete', 'updates.delete_any',
      'attachments.upload', 'attachments.delete_own', 'attachments.delete_any'].map(key => [key, false]));
    mount(); await paint(); await screen.findByText(userA);
    expect(screen.getByTestId('edit')).toHaveTextContent('false');
    expect(screen.getByTestId('delete-any')).toHaveTextContent('false');
    expect(screen.getByTestId('role')).toHaveTextContent('viewer');
  });

  it('supports property membership or temporary-grant rights without org membership', async () => {
    membership = async () => ({ data: null, error: null });
    mount(); await paint(); await screen.findByText(userA);
    expect(screen.getByTestId('edit')).toHaveTextContent('true');
    expect(screen.getByTestId('delete-any')).toHaveTextContent('true');
    expect(screen.getByTestId('role')).toHaveTextContent('org_staff');
  });

  it.each([null, { canSave: false, expiresAt: 9999999999999 }, { canSave: true, expiresAt: '9999999999999' }, { canSave: true, expiresAt: 0 }])(
    'keeps a verified avatar without property rights for unavailable or foreign scope %j', async scope => {
      fieldScope = scope;
      mount(); await paint(); await screen.findByText(userA);
      expect(screen.getByTestId('edit')).toHaveTextContent('false');
      expect(screen.getByTestId('delete-any')).toHaveTextContent('false');
      expect(screen.getByTestId('role')).toHaveTextContent('public');
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
      expect(mocks.rpc).toHaveBeenCalledWith('offline_field_scope', { p_property_id: property });
    });

  it('suppresses mixed foreign-org grant rights despite a valid target scope', async () => {
    grants = [{ org_id: org, status: 'active', valid_from: new Date(Date.now() - 1000).toISOString(), valid_until: new Date(Date.now() + 10000).toISOString() },
      { org_id: 'foreign-org', status: 'active', valid_from: new Date(Date.now() - 1000).toISOString(), valid_until: new Date(Date.now() + 10000).toISOString() }];
    mount(); await paint(); await screen.findByText(userA);
    expect(screen.getByTestId('edit')).toHaveTextContent('false');
    expect(screen.getByTestId('delete-any')).toHaveTextContent('false');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(filters).toContainEqual({ table: 'temporary_access_grants', field: 'user_id', value: userA });
    expect(filters).toContainEqual({ table: 'temporary_access_grants', field: 'property_id', value: null });
  });

  it.each([false, true])('suppresses prepared rights if own-grant verification is unavailable (rejection=%s)', async reject => {
    grantError = { message: 'unavailable' }; grantReject = reject;
    mount(); await paint(); await screen.findByText(userA);
    expect(screen.getByTestId('edit')).toHaveTextContent('false');
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('invalidates scoped grant controls at their own expiry while retaining verified identity', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      fieldScope = { canSave: true, expiresAt: Date.now() + 2000 };
      mount(); await paint();
      expect(screen.getByTestId('edit')).toHaveTextContent('true');
      await act(async () => vi.advanceTimersByTimeAsync(2001));
      expect(screen.getByTestId('actor')).toHaveTextContent('public');
      await paint();
      expect(screen.getByTestId('actor')).toHaveTextContent(userA);
      expect(screen.getByTestId('edit')).toHaveTextContent('false');
      expect(screen.getByTestId('delete-any')).toHaveTextContent('false');
      expect(screen.getByText('Public content is already visible')).toBeVisible();
    } finally { vi.useRealTimers(); }
  });

  it.each(['missing', 'deleted', 'expired', 'invalid-expiry'])('rejects a %s application profile', async kind => {
    if (kind === 'deleted') profile.deleted_at = new Date().toISOString();
    if (kind === 'expired' || kind === 'invalid-expiry') {
      profile.is_temporary = true;
      profile.session_expires_at = kind === 'expired' ? new Date(Date.now() - 1).toISOString() : 'invalid';
    }
    if (kind === 'missing') mocks.from.mockImplementation(() => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }) };
      return query;
    });
    mount(); await paint();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('expires temporary controls while the tab remains focused', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      profile.is_temporary = true; profile.session_expires_at = new Date(Date.now() + 2000).toISOString();
      mount(); await paint();
      expect(screen.getByTestId('actor')).toHaveTextContent(userA);
      await act(async () => vi.advanceTimersByTimeAsync(2001));
      expect(screen.getByTestId('actor')).toHaveTextContent('public');
      await paint();
      expect(screen.getByTestId('edit')).toHaveTextContent('false');
    } finally { vi.useRealTimers(); }
  });

  it('refreshes verification at access-token expiry without blocking public content', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      mocks.getSession.mockResolvedValueOnce({ data: { session: { user: { id: userA }, expires_at: Math.floor(Date.now() / 1000) + 2 } }, error: null });
      mount(); await paint();
      expect(screen.getByTestId('actor')).toHaveTextContent(userA);
      await act(async () => vi.advanceTimersByTimeAsync(2001));
      expect(screen.getByTestId('actor')).toHaveTextContent('public');
      expect(screen.getByText('Public content is already visible')).toBeVisible();
      await paint();
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('actor')).toHaveTextContent(userA);
    } finally { vi.useRealTimers(); }
  });

  it('revalidates an expired credential after refresh without navigation', async () => {
    mocks.getUser.mockImplementationOnce(async () => { identity = hint(userA, 'renewed-credential'); return { data: { user: { id: userA } }, error: null }; });
    mount(); await paint();
    await waitFor(() => expect(frames.size).toBeGreaterThan(0));
    await paint(); await screen.findByText(userA);
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Public content is already visible')).toBeVisible();
  });

  it('fails closed without cached permissions when fresh verification is unavailable', async () => {
    mocks.getUser.mockRejectedValue(Error('offline'));
    localStorage.setItem('cached_user_permissions', JSON.stringify({ isAdmin: true }));
    mount(); await paint();
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(screen.getByTestId('actor')).toHaveTextContent('public');
    expect(screen.getByTestId('edit')).toHaveTextContent('false');
    expect(screen.getByText('Public content is already visible')).toBeVisible();
    localStorage.removeItem('cached_user_permissions');
  });
});
