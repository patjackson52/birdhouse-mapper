import { isNativeServerHost } from '@/lib/public-cache/site';
import { getPublicOrigin } from '@/lib/domains/public-origin';

type DeleteInput = { updateId: string; expectedActorId: string };
type UndoInput = DeleteInput & { undoToken: string };
type Parsed<T> = { args: T; response?: never } | { response: Response; args?: never };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const headers = { 'cache-control': 'private, no-store', 'cdn-cache-control': 'no-store',
  'cloudflare-cdn-cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
export function preparedCommandJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}

/** Exact native-site JSON commands avoid Next's action Flight/root patch. The
 * ingress origin secret and these CSRF/body checks precede fresh authorization. */
export function readPreparedCommand(request: Request, kind: 'delete'): Promise<Parsed<DeleteInput>>;
export function readPreparedCommand(request: Request, kind: 'undo'): Promise<Parsed<UndoInput>>;
export async function readPreparedCommand(request: Request, kind: 'delete' | 'undo'): Promise<Parsed<UndoInput | DeleteInput>> {
  const host = process.env.FAIRBANKS_STAGING_HOST;
  const deny = (error: string, status: number) => ({ response: preparedCommandJson({ error }, status) });
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' || !isNativeServerHost(host)) return deny('not_found', 404);
  if (request.method !== 'POST') return deny('bad_request', 405);
  if (getPublicOrigin(request) !== 'https://' + host || request.headers.get('origin') !== 'https://' + host ||
      request.headers.has('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') return deny('forbidden', 403);
  if (new URL(request.url).pathname !== '/api/item-updates/' + kind || request.url.includes('?') ||
      ['rsc', 'next-action', 'next-router-prefetch', 'next-router-state-tree', 'x-middleware-prefetch'].some(key => request.headers.has(key)) ||
      request.headers.get('accept')?.includes('text/x-component') ||
      request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return deny('bad_request', 400);
  const limit = kind === 'delete' ? 512 : 8192;
  try {
    if (!request.body) return deny('bad_request', 400);
    const reader = request.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return deny('bad_request', 413); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return deny('bad_request', 400);
    const body = value as Record<string, unknown>, keys = kind === 'delete' ? ['updateId', 'expectedActorId'] : ['updateId', 'expectedActorId', 'undoToken'];
    if (Object.keys(body).length !== keys.length || Object.keys(body).some(key => !keys.includes(key)) ||
        typeof body.updateId !== 'string' || !uuid.test(body.updateId) ||
        typeof body.expectedActorId !== 'string' || !uuid.test(body.expectedActorId) ||
        kind === 'undo' && (typeof body.undoToken !== 'string' || !/^[A-Za-z0-9_.-]{1,4096}$/.test(body.undoToken))) return deny('bad_request', 400);
    return { args: body as UndoInput | DeleteInput };
  } catch { return deny('bad_request', 400); }
}

export function preparedCommandResult(result: object) {
  if (!('error' in result)) return preparedCommandJson(result);
  const codes: Record<string, number> = { unauthenticated: 401, session_expired: 401, forbidden: 403,
    account_changed: 409, gone: 410, not_found: 404 };
  const error = typeof result.error === 'string' && Object.hasOwn(codes, result.error) ? result.error : 'unavailable';
  return preparedCommandJson({ error }, codes[error] ?? 503);
}
