import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  org: { default_property_id: '00000000-0000-0000-0000-000000000001' },
  restricted: false,
  from: vi.fn(),
  orgEq: vi.fn(),
  propertyEq: vi.fn(),
  build: vi.fn(() => ({ name: 'scoped configuration' })),
}));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: state.from }) }));
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));
vi.mock('@/lib/public-cache/render-context', () => ({ getPublicRenderContext: () => null }));
vi.mock('@/lib/public-cache/live-access', () => ({ originalUiLiveAccess: async () => ({ restricted: state.restricted }) }));
vi.mock('../types', async (original) => ({ ...await original<object>(), buildSiteConfig: state.build }));

import { getConfig } from '../server';
import { DEFAULT_CONFIG } from '../defaults';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true');
  vi.stubEnv('FAIRBANKS_STAGING_HOST', 'www.fairbankseagle.org');
  vi.stubEnv('PUBLIC_READINESS_PROPERTY_ID', '00000000-0000-0000-0000-000000000001');
  state.org = { default_property_id: '00000000-0000-0000-0000-000000000001' };
  state.restricted = false;
  state.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      limit: () => query,
      eq: table === 'orgs' ? state.orgEq : state.propertyEq,
      is: () => query,
      abortSignal: () => query,
      single: async () => ({ data: table === 'orgs' ? state.org : { id: state.org.default_property_id }, error: null }),
    };
    query.eq.mockReturnValue(query);
    return query;
  });
});
afterEach(() => vi.unstubAllEnvs());

it('binds native live configuration to the authorized organization and property', async () => {
  expect(await getConfig()).toEqual({ name: 'scoped configuration' });
  expect(state.orgEq).toHaveBeenCalledWith('id', 'ddfc4974-49e1-4c13-b535-c39364560709');
  expect(state.propertyEq).toHaveBeenCalledWith('id', '00000000-0000-0000-0000-000000000001');
  expect(state.propertyEq).toHaveBeenCalledWith('org_id', 'ddfc4974-49e1-4c13-b535-c39364560709');
});

it('fails before service-reading a different default property after authorization', async () => {
  state.org = { default_property_id: '00000000-0000-0000-0000-000000000002' };
  await expect(getConfig()).rejects.toThrow('Public default property changed');
  expect(state.from).not.toHaveBeenCalledWith('properties');
  expect(state.build).not.toHaveBeenCalled();
});

it('returns neutral configuration when live authorization is restricted or scope is missing', async () => {
  state.restricted = true;
  expect(await getConfig()).toEqual(DEFAULT_CONFIG);
  state.restricted = false;
  vi.stubEnv('PUBLIC_READINESS_PROPERTY_ID', '');
  expect(await getConfig()).toEqual(DEFAULT_CONFIG);
  expect(state.from).not.toHaveBeenCalled();
});
