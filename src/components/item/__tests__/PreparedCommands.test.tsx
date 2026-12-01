import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicAccount } from '@/lib/public-cache/account';
import type { ItemWithDetails } from '@/lib/types';
import { ADMIN_PERMISSIONS, EMPTY_PERMISSIONS } from '@/lib/permissions/model';
import { useDeleteStore } from '@/stores/deleteSlice';
import { view } from '@/lib/public-cache/__tests__/fixture';
import DetailPanel from '../DetailPanel';
import type { DeletePermission } from '@/components/delete/DeleteConfirmModal';

const mocks = vi.hoisted(() => ({ account: null as PublicAccount | null, delete: vi.fn(), undo: vi.fn(),
  legacyDelete: vi.fn(), legacyUndo: vi.fn(), database: vi.fn(), refresh: vi.fn(), track: vi.fn() }));
vi.mock('@/lib/public-cache/client', () => ({ usePublicCache: () => ({ prepared: true, view: view() }) }));
vi.mock('@/lib/public-cache/account', () => ({ usePublicAccount: () => mocks.account }));
vi.mock('@/lib/permissions/hooks', () => ({ usePermissions: () => mocks.account }));
vi.mock('@/lib/offline/db', () => ({ getOfflineDb: mocks.database }));
vi.mock('@/app/items/[itemId]/updates/actions', () => ({ softDeleteUpdate: mocks.legacyDelete, undoDeleteUpdate: mocks.legacyUndo }));
vi.mock('@/lib/delete-updates/prepared-commands', () => ({ deletePreparedUpdate: mocks.delete, undoPreparedUpdate: mocks.undo }));
vi.mock('@/lib/telemetry/track', () => ({ track: mocks.track }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => { throw Error('Prepared child must use verified account'); } }));
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'fixture' }), useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/location/provider', () => ({ useUserLocation: () => ({ position: null }) }));
vi.mock('@/lib/location/utils', () => ({ getDistanceToItem: () => null, formatDistance: () => '' }));
vi.mock('@/components/layout/LayoutRendererDispatch', () => ({ default: () => null }));
vi.mock('@/components/shared/IconPicker', () => ({ IconRenderer: () => null }));
vi.mock('@/components/ui/PhotoViewer', () => ({ default: () => null }));
vi.mock('@/components/ui/MultiSnapBottomSheet', () => ({ default: () => null }));
vi.mock('../timeline/TimelineRail', () => ({ TimelineRail: ({ updates, userRole, onDeleteUpdate }: {
  updates: { id: string; content: string | null }[]; userRole: string | null;
  onDeleteUpdate: (id: string, permission: DeletePermission) => Promise<void>;
}) => <div><span data-testid="delete-role">{userRole}</span>{updates.map(update => <p key={update.id}>{update.content}</p>)}
  <button onClick={() => void onDeleteUpdate('update-one', { kind: 'admin' })}>Delete update</button></div> }));

const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let currentActor: string | null;
function account(user = userA, key = 'actor-a'): PublicAccount {
  return { user: { id: user, email: user + '@example.test' }, actorKey: key, permissions: ADMIN_PERMISSIONS,
    userBaseRole: 'org_staff', canDeleteAnyUpdate: true, loading: false,
    isCurrentActor: async expected => expected === currentActor };
}
function item(): ItemWithDetails {
  const fixture = view();
  return { ...fixture.rows.items[0], item_type: fixture.rows.item_types[0], photos: [], custom_fields: [], entities: [],
    stats: { updatesCount: 1, speciesCount: 0, contributorsCount: 1 }, updates: [{
      id: 'update-one', item_id: fixture.rows.items[0].id, property_id: fixture.property.id, org_id: fixture.property.org_id,
      update_type_id: 'type', update_date: '2026-11-29', created_at: '2026-11-29', created_by: userA,
      content: 'Public update remains here', custom_field_values: {}, anon_name: null,
      update_type: { id: 'type', name: 'Observation', icon: '📝', is_global: true, item_type_id: null, sort_order: 0, org_id: fixture.property.org_id, min_role_create: null, min_role_edit: null, min_role_delete: null }, photos: [], species: [], fields: [], createdByProfile: null,
    }] };
}
function mount() { return render(<DetailPanel item={item()} onClose={() => {}} isAuthenticated canEditItem canAddUpdate />); }
beforeEach(() => {
  currentActor = 'actor-a'; mocks.account = account();
  mocks.database.mockReset(); mocks.database.mockImplementation(() => { throw Error('Prepared commands cannot open actor DB'); });
  mocks.delete.mockReset(); mocks.delete.mockResolvedValue({ undoToken: 'actor-bound-token', expiresAtMs: Date.now() + 8000, deletedAt: new Date().toISOString() });
  mocks.undo.mockReset(); mocks.undo.mockResolvedValue({ success: true });
  mocks.refresh.mockReset(); mocks.track.mockReset(); mocks.legacyDelete.mockReset(); mocks.legacyUndo.mockReset();
  useDeleteStore.getState().clearPrepared(); useDeleteStore.getState().clearPending();
});
afterEach(() => cleanup());

describe('prepared map inline commands', () => {
  it('deletes and undoes with fresh actor-bound actions without account DB or refresh', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' }));
    await screen.findByRole('button', { name: 'Undo' });
    expect(mocks.delete).toHaveBeenCalledWith('update-one', userA);
    expect(screen.queryByText('Public update remains here')).not.toBeInTheDocument();
    expect(useDeleteStore.getState().preparedPending?.update).toBeNull();
    expect(useDeleteStore.getState().pending).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Public update remains here');
    expect(mocks.undo).toHaveBeenCalledWith({ updateId: 'update-one', undoToken: 'actor-bound-token', expectedActorId: userA });
    expect(useDeleteStore.getState().preparedPending).toBeNull();
    expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.legacyDelete).not.toHaveBeenCalled(); expect(mocks.legacyUndo).not.toHaveBeenCalled();
  });

  it('discards a former actor delete response after an account switch', async () => {
    let finish!: (result: unknown) => void;
    mocks.delete.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const rendered = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' }));
    await waitFor(() => expect(mocks.delete).toHaveBeenCalled());
    currentActor = 'actor-b'; mocks.account = account(userB, 'actor-b');
    rendered.rerender(<DetailPanel item={item()} onClose={() => {}} />);
    await act(async () => finish({ undoToken: 'a-token', expiresAtMs: Date.now() + 8000 }));
    expect(useDeleteStore.getState().preparedPending).toBeNull();
    expect(useDeleteStore.getState().preparedHiddenUpdateIds).toEqual([]);
    expect(screen.getByText('Public update remains here')).toBeVisible();
    expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.legacyDelete).not.toHaveBeenCalled(); expect(mocks.legacyUndo).not.toHaveBeenCalled();
  });

  it('does not change the next actor undo state on a delayed former actor undo', async () => {
    let finish!: (result: unknown) => void;
    mocks.undo.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const rendered = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' })); await screen.findByRole('button', { name: 'Undo' });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' })); await waitFor(() => expect(mocks.undo).toHaveBeenCalled());
    currentActor = 'actor-b'; mocks.account = account(userB, 'actor-b');
    act(() => useDeleteStore.getState().setPreparedPending('actor-b', { updateId: 'b-update', undoToken: 'b-token', expiresAtMs: Date.now() + 8000, update: null }));
    rendered.rerender(<DetailPanel item={item()} onClose={() => {}} />);
    await act(async () => finish({ success: true }));
    expect(useDeleteStore.getState().preparedPending?.updateId).toBe('b-update');
    expect(useDeleteStore.getState().preparedActorKey).toBe('actor-b');
    expect(mocks.database).not.toHaveBeenCalled(); expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.legacyDelete).not.toHaveBeenCalled(); expect(mocks.legacyUndo).not.toHaveBeenCalled();
  });

  it('keeps a newer same-actor pending delete when an older undo resolves', async () => {
    let finish!: (result: unknown) => void;
    mocks.undo.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' })); await screen.findByRole('button', { name: 'Undo' });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' })); await waitFor(() => expect(mocks.undo).toHaveBeenCalled());
    act(() => useDeleteStore.getState().setPreparedPending('actor-a', { updateId: 'newer-update', undoToken: 'newer-token', expiresAtMs: Date.now() + 8000, update: null }));
    await act(async () => finish({ success: true }));
    expect(useDeleteStore.getState().preparedPending?.undoToken).toBe('newer-token');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(screen.getByText('Public update remains here')).toBeVisible();
  });

  it('uses property delete capability instead of an org staff label', () => {
    mocks.account = { ...account(), canDeleteAnyUpdate: false, userBaseRole: 'org_staff' };
    mount();
    expect(screen.getByTestId('delete-role')).toHaveTextContent('member');
  });

  it('does not expose author authority or send commands for a verified account without property scope', async () => {
    mocks.account = { ...account(), permissions: EMPTY_PERMISSIONS, canDeleteAnyUpdate: false };
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' }));
    await act(async () => Promise.resolve());
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(screen.getByText('Public update remains here')).toBeVisible();
  });

  it('does not send a command after credential ownership is lost', async () => {
    mount(); currentActor = null;
    fireEvent.click(screen.getByRole('button', { name: 'Delete update' }));
    await act(async () => Promise.resolve());
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(screen.getByText('Public update remains here')).toBeVisible();
  });
});
