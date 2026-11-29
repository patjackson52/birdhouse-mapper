import { timingSafeEqual } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import sharp from 'sharp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function boundedBody(response: Response, max: number) {
  if (!response.ok || !response.body) throw new Error('Unavailable image');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks);
      size += value.byteLength;
      if (size > max) throw new Error('Image exceeds bound');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
}

/** One event-driven publication operation, never a scheduled warm-up. */
export async function POST(request: Request) {
  const headers = { 'Cache-Control':'private, no-store' };
  const secret = process.env.PUBLIC_EDGE_FENCE_SECRET;
  const supplied = request.headers.get('x-public-publisher') || '';
  if (process.env.FAIRBANKS_PUBLIC_EDGE_ENABLED !== 'true' || !secret ||
      secret.length < 32 || Buffer.byteLength(supplied) !== Buffer.byteLength(secret) ||
      !timingSafeEqual(Buffer.from(secret),Buffer.from(supplied))) {
    return new Response(null,{status:404,headers});
  }
  const origin = 'https://' + process.env.FAIRBANKS_STAGING_HOST;
  const api = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const production = origin === 'https://www.fairbankseagle.org' &&
    api === 'https://fairbanks-compat-production-89400879355.us-east1.run.app';
  if (!production && (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin) ||
      !/^https:\/\/fairbanks-compat-(?:perf|cache)-[a-z0-9.-]+\.run\.app$/.test(api))) {
    return new Response(null,{status:503,headers});
  }
  const counts = { stored:0, skipped:0, failed:0 };
  try {
    const sql = neon(process.env.PUBLIC_EDGE_ENCODER_DATABASE_URL!,
      { fetchOptions:{ signal:AbortSignal.timeout(10000),cache:'no-store' } });
    const rows = await sql`SELECT edge.public_snapshot() AS snapshot`;
    const snapshot: unknown = rows[0]?.snapshot;
    if (!snapshot || typeof snapshot !== 'object' || !('media' in snapshot) ||
        !Array.isArray(snapshot.media) || snapshot.media.length > 100) throw new Error('No manifest');
    for (const candidate of snapshot.media) {
      if (!candidate || typeof candidate !== 'object' || !('id' in candidate) ||
          typeof candidate.id !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.id)) continue;
      const id = candidate.id;
      try {
        const cached = await fetch(origin + '/_edge/media/' + id,
          { method:'HEAD',headers:{authorization:'Bearer '+secret,'user-agent':'Fairbanks-Publication/1.0'},cache:'no-store',signal:AbortSignal.timeout(10000) });
        if (cached.ok) { counts.skipped++; continue; }
        const mediaRows = await sql`SELECT edge.public_media(${id}) AS media`;
        const media: unknown = mediaRows[0]?.media;
        if (!media || typeof media !== 'object' || !('bucket' in media) || !('path' in media) ||
            !['landing-assets','vault-public'].includes(String(media.bucket)) ||
            typeof media.path !== 'string' || media.path.length > 1024 ||
            media.path.split('/').some(p => !p || p === '.' || p === '..') ||
            /[\x00-\x1f\\?#]/.test(media.path)) throw new Error('No eligible object');
        const target = api + '/storage/v1/object/public/' + media.bucket + '/' +
          media.path.split('/').map(encodeURIComponent).join('/');
        const response = await fetch(target,{cache:'no-store',redirect:'error',
          headers:{apikey:process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!},
          signal:AbortSignal.timeout(30000)});
        const raw = await boundedBody(response,10 * 1024 * 1024);
        let encoded: Buffer | undefined;
        for (const [width,quality] of [[1280,66],[1024,58],[800,50]] as const) {
          encoded = await sharp(raw,{limitInputPixels:40_000_000}).rotate()
            .resize({width,withoutEnlargement:true}).webp({quality}).toBuffer();
          if (encoded.length <= 96 * 1024) break;
        }
        if (!encoded || encoded.length > 96 * 1024) throw new Error('Encoded asset exceeds bound');
        const uploaded = await fetch(origin + '/_edge/media/' + id,{method:'POST',
          headers:{authorization:'Bearer '+secret,'content-type':'image/webp','user-agent':'Fairbanks-Publication/1.0'},
          body:new Uint8Array(encoded),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
        if (uploaded.status !== 204) throw new Error('Publication changed');
        counts.stored++;
      } catch { counts.failed++; }
    }
    return Response.json(counts,{headers});
  } catch { return new Response(null,{status:503,headers}); }
}
