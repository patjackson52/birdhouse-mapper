import { undoDeleteUpdate } from '@/app/items/[itemId]/updates/actions';
import { readPreparedCommand, preparedCommandJson, preparedCommandResult } from '@/lib/delete-updates/prepared-request';

export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const parsed = await readPreparedCommand(request, 'undo');
  if (parsed.response) return parsed.response;
  try { return preparedCommandResult(await undoDeleteUpdate(parsed.args)); }
  catch { return preparedCommandJson({ error: 'unavailable' }, 503); }
}
