import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getEditorPuckData, getPuckPreview } from '../puck-preview';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  service: vi.fn(),
}));
vi.mock('@/lib/auth/require-org', () => ({
  isAuthFailure: (result: object) => 'error' in result,
  requireOrgAdmin: mocks.requireAdmin,
}));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.service }));

const draft = { puck_pages_draft: { '/': { text: 'Private copy' } } };
const scopedAdmin = { orgId: 'org-1', tenant: { propertyId: 'site-1' } };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdmin.mockResolvedValue(scopedAdmin);
  mocks.service.mockImplementation(() => ({
    from: (table: string) => {
      expect(table).toBe('properties');
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          filters[column] = value;
          return query;
        },
        single: () => ({ data: filters.id === 'site-1' && filters.org_id === 'org-1' ? draft : null }),
      };
      return query;
    },
  }));
});

describe('public Puck preview', () => {
  it('only loads editor data for an explicit preview request with a property', async () => {
    expect(await getPuckPreview(false, 'site-1')).toBeNull();
    expect(await getPuckPreview(true, null)).toBeNull();
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
  });

  it.each(['Not authenticated', 'Admin access required'])('returns no draft when denied: %s', async (error) => {
    mocks.requireAdmin.mockResolvedValue({ error });
    expect(await getPuckPreview(true, 'site-1')).toBeNull();
    expect(mocks.service).not.toHaveBeenCalled();
  });

  it('returns only the draft from the authorized property and organization', async () => {
    expect(await getPuckPreview(true, 'site-1')).toEqual(draft);
    expect(await getPuckPreview(true, 'site-2')).toBeNull();
    mocks.requireAdmin.mockResolvedValue({ ...scopedAdmin, orgId: 'org-2' });
    expect(await getPuckPreview(true, 'site-1')).toBeNull();
  });

  it('resolves a property-less domain through the current organization', async () => {
    const scope = vi.fn(() => ({ single: () => ({ data: { default_property_id: 'site-1' } }) }));
    mocks.requireAdmin.mockResolvedValue({
      orgId: 'org-1', tenant: { propertyId: null },
      supabase: { from: () => ({ select: () => ({ eq: scope }) }) },
    });
    expect(await getEditorPuckData()).toEqual({ data: draft });
    expect(scope).toHaveBeenCalledWith('id', 'org-1');
  });
});
