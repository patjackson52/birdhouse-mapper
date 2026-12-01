import { nativeBrowserHost } from '@/lib/public-cache/site';

type CommandError = { error: string };
type DeleteResult = { undoToken: string; expiresAtMs: number; deletedAt: string } | CommandError;
type UndoResult = { success: true } | CommandError;
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
/** Prepared documents use JSON commands so Next cannot merge a live Flight
 * tree after an auth-cookie refresh. A transport failure is never retried. */
async function post(path: string, body: Record<string, string>): Promise<Record<string, unknown>> {
  if (typeof location === 'undefined' || location.origin !== 'https://' + nativeBrowserHost()) return { error: 'unsupported_origin' };
  try {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return { error: 'invalid_response' };
    const result = object(await response.json());
    if (!result) return { error: 'invalid_response' };
    if (typeof result.error === 'string') return { error: result.error };
    return response.ok ? result : { error: 'command_failed' };
  } catch { return { error: 'network_error' }; }
}
export async function deletePreparedUpdate(updateId: string, expectedActorId: string): Promise<DeleteResult> {
  const result = await post('/api/item-updates/delete', { updateId, expectedActorId });
  if (typeof result.error === 'string') return { error: result.error };
  return typeof result.undoToken === 'string' && !!result.undoToken && typeof result.expiresAtMs === 'number' &&
    Number.isFinite(result.expiresAtMs) && typeof result.deletedAt === 'string'
    ? { undoToken: result.undoToken, expiresAtMs: result.expiresAtMs, deletedAt: result.deletedAt }
    : { error: 'invalid_response' };
}
export async function undoPreparedUpdate(args: { updateId: string; expectedActorId: string; undoToken: string }): Promise<UndoResult> {
  const result = await post('/api/item-updates/undo', args);
  if (typeof result.error === 'string') return { error: result.error };
  return result.success === true ? { success: true } : { error: 'invalid_response' };
}
