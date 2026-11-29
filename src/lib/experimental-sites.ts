/** Exact isolated deployments only; production keeps its established behavior. */
const sites = {
  'https://fairbanks-eagle-performance.patjackson52.workers.dev':
    'sb-fairbanks-compat-perf-89400879355-auth-token',
  'https://fairbanks-eagle-update-cache.patjackson52.workers.dev':
    'sb-fairbanks-compat-cache-89400879355-auth-token',
} as const;

export function experimentalCookieName(origin: string): string | null {
  return Object.hasOwn(sites, origin) ? sites[origin as keyof typeof sites] : null;
}

export function isExperimentalOrigin(origin: string): boolean {
  return experimentalCookieName(origin) !== null;
}
