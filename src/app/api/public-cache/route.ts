import { timingSafeEqual } from 'node:crypto';
import { prepareNativePublication } from '@/lib/public-cache/publisher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Infrastructure publication operation; accepts no business mutation or input. */
export async function POST(request: Request) {
  const headers = { 'cache-control': 'private, no-store' };
  const secret = process.env.PUBLIC_EDGE_FENCE_SECRET, supplied = request.headers.get('x-public-publisher') ?? '';
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' || !secret || secret.length < 32 ||
      Buffer.byteLength(secret) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)) ||
      new URL(request.url).search || request.headers.has('cookie') || request.headers.has('authorization') || request.body !== null) return new Response(null, { status: 404, headers });
  try {
    const prepared = await prepareNativePublication();
    const body = JSON.stringify(prepared);
    if (Buffer.byteLength(body) > 12_000_000) throw Error('Native publication exceeds bound');
    return new Response(body, { headers: { ...headers, 'content-type': 'application/json' } });
  } catch { return new Response(null, { status: 503, headers }); }
}
