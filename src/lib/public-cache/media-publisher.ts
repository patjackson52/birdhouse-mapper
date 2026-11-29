import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { NativeArtifactWriter } from './artifact-writer';
import { artifactHash, rasterTypes, type NativeArtifact } from './native-contract';
import { boundedPublicBytes } from './bounded';
import type { PublicView } from './view';
import { logoVariants, defaultLogos } from './logo-paths';
import { joinPublicWork } from './work';

export type MediaMetadata = { version: string; type: string; bytes: number; hosts: string[] };
export type MediaLookup = (bucket: string, path: string, photo: string | null) => Promise<unknown>;
const unavailable = '/public/ui/media/unavailable';
function validPath(path: string): boolean {
  return path.length > 0 && path.length <= 1024 && !/[\x00-\x1f\\?#]/.test(path) &&
    path.split('/').every(segment => !!segment && segment !== '.' && segment !== '..');
}
function metadata(value: unknown): MediaMetadata | null {
  if (value === null) return null;
  const v = value as Partial<MediaMetadata>;
  if (!v || !artifactHash.test(v.version ?? '') || !rasterTypes.has(v.type ?? '') ||
      !Number.isSafeInteger(v.bytes) || v.bytes! < 1 || v.bytes! > 10_485_760 ||
      !Array.isArray(v.hosts) || v.hosts.some(host => typeof host !== 'string' || !/^[a-z0-9.-]+$/.test(host))) throw Error('Invalid media eligibility');
  return v as MediaMetadata;
}

/** Bytes come exclusively from the isolated API after scoped metadata approval.
 * Unknown third-party URLs are never fetched by this server. The existing UI
 * may still display its explicitly published external images normally. */
export async function prepareNativeMedia(view: PublicView, api: string, lookup: MediaLookup,
  writer: NativeArtifactWriter, transport: typeof fetch = fetch): Promise<NativeArtifact[]> {
  const refs = new Map<string, NativeArtifact>(), loaded = new Map<string, Promise<string | null>>();
  const aliases = view.photoUrls;
  function store(ref: NativeArtifact): string { refs.set(ref.hash, ref); return '/public/ui/media/' + ref.hash; }
  async function media(bucket: string, path: string, photo: string | null, sourceHost?: string): Promise<string | null> {
    if (!/^[a-z0-9-]+$/.test(bucket) || bucket === 'vault-private' || !validPath(path)) return null;
    const key = bucket + '/' + path + '/' + (photo ?? '');
    let pending = loaded.get(key);
    if (!pending) {
      pending = (async () => {
        const meta = metadata(await lookup(bucket, path, photo));
        if (!meta || sourceHost && sourceHost !== new URL(api).host && !meta.hosts.includes(sourceHost)) return null;
        const existing = await writer.source(meta.version);
        if (existing) {
          if (existing.type !== meta.type || existing.bytes !== meta.bytes) throw Error('Media version mismatch');
          return store(existing);
        }
        const url = api + '/storage/v1/object/public/' + bucket + '/' + path.split('/').map(encodeURIComponent).join('/');
        const response = await transport(url, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000) });
        if ([403, 404, 410].includes(response.status)) { await response.body?.cancel(); return null; }
        if (!response.ok || response.headers.has('set-cookie')) throw Error('Public image unavailable');
        const raw = await boundedPublicBytes(response, 10_485_760);
        if (raw.length !== meta.bytes) throw Error('Media changed during capture');
        const image = await sharp(raw, { limitInputPixels: 40_000_000 }).metadata();
        const mime = image.format === 'heif' && image.compression === 'av1' ? 'image/avif' :
          image.format === 'jpg' ? 'image/jpeg' : 'image/' + image.format;
        if (!image.width || !image.height || mime !== meta.type) throw Error('Invalid public raster');
        return store(await writer.put(raw, meta.type, meta.version));
      })(); loaded.set(key, pending);
    }
    return pending;
  }
  const photos = [];
  for (let at = 0; at < view.rows.photos.length; at += 4) {
    const batch = await joinPublicWork(view.rows.photos.slice(at, at + 4).map(async photo => {
      const url = await media('vault-public', photo.storage_path, photo.id);
      if (!url) return null;
      aliases[photo.storage_path] = url; return photo;
    }));
    photos.push(...batch.filter((photo): photo is NonNullable<typeof photo> => photo !== null));
  }
  view.rows.photos = photos;
  for (const variant of logoVariants) {
    const fallback = defaultLogos[variant];
    if (!aliases[fallback]) {
      const raw = new Uint8Array(await readFile(resolve(process.cwd(), 'public' + fallback)));
      aliases[fallback] = store(await writer.put(raw, 'image/png'));
    }
    if (view.config.logoUrl) {
      const path = view.config.logoUrl + '/' + variant;
      aliases[path] = await media('vault-public', path, null) ?? aliases[fallback];
    }
  }
  async function rewriteURL(value: string): Promise<string> {
    let url: URL;
    try { url = new URL(value.replace(/&amp;/g, '&')); } catch { return value; }
    if (!url.pathname.startsWith('/storage/v1/object/')) return value;
    const match = /^\/storage\/v1\/object\/public\/([a-z0-9-]+)\/(.+)$/.exec(url.pathname);
    if (!match || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return unavailable;
    let path: string;
    try { path = match[2].split('/').map(decodeURIComponent).join('/'); } catch { return unavailable; }
    const cached = aliases[value]; if (cached) return cached;
    const mapped = await media(match[1], path, null, url.host) ?? unavailable;
    if (mapped !== unavailable) aliases[value] = mapped;
    return mapped;
  }
  async function rewrite(value: unknown): Promise<unknown> {
    if (typeof value === 'string') {
      const matches = Array.from(new Set(value.match(/https?:\/\/[^\s"'<>\\]+/g) ?? []));
      let result = value;
      for (const match of matches) result = result.split(match).join(await rewriteURL(match));
      return aliases[result] ?? result;
    }
    if (Array.isArray(value)) { const result = []; for (const entry of value) result.push(await rewrite(entry)); return result; }
    if (value && typeof value === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) result[key] = await rewrite(entry);
      return result;
    }
    return value;
  }
  view.config = await rewrite(view.config) as PublicView['config'];
  view.knowledge = await rewrite(view.knowledge) as PublicView['knowledge'];
  view.authorCards = await rewrite(view.authorCards) as PublicView['authorCards'];
  return Array.from(refs.values());
}
