/** Exact migration deployments. Production requires its explicit build flag. */
declare const process: { env: { NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE?: string } };
const sites = {
  'https://fairbanks-eagle-performance.patjackson52.workers.dev':
    'sb-fairbanks-compat-perf-89400879355-auth-token',
  'https://fairbanks-eagle-update-cache.patjackson52.workers.dev':
    'sb-fairbanks-compat-cache-89400879355-auth-token',
} as const;

export function experimentalCookieName(origin: string): string | null {
  if (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE === 'true' && origin === 'https://www.fairbankseagle.org') return 'sb-fairbanks-compat-production-89400879355-auth-token';
  return Object.hasOwn(sites, origin) ? sites[origin as keyof typeof sites] : null;
}

export function isExperimentalOrigin(origin: string): boolean {
  return experimentalCookieName(origin) !== null;
}
