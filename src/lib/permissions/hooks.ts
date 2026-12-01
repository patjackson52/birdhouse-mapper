'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { getOfflineActor } from '@/lib/offline/db';
import { accountIsolationEnabled } from '@/lib/offline/account-identity';
import { usePublicCache } from '@/lib/public-cache/client';

import { ADMIN_PERMISSIONS, EMPTY_PERMISSIONS, type UserPermissions } from './model';
import { usePublicAccount } from '@/lib/public-cache/account';
export type { UserPermissions } from './model';

const PERMISSIONS_CACHE_KEY = 'cached_user_permissions';

/** Cache resolved permissions in localStorage */
function cachePermissions(permissions: UserPermissions, actor:string|null): void {
  try {
    if (accountIsolationEnabled() && !actor) return;
    localStorage.setItem(accountIsolationEnabled()?PERMISSIONS_CACHE_KEY+':'+actor:PERMISSIONS_CACHE_KEY, JSON.stringify(permissions));
  } catch {
    // Caching is best-effort
  }
}

/** Read cached permissions from localStorage */
function getCachedPermissions(actor:string|null): UserPermissions | null {
  try {
    if (accountIsolationEnabled() && !actor) return null;
    const raw = localStorage.getItem(accountIsolationEnabled()?PERMISSIONS_CACHE_KEY+':'+actor:PERMISSIONS_CACHE_KEY);
    if (raw) {
      return JSON.parse(raw) as UserPermissions;
    }
  } catch {
    // Cache miss
  }
  return null;
}

/**
 * Fetches the current user's effective permissions for the current org.
 * Returns empty permissions if not authenticated.
 * Falls back to cached permissions from IndexedDB when offline.
 */
export function usePermissions(): { permissions: UserPermissions; userBaseRole: string; loading: boolean } {
  const prepared = usePublicCache().prepared;
  const account = usePublicAccount();
  const [permissions, setPermissions] = useState<UserPermissions>(EMPTY_PERMISSIONS);
  const [userBaseRole, setUserBaseRole] = useState<string>('viewer');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (prepared) { setPermissions(EMPTY_PERMISSIONS); setUserBaseRole('public'); setLoading(false); return; }
    const actor=getOfflineActor();
    async function fetchPermissions() {
      try {
        const supabase = createClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          setLoading(false);
          return;
        }

        // Check platform admin
        const { data: profile } = await supabase
          .from('users')
          .select('is_platform_admin')
          .eq('id', user.id)
          .single();

        if (profile?.is_platform_admin) {
          setPermissions(ADMIN_PERMISSIONS);
          cachePermissions(ADMIN_PERMISSIONS,actor);
          setUserBaseRole('platform_admin');
          setLoading(false);
          return;
        }

        // Get the user's role via org_membership → role → permissions
        const { data: membership } = await supabase
          .from('org_memberships')
          .select('roles ( base_role, permissions )')
          .eq('user_id', user.id)
          .eq('status', 'active')
          .limit(1)
          .single();

        if (!membership) {
          setLoading(false);
          return;
        }

        const role = (membership as any).roles as { base_role: string; permissions: Record<string, any> } | null;
        if (!role) {
          setLoading(false);
          return;
        }

        if (role.base_role === 'org_admin') {
          setPermissions(ADMIN_PERMISSIONS);
          cachePermissions(ADMIN_PERMISSIONS,actor);
          setUserBaseRole('org_admin');
          setLoading(false);
          return;
        }

        const p = role.permissions;
        const resolved: UserPermissions = {
          items: {
            view: p?.items?.view ?? false,
            create: p?.items?.create ?? false,
            edit_any: p?.items?.edit_any ?? false,
            edit_assigned: p?.items?.edit_assigned ?? false,
            delete: p?.items?.delete ?? false,
          },
          updates: {
            view: p?.updates?.view ?? false,
            create: p?.updates?.create ?? false,
            edit_own: p?.updates?.edit_own ?? false,
            edit_any: p?.updates?.edit_any ?? false,
            delete: p?.updates?.delete ?? false,
          },
          attachments: {
            upload: p?.attachments?.upload ?? false,
            delete_own: p?.attachments?.delete_own ?? false,
            delete_any: p?.attachments?.delete_any ?? false,
          },
          isAdmin: false,
        };
        setPermissions(resolved);
        cachePermissions(resolved,actor);
        setUserBaseRole(role.base_role);
        setLoading(false);
      } catch {
        // Offline or network error — fall back to cached permissions
        const cached = getCachedPermissions(actor);
        if (cached) {
          setPermissions(cached);
        }
        setLoading(false);
      }
    }

    fetchPermissions();
  }, [prepared]);

  return prepared && account
    ? { permissions: account.permissions, userBaseRole: account.userBaseRole, loading: account.loading }
    : { permissions, userBaseRole, loading };
}
