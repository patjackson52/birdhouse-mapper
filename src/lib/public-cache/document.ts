/** Prepared documents contain public content only. Captures/offline consumers
 * remain anonymous; the edge may explicitly serve that content to cookie-bearing
 * public browsing requests while account authority loads independently. */
import type { SiteConfig } from '../config/types';
const routes = new Set(['/', '/map', '/about', '/list']);
const reserved = new Set(['api', 'admin', 'account', 'manage', 'org', 'platform', 'setup', 'login', 'signin', 'signup',
  'onboard', 'p', 'items', 'invite', 'species', 'knowledge', 'go', 'offline', 'public', '_edge', '_next', 'map', 'about', 'list',
  'google-photos-picker', 'session-expired']);
function configuredRoute(path: string): boolean {
  return /^\/[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63}){0,4}$/.test(path) && !reserved.has(path.split('/')[1]);
}
export function originalDocumentRoutes(config: SiteConfig): string[] {
  const paths = ['/', '/map', '/list', ...(config.aboutPageEnabled ? ['/about'] : []),
    ...Object.keys(config.puckPages ?? {}).filter(configuredRoute)];
  const result = Array.from(new Set(paths));
  if (result.length > 24) throw Error('Too many public documents');
  return result;
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const stateHeaders = [
  'authorization', 'cookie', 'next-action', 'rsc', 'next-router-state-tree',
  'next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch',
  'next-url', 'purpose', 'sec-purpose', 'x-nextjs-data', 'x-fieldmapper-public-render',
  'range', 'if-range', 'if-match', 'if-unmodified-since',
];
const previewCookie = /(?:^|;)\s*__(?:prerender_bypass|next_preview_data)\s*=/;

export function preparedDocumentRoute(request: Request, options: {
  publishedPaths?: readonly string[];
  allowSetupMarker?: boolean;
  publicBrowsing?: boolean;
} = {}): string | null {
  const url = new URL(request.url);
  const published = options.publishedPaths?.includes(url.pathname) && configuredRoute(url.pathname);
  if (!['GET', 'HEAD'].includes(request.method) || !(routes.has(url.pathname) || published) ||
      previewCookie.test(request.headers.get('cookie') ?? '') ||
      stateHeaders.some(name => request.headers.has(name) && !(name === 'cookie' &&
        (options.publicBrowsing || options.allowSetupMarker && request.headers.get(name) === 'setup_done=true')))) return null;
  const destination = request.headers.get('sec-fetch-dest');
  if (destination && destination !== 'document') return null;
  if (!request.headers.get('accept')?.split(',').some(value =>
    /^text\/html(?:\s*;|\s*$)/i.test(value.trim()))) return null;
  if (url.search) {
    const entries = Array.from(url.searchParams.entries());
    if (!['/','/map'].includes(url.pathname) || entries.length !== 1 || entries[0][0] !== 'item' ||
        !uuid.test(entries[0][1])) return null;
  }
  return url.pathname;
}

export type OriginalDocument = {
  protocol: 1;
  route: string;
  revision: string;
  build: string;
  html: string;
  bytes: number;
  sha256: string;
};

/** Capture has explicit provenance; it is never a read-through cache of visitors.
 * The caller must validate its same-revision public render ticket separately. */
export async function captureOriginalDocument(
  response: Response,
  provenance: { route: string; revision: string; build: string; publishedPaths?: readonly string[] },
): Promise<OriginalDocument> {
  if (!(routes.has(provenance.route) || provenance.publishedPaths?.includes(provenance.route) && configuredRoute(provenance.route)) ||
      !/^[1-9][0-9]{0,17}$/.test(provenance.revision) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(provenance.build)) throw Error('Invalid document provenance');
  if (response.status !== 200 || response.redirected ||
      !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
      response.headers.has('set-cookie') || response.headers.has('location')) {
    await response.body?.cancel();
    throw Error('Render is not a complete anonymous document');
  }
  const advertised = response.headers.get('content-length');
  const limit = 2_000_000;
  if (advertised !== null && (!/^\d+$/.test(advertised) || Number(advertised) > limit)) {
    await response.body?.cancel();
    throw Error('Document exceeds bound');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty document');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error('Document exceeds bound');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  const html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  if (!/^<!doctype html>/i.test(html.trimStart()) || !/<\/html>\s*$/i.test(html) ||
      !html.includes('self.__next_f.push') || !html.includes('/_next/static/')) {
    throw Error('Incomplete Next document');
  }
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('');
  // The HTML is kept byte-for-byte; no substitute markup or injected UI.
  return { protocol: 1, route: provenance.route, revision: provenance.revision, build: provenance.build, html, bytes: size, sha256 };
}
