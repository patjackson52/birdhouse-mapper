import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicAccount } from '../account';
import type { SelectedAccountDetail } from '../detail-loader';
import type { ItemWithDetails } from '@/lib/types';
import { ADMIN_PERMISSIONS } from '@/lib/permissions/model';
import { useSelectedAccountDetail } from '../selected-detail';
import { view } from './fixture';
const mocks = vi.hoisted(() => ({ load: vi.fn(), account: null as PublicAccount | null, view: null as ReturnType<typeof view> | null, online: true }));
vi.mock('../detail-loader', () => ({ loadSelectedAccountDetail: mocks.load }));
vi.mock('../client', () => ({ usePublicCache: () => ({ prepared: true, view: mocks.view }) }));
vi.mock('../account', () => ({ usePublicAccount: () => mocks.account }));
vi.mock('@/lib/offline/network', () => ({ useNetworkStatus: () => ({ isOnline: mocks.online }) }));
function base(): ItemWithDetails {
  const value = view(); return { ...value.rows.items[0], item_type: value.rows.item_types[0], updates: [], photos: [], custom_fields: [], entities: [], stats: { updatesCount: 0, speciesCount: 0, contributorsCount: 0 } };
}
function privateDetail(): SelectedAccountDetail {
  return { item: { ...base(), description: 'Authorized selected history' }, media: { paths: new Set(), readPhoto: vi.fn() }, expiresAt: Date.now() + 60000 };
}
function Probe({ item }: { item: ItemWithDetails | null }) {
  const detail = useSelectedAccountDetail(item);
  return <><p>Public map stays visible</p><p>{detail.item?.description ?? 'Public details'}</p><span data-testid="media">{String(!!detail.media)}</span></>;
}
beforeEach(() => {
  mocks.view = view(); mocks.online = true;
  mocks.account = { user: { id: 'actor-a', email: 'a@example.test' }, actorKey: 'scope:actor-a:fingerprint', permissions: ADMIN_PERMISSIONS,
    canDeleteAnyUpdate: true, userBaseRole: 'org_admin', loading: false, isCurrentActor: vi.fn(async () => true) };
  mocks.load.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe('selected item account overlay render binding', () => {
  it('keeps public content immediate while lazy history is delayed', async () => {
    let finish!: (value: SelectedAccountDetail) => void;
    mocks.load.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<Probe item={base()} />);
    expect(screen.getByText('Public details')).toBeVisible();
    expect(screen.getByText('Public map stays visible')).toBeVisible();
    await act(async () => finish(privateDetail()));
    expect(screen.getByText('Authorized selected history')).toBeVisible();
    expect(screen.getByTestId('media')).toHaveTextContent('true');
  });

  it.each(['actor', 'logout', 'item', 'revision', 'scope', 'offline'])('drops existing private content synchronously after %s changes', async change => {
    mocks.load.mockResolvedValueOnce(privateDetail());
    mocks.load.mockReturnValue(new Promise(() => {}));
    const rendered = render(<Probe item={base()} />);
    // First explicit response supplies the installed overlay, later loads stay held.
    await act(async () => Promise.resolve());
    expect(screen.getByText('Authorized selected history')).toBeVisible();
    let item: ItemWithDetails | null = base();
    if (change === 'actor') mocks.account = { ...mocks.account!, actorKey: 'scope:actor-b:new' };
    if (change === 'logout') mocks.account = null;
    if (change === 'item') item = { ...base(), id: 'different-item' };
    if (change === 'revision') mocks.view = { ...view(), revision: '43' };
    if (change === 'scope') mocks.account = { ...mocks.account!, permissions: { ...ADMIN_PERMISSIONS, items: { ...ADMIN_PERMISSIONS.items, view: false } } };
    if (change === 'offline') mocks.online = false;
    rendered.rerender(<Probe item={item} />);
    expect(screen.queryByText('Authorized selected history')).not.toBeInTheDocument();
    expect(screen.getByTestId('media')).toHaveTextContent('false');
    expect(screen.getByText('Public map stays visible')).toBeVisible();
  });

  it.each(['item', 'actor', 'logout', 'revision', 'offline'])('rejects a late former result after %s changes', async change => {
    let finish!: (value: SelectedAccountDetail) => void;
    mocks.load.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    mocks.load.mockReturnValue(new Promise(() => {}));
    const rendered = render(<Probe item={base()} />);
    if (change === 'actor') mocks.account = { ...mocks.account!, actorKey: 'scope:actor-b:new' };
    if (change === 'logout') mocks.account = null;
    if (change === 'revision') mocks.view = { ...view(), revision: '43' };
    if (change === 'offline') mocks.online = false;
    rendered.rerender(<Probe item={change === 'item' ? { ...base(), id: 'new-item' } : base()} />);
    await act(async () => finish(privateDetail()));
    expect(screen.queryByText('Authorized selected history')).not.toBeInTheDocument();
  });

  it('drops detail and media at its own fresh expiry without waiting for a focus event', async () => {
    vi.useFakeTimers();
    const detail = privateDetail(); detail.expiresAt = Date.now() + 500;
    mocks.load.mockResolvedValue(detail);
    render(<Probe item={base()} />);
    await act(async () => Promise.resolve());
    expect(screen.getByText('Authorized selected history')).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(501));
    expect(screen.queryByText('Authorized selected history')).not.toBeInTheDocument();
    expect(screen.getByTestId('media')).toHaveTextContent('false');
  });

  it('never starts private loading for an unselected or unverified public view', () => {
    mocks.account = null;
    const rendered = render(<Probe item={base()} />);
    rendered.rerender(<Probe item={null} />);
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
