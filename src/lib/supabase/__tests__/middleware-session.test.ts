// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { CookieOptions } from '@supabase/ssr';
import { updateSession } from '../middleware';

const mocks = vi.hoisted(() => ({
  serverClient: vi.fn(), tenantClient: vi.fn(), resolveTenant: vi.fn(),
}));
vi.mock('@supabase/ssr', () => ({ createServerClient: mocks.serverClient }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.tenantClient }));
vi.mock('@/lib/tenant/resolve', () => ({ resolveTenant: mocks.resolveTenant }));

const origin = 'https://staging.pages.dev';
const tenant = {
  orgId: 'org-fixture', orgSlug: 'org-slug', propertyId: 'property-fixture',
  propertySlug: 'property-slug', source: 'custom_domain',
};
const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const;
type CookieUpdate = { name: string; value: string; options: CookieOptions };
type Profile = { is_temporary?: boolean; session_expires_at?: string };
let profile: Profile;
let admin: boolean;

function request(path: string) {
  return new NextRequest(origin + path, {
    headers: {host: 'staging.pages.dev', cookie: 'session=old; keep=original'},
  });
}
function query(result: unknown) {
  const builder = {
    select: () => builder, eq: () => builder, single: () => ({ data: result }),
    data: result, limit: () => builder,
  };
  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  profile = {};
  admin = true;
  mocks.resolveTenant.mockResolvedValue(tenant);
  mocks.tenantClient.mockReturnValue({
    from: (table: string) => query(table === 'orgs' ? { setup_complete: true } : null),
  });
  mocks.serverClient.mockImplementation((_url, _key, options: {
    cookies: { setAll: (updates: CookieUpdate[]) => void }
  }) => ({
    auth: {
      getUser: async () => {
        options.cookies.setAll([{ name: 'session', value: 'fresh', options: cookieOptions }]);
        return { data: { user: { id: 'user-fixture' } } };
      },
      signOut: async () => {
        options.cookies.setAll([{ name: 'session', value: '', options: { ...cookieOptions, maxAge: 0 } }]);
      },
    },
    from: (table: string) => query(table === 'users' ? profile : admin ? [{ id: 'membership' }] : []),
  }));
});

describe('session refresh during middleware routing', () => {
  it('keeps tenant, setup and preview state on the first navigation with refreshed request cookies', async () => {
    const response = await updateSession(request('/org/members?preview=true'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-org-id')).toBe(tenant.orgId);
    expect(response.headers.get('x-org-slug')).toBe(tenant.orgSlug);
    expect(response.headers.get('x-property-id')).toBe(tenant.propertyId);
    expect(response.headers.get('x-property-slug')).toBe(tenant.propertySlug);
    expect(response.headers.get('x-tenant-source')).toBe(tenant.source);
    expect(response.headers.get('x-is-admin-route')).toBe('true');
    expect(response.headers.get('x-preview')).toBe('true');
    const downstreamCookie = response.headers.get('x-middleware-request-cookie');
    expect(downstreamCookie).toContain('session=fresh');
    expect(downstreamCookie).toContain('keep=original');
    expect(downstreamCookie).not.toContain('session=old');
    expect(response.cookies.get('session')).toMatchObject({ value: 'fresh', ...cookieOptions });
    expect(response.cookies.get('setup_done')).toMatchObject({ value: 'true', httpOnly: true });
    expect(Number(response.cookies.get('x-tenant-source')?.expires)).toBe(0);
  });

  it('retains the refresh when redirecting to the canonical property route', async () => {
    const response = await updateSession(request('/manage'));
    expect(response.status).toBe(308);
    expect(response.headers.get('location')).toBe(origin + '/p/property-slug');
    expect(response.cookies.get('session')).toMatchObject({ value: 'fresh', ...cookieOptions });
    expect(response.headers.has('x-middleware-request-cookie')).toBe(false);
    expect(response.headers.has('x-org-id')).toBe(false);
  });

  it('sets the original host cookie on a cross-origin platform redirect without forwarding request headers', async () => {
    mocks.resolveTenant.mockResolvedValue({ source: 'platform' });
    mocks.tenantClient.mockReturnValue({
      from: () => query({ orgs: { slug: 'org', custom_domains: [{ domain: 'tenant.example', is_primary: true }] } }),
    });
    const response = await updateSession(request('/'));
    expect(response.headers.get('location')).toBe('https://tenant.example/manage');
    const cookie = response.cookies.get('session');
    expect(cookie).toMatchObject({ value: 'fresh', ...cookieOptions });
    expect(cookie?.domain).toBeUndefined();
    expect(response.headers.has('cookie')).toBe(false);
    expect(response.headers.has('x-middleware-override-headers')).toBe(false);
    expect(response.headers.has('x-middleware-request-cookie')).toBe(false);
  });

  it('keeps the non-admin denial after refreshing the session', async () => {
    admin = false;
    const response = await updateSession(request('/org/members'));
    expect(response.headers.get('location')).toBe(origin + '/manage');
    expect(response.cookies.get('session')?.value).toBe('fresh');
  });

  it('carries sign-out through the expired temporary user redirect', async () => {
    profile = { is_temporary: true, session_expires_at: '2000-01-01T00:00:00Z' };
    const response = await updateSession(request('/org/members'));
    expect(response.headers.get('location')).toBe(origin + '/session-expired');
    expect(response.cookies.get('session')).toMatchObject({ value: '', maxAge: 0 });
    expect(response.cookies.get('setup_done')?.value).toBe('true');
  });
});
