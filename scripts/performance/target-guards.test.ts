import { describe, expect, it } from 'vitest';
import { assertBrowserScope, assertProviderScope, assertResolvedUpdateBranch, blockedHostPatterns,
  UPDATE_CACHE_ORIGIN, UPDATE_CACHE_BRANCH } from './target-guards';
const browser = { target: 'update-cache', origin: UPDATE_CACHE_ORIGIN, series: 'update-cache-baseline',
  minCU: 0.25, maxCU: 2, projectionVersion: 'deduplicated' };
const provider = { target: 'update-cache', project: 'birdhouse-mapper', region: 'us-east1',
  neonProject: 'cool-butterfly-16015424', neonBranchName: UPDATE_CACHE_BRANCH,
  web: { service: 'fairbanks-cache', revision: 'fairbanks-cache-00001-test' },
  api: { service: 'fairbanks-compat-cache', revision: 'fairbanks-compat-cache-00001-test' } };
describe('new measurement target boundaries', () => {
  it('accepts only the anonymous fixed read-through baseline on its own origin', () => {
    expect(() => assertBrowserScope(browser, 'landing')).not.toThrow();
    expect(() => assertBrowserScope(browser, 'direct-map')).not.toThrow();
    for (const patch of [{ origin: 'https://fairbanks-eagle-performance.patjackson52.workers.dev' },
      { series: 'update-cache-final' }, { minCU: 1 }, { cookies: [] }, { memberText: 'fixture' }, { qrPath: '/go/test' }])
      expect(() => assertBrowserScope({ ...browser, ...patch }, 'landing')).toThrow();
    expect(() => assertBrowserScope(browser, 'protected')).toThrow();
    expect(() => assertBrowserScope({ ...browser, target: 'experiment' }, 'landing')).toThrow();
  });
  it('blocks previous environments while preserving old target block lists', () => {
    expect(blockedHostPatterns('production')).toEqual([]);
    expect(blockedHostPatterns('migration')).toEqual(['fairbankseagle.org', '*.fairbankseagle.org', '*.supabase.co', '*.vercel.app']);
    expect(blockedHostPatterns('experiment')).not.toContain('fairbanks-eagle-performance.patjackson52.workers.dev');
    const next = blockedHostPatterns('update-cache');
    expect(next).toContain('fairbanks-eagle-performance.patjackson52.workers.dev');
    expect(next).toContain('*fairbanks-compat-perf-*.run.app');
    expect(next).toContain('*fairbanks-stage-*.run.app');
    expect(next).not.toContain(new URL(UPDATE_CACHE_ORIGIN).hostname);
    expect(() => blockedHostPatterns('update-cache', ['bad/host'])).toThrow();
  });
  it('admits final only with the actual authoritative criterion and private property pin', () => {
    const final={...browser,series:'update-cache-final',publicCriterion:'current-fields-v1',expectedProperty:'11111111-1111-4111-8111-111111111111'};
    expect(()=>assertBrowserScope(final,'direct-map')).not.toThrow();
    expect(()=>assertBrowserScope({...final,publicCriterion:'version-badge'},'direct-map')).toThrow();
    expect(()=>assertBrowserScope({...final,expectedProperty:''},'direct-map')).toThrow();
    expect(()=>assertBrowserScope({...final,series:'update-cache-baseline'},'direct-map')).toThrow();
  });
  it('rejects an original provider resource before any control-plane access', () => {
    expect(() => assertProviderScope(provider)).not.toThrow();
    expect(() => assertProviderScope({ ...provider, web: { service: 'fairbanks-perf', revision: 'fairbanks-perf-00004-test' } })).toThrow();
    expect(() => assertProviderScope({ ...provider, neonBranchName: 'fairbanks-perf-20261127' })).toThrow();
    expect(() => assertProviderScope({ ...provider, region: 'us-west1' })).toThrow();
  });
  it('requires independently resolved branch ID and name, including wrapped CLI responses', () => {
    expect(() => assertResolvedUpdateBranch({ branch: { id: 'br-synthetic', name: UPDATE_CACHE_BRANCH } }, 'br-synthetic')).not.toThrow();
    expect(() => assertResolvedUpdateBranch([{ id: 'br-synthetic', name: UPDATE_CACHE_BRANCH }], 'br-synthetic')).not.toThrow();
    expect(() => assertResolvedUpdateBranch({ id: 'br-old', name: UPDATE_CACHE_BRANCH }, 'br-synthetic')).toThrow();
    expect(() => assertResolvedUpdateBranch({ id: 'br-synthetic', name: 'fairbanks-perf-20261127' }, 'br-synthetic')).toThrow();
    expect(() => assertResolvedUpdateBranch([], 'br-synthetic')).toThrow();
  });
});
