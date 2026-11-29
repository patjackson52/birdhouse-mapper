/** Shared transport only: no framework, credentials or runtime-specific imports. */
export interface NativeArtifact {
  hash: string;
  type: string;
  bytes: number;
}
export interface NativeDocument {
  protocol: 1;
  route: string;
  revision: string;
  build: string;
  html: string;
  bytes: number;
  sha256: string;
}
export interface NativePublication<View = unknown> {
  protocol: 1;
  revision: string;
  property: string;
  build: string;
  view: View;
  documents: NativeDocument[];
  assets: Array<NativeArtifact & { path: string }>;
  media: NativeArtifact[];
  appManifest: unknown;
  timings: Record<string, number>;
}
export interface NativeGeometry {
  id: string;
  geojson: unknown;
}
export interface NativePreparation<View = unknown> {
  native: NativePublication<View>;
  geometry: NativeGeometry[];
  legacyGeometry: Array<NativeGeometry & { name: string; color: string; opacity: number; visible_default: boolean }>;
}
export const artifactHash = /^[a-f0-9]{64}$/;
export const artifactTypes = new Set([
  'application/javascript', 'text/css', 'font/woff2', 'font/woff', 'font/ttf',
  'image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif', 'image/svg+xml', 'image/x-icon',
]);
export const rasterTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif']);
export function canonicalPublic(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalPublic).join(',') + ']';
  const object = value as Record<string, unknown>;
  return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonicalPublic(object[key])).join(',') + '}';
}
export async function publicDigest(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('');
}
/** Canonicalizes encoded build path segments without allowing traversal or maps. */
export function nativeStaticPath(input: string): string | null {
  if (!input.startsWith('/_next/static/') || input.length > 1200 || /[?#\\\x00-\x1f]/.test(input)) return null;
  try {
    const segments = input.split('/');
    const decoded = segments.slice(1).map(decodeURIComponent);
    if (decoded.some(part => !part || part === '.' || part === '..' || /[/\\\x00-\x1f]/.test(part))) return null;
    if (!/\.(?:js|css|woff2?|ttf|png|jpe?g|webp|avif|gif|svg|ico)$/.test(decoded[decoded.length - 1])) return null;
    return '/' + decoded.map(encodeURIComponent).join('/');
  } catch { return null; }
}
export function artifactTypeForPath(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase();
  const types: Record<string, string> = { js: 'application/javascript', css: 'text/css', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', svg: 'image/svg+xml', ico: 'image/x-icon' };
  return ext ? types[ext] ?? null : null;
}
