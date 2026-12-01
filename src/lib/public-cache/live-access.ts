import { isNativeServerHost } from './site';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { createPublicSqlReader } from './sql-reader';

/** Live variants on the admitted hosts must not serialize withdrawn config
 * merely because the caller has a valid account in another organization. */
async function readLiveAccess() {
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' ||
      !isNativeServerHost(process.env.FAIRBANKS_STAGING_HOST)) return null;
  const client = createClient();
  const { data: { user } } = await client.auth.getUser();
  if (user) {
    try {
      const propertyId = process.env.PUBLIC_READINESS_PROPERTY_ID;
      if (propertyId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(propertyId)) {
        const { data: profile, error: profileError } = await client.from('users')
          .select('id,is_temporary,session_expires_at').eq('id', user.id).is('deleted_at', null).maybeSingle();
        const validLifetime = profile && (!profile.is_temporary ||
          Number.isFinite(Date.parse(profile.session_expires_at ?? '')) && Date.parse(profile.session_expires_at) > Date.now());
        if (!profileError && validLifetime) {
          const { data: accessible, error } = await client.rpc('user_accessible_property_ids', { p_user_id: user.id }, { get: true });
          if (!error && Array.isArray(accessible) && accessible.includes(propertyId)) return { user, restricted: false };
        }
      }
    } catch {
      // No private authority on an unavailable profile/permission response.
    }
  }
  // Nonmembers and expired profiles retain only the anonymous public view.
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
