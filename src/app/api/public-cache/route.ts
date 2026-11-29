import { timingSafeEqual } from 'node:crypto';
import { prepareNativePublication } from '@/lib/public-cache/publisher';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function emptyBody(request: Request) {
  const length = request.headers.get('content-length');
  if (length !== null && length !== '0') return false;
  const reader = request.body?.getReader();
  if (!reader) return true;
  try {
    for (;;) { const chunk = await reader.read(); if (chunk.done) return true;
      if (chunk.value.byteLength) { await reader.cancel(); return false; } }
  } finally { reader.releaseLock(); }
}

/** Infrastructure publication operation; accepts no business mutation or input. */
export async function POST(request: Request) {
  const headers = { 'cache-control': 'private, no-store' };
  const secret = process.env.PUBLIC_EDGE_FENCE_SECRET, supplied = request.headers.get('x-public-publisher') ?? '';
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' || !secret || secret.length < 32 ||
      Buffer.byteLength(secret) !== Buffer.byteLength(supplied) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)) ||
      new URL(request.url).search || request.headers.has('cookie') || request.headers.has('authorization')) return new Response(null, { status: 404, headers });
  if (!await emptyBody(request)) return new Response(null, { status: 404, headers });
  let stage = 'starting';
  try {
    const prepared = await prepareNativePublication(value => { stage = value; });
    const body = JSON.stringify(prepared);
    if (Buffer.byteLength(body) > 12_000_000) throw Error('Native publication exceeds bound');
    return new Response(body, { headers: { ...headers, 'content-type': 'application/json' } });
  } catch (error) {
    const reasons: Record<string,string> = { 'Artifact storage failed':'artifact-storage', 'Static registration failed':'static-registration',
      'Media changed during capture':'media-changed', 'Invalid public raster':'media-format', 'Artifact source lookup failed':'media-source',
      'Public source changed during preparation':'source-changed', 'Unattested public render':'render-attestation',
      'Public render ticket expired or unused':'render-ticket', 'Stateful publisher render rejected':'render-cookie' };
    const renderStatus = error instanceof Error && /^Native render status [1-5][0-9]{2}$/.test(error.message) ? 'render-http-' + error.message.slice(-3) : null;
    return new Response(null, { status: 503, headers: { ...headers, 'x-native-stage': stage,
      'x-native-reason': renderStatus ?? (error instanceof Error ? reasons[error.message] ?? 'unavailable' : 'unavailable') } });
  }
}
