import { productionNativeCacheBuild } from '../experimental-sites';

/** Native publication has two explicit destinations. The production browser
 * capability is embedded only in the Cloudflare production build. */
export const cacheExperimentHost = 'fairbanks-eagle-update-cache.patjackson52.workers.dev';
export const productionCacheHost = 'www.fairbankseagle.org';

export function nativeBrowserHost() {
  return productionNativeCacheBuild() ? productionCacheHost : cacheExperimentHost;
}

export function isNativeServerHost(host: string | undefined): host is string {
  return host === cacheExperimentHost || host === productionCacheHost;
}

export function nativeServerOrigin() {
  const host = process.env.FAIRBANKS_STAGING_HOST ?? cacheExperimentHost;
  if (!isNativeServerHost(host)) throw Error('Unapproved publication destination');
  return 'https://' + host;
}

export function nativeApiForHost(host: string | undefined) {
  if (!isNativeServerHost(host)) return null;
  return host === productionCacheHost
    ? 'https://fairbanks-compat-production-89400879355.us-east1.run.app'
    : 'https://fairbanks-compat-cache-89400879355.us-east1.run.app';
}
