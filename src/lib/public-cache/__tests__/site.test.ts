// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { nativeApiForHost, nativeBrowserHost, nativeServerOrigin, productionCacheHost, cacheExperimentHost } from '../site';
import { experimentalCookieName } from '@/lib/experimental-sites';

afterEach(() => vi.unstubAllEnvs());

it('keeps the Vercel build on its existing authentication and offline behavior', () => {
  vi.stubEnv('NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE', '');
  expect(experimentalCookieName('https://' + productionCacheHost)).toBeNull();
  expect(nativeBrowserHost()).toBe(cacheExperimentHost);
});

it('binds the production build to its own origin and authentication cookie', () => {
  vi.stubEnv('NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE', 'true');
  vi.stubEnv('FAIRBANKS_STAGING_HOST', productionCacheHost);
  expect(nativeBrowserHost()).toBe(productionCacheHost);
  expect(nativeServerOrigin()).toBe('https://' + productionCacheHost);
  expect(experimentalCookieName(nativeServerOrigin())).toBe('sb-fairbanks-compat-production-89400879355-auth-token');
  expect(nativeApiForHost(productionCacheHost)).toBe('https://fairbanks-compat-production-89400879355.us-east1.run.app');
  expect(experimentalCookieName('https://fairbankseagle.org')).toBeNull();
  expect(experimentalCookieName('https://www.fairbankseagle.org.evil.example')).toBeNull();
});

it('rejects arbitrary credential-bearing publication destinations', () => {
  vi.stubEnv('FAIRBANKS_STAGING_HOST', 'untrusted.example');
  expect(() => nativeServerOrigin()).toThrow('Unapproved');
  expect(nativeApiForHost('untrusted.example')).toBeNull();
});
