import { isNativeServerHost } from './site';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { createPublicSqlReader } from './sql-reader';

/** Only live variants of isolated B reach this path. A cookie/RSC variant or
 * the shared login layout must not serialize withdrawn published config.
 * Authenticated documents keep their existing live authorization workflow. */
async function readLiveAccess() {
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' ||
      !isNativeServerHost(process.env.FAIRBANKS_STAGING_HOST)) return null;
  const { data: { user } } = await createClient().auth.getUser();
  if (user) return { user, restricted: false };
  try {
    const query = createPublicSqlReader(process.env.PUBLIC_EDGE_ENCODER_DATABASE_URL!);
    const value = (await query('SELECT edge.original_public_scope() data'))[0]?.data;
    return { user: null, restricted: !value || value.eligible !== true || value.openIntents !== 0 };
  } catch {
    return { user: null, restricted: true };
  }
}
// Next's RSC build provides request memoization; ordinary React18 consumers
// (including non-RSC tools/tests) perform a fresh read instead of retaining it.
export const originalUiLiveAccess = typeof cache === 'function' ? cache(readLiveAccess) : readLiveAccess;
