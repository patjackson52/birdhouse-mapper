import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import type { PublicAccount } from '@/lib/public-cache/account';
import { EMPTY_PERMISSIONS } from '@/lib/permissions/model';
import { AuthActions } from '../AuthActions';

let prepared = false;
let account: PublicAccount | null = null;
vi.mock('@/lib/public-cache/client', () => ({ usePublicCache: () => ({ prepared }) }));
vi.mock('@/lib/public-cache/account', () => ({ usePublicAccount: () => account }));

let authChangeCallback: ((event: string, session: { user?: { email: string } } | null) => void) | null = null;
const mockGetUser = vi.fn();
const mockUnsubscribe = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: mockGetUser,
      onAuthStateChange: (_event: string, cb: typeof authChangeCallback) => {
        authChangeCallback = cb;
        return { data: { subscription: { unsubscribe: mockUnsubscribe } } };
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => Promise.resolve({ count: 0, error: null }),
        }),
      }),
    }),
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

describe('AuthActions', () => {
  beforeEach(() => {
    prepared = false; account = null;
    authChangeCallback = null;
    mockGetUser.mockReset();
    mockUnsubscribe.mockReset();
  });

  it('shows original account controls after independent verification without its own auth check', async () => {
    prepared = true;
    account = { user: null, actorKey: null, permissions: EMPTY_PERMISSIONS, userBaseRole: 'public', canDeleteAnyUpdate: false,
      loading: true, isCurrentActor: async () => true };
    const rendered = render(<section><p>Prepared public map</p><AuthActions /></section>);
    expect(screen.getByText('Prepared public map')).toBeVisible();
    expect(screen.queryByLabelText('User menu')).not.toBeInTheDocument();
    expect(mockGetUser).not.toHaveBeenCalled();
    account = { ...account, user: { id: 'actor-a', email: 'a@example.test' }, actorKey: 'scope:actor-a:credential', loading: false };
    rendered.rerender(<section><p>Prepared public map</p><AuthActions /></section>);
    await act(() => Promise.resolve());
    expect(screen.getByLabelText('User menu')).toBeVisible();
    expect(screen.getByLabelText('Notifications')).toHaveAttribute('href', '/account/notifications');
    expect(screen.getByLabelText('Admin settings')).toHaveAttribute('href', '/org');
    expect(screen.getByText('Prepared public map')).toBeVisible();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('renders nothing when not authenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const { container } = render(<AuthActions />);
    await act(() => Promise.resolve());
    expect(container.innerHTML).toBe('');
  });

  it('renders admin link and avatar when authenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { email: 'admin@test.com' } } });
    render(<AuthActions />);
    await act(() => Promise.resolve());
    expect(screen.getByLabelText('Admin settings')).toBeDefined();
    expect(screen.getByLabelText('User menu')).toBeDefined();
  });

  it('admin link points to /org', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { email: 'admin@test.com' } } });
    render(<AuthActions />);
    await act(() => Promise.resolve());
    const link = screen.getByLabelText('Admin settings');
    expect(link.getAttribute('href')).toBe('/org');
  });

  it('applies linkColor to admin icon', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { email: 'admin@test.com' } } });
    render(<AuthActions linkColor="#ff0000" />);
    await act(() => Promise.resolve());
    const link = screen.getByLabelText('Admin settings');
    expect(link.style.color).toBe('rgb(255, 0, 0)');
  });

  it('unsubscribes on unmount', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });
    const { unmount } = render(<AuthActions />);
    await act(() => Promise.resolve());
    unmount();
    expect(mockUnsubscribe).toHaveBeenCalled();
  });
});
