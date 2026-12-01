'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import { currentOfflineIdentity } from '@/lib/offline/account-identity';
import { EMPTY_PERMISSIONS, type UserPermissions } from '@/lib/permissions/model';
import { useDeleteStore } from '@/stores/deleteSlice';
import type { PublicView } from './view';

type Identity = NonNullable<Awaited<ReturnType<typeof currentOfflineIdentity>>>;
export type PublicAccount = {
  user: { id: string; email: string | null } | null;
  permissions: UserPermissions;
  userBaseRole: string;
  canDeleteAnyUpdate: boolean;
  actorKey: string | null;
  loading: boolean;
  isCurrentActor: (actorKey: string) => Promise<boolean>;
};
type Resolution = Omit<PublicAccount, 'isCurrentActor'> & { scope: string; validUntil: number };
const AccountContext = createContext<PublicAccount | null>(null);
export function usePublicAccount(): PublicAccount | null { return useContext(AccountContext); }
const empty = (scope: string, loading = false): Resolution => ({
  scope, user: null, permissions: EMPTY_PERMISSIONS, userBaseRole: 'public', actorKey: null, canDeleteAnyUpdate: false, validUntil: 0, loading,
});
function actorKey(scope: string, identity: Identity): string {
  return scope + ':' + identity.subject + ':' + identity.fingerprint;
}
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function hasActiveForeignGrant(value: unknown, orgId: string): boolean {
  if (!Array.isArray(value)) return true;
  const now = Date.now();
  return value.some(value => {
    const grant = object(value);
    if (!grant || typeof grant.org_id !== 'string' || typeof grant.status !== 'string') return true;
    if (grant.org_id === orgId || grant.status !== 'active') return false;
    const from = Date.parse(typeof grant.valid_from === 'string' ? grant.valid_from : '');
    const until = Date.parse(typeof grant.valid_until === 'string' ? grant.valid_until : '');
    return !Number.isFinite(from) || !Number.isFinite(until) || from <= now && until > now;
  });
}

const permissionActions = {
  items: ['view', 'create', 'edit_any', 'edit_assigned', 'delete'],
  updates: ['view', 'create', 'edit_own', 'edit_any', 'delete', 'delete_any'],
  attachments: ['upload', 'delete_own', 'delete_any'],
} as const;

/** Resolve exact property rights through the same canonical RPC used by RLS.
 * Org roles alone miss property overrides and active temporary grants.
 * Keep the SDK's POST form: the compatibility gateway exempts this exact
 * read-only RPC path from publication fences; query-string GETs are fenced. */
async function propertyPermissions(client: ReturnType<typeof createClient>, userId: string, propertyId: string) {
  const entries = await Promise.all(Object.entries(permissionActions).flatMap(([category, actions]) =>
    actions.map(async action => {
      const result = await client.rpc('check_permission', {
        p_user_id: userId, p_property_id: propertyId, p_category: category, p_action: action,
      });
      if (result.error || typeof result.data !== 'boolean') throw Error('permission_unavailable');
      return [category + '.' + action, result.data] as const;
    })));
  const flags = Object.fromEntries(entries);
  return { flags, permissions: {
    items: { view: flags['items.view'], create: flags['items.create'], edit_any: flags['items.edit_any'],
      edit_assigned: flags['items.edit_assigned'], delete: flags['items.delete'] },
    updates: { view: flags['updates.view'], create: flags['updates.create'], edit_own: flags['updates.edit_own'],
      edit_any: flags['updates.edit_any'], delete: flags['updates.delete'] },
    attachments: { upload: flags['attachments.upload'], delete_own: flags['attachments.delete_own'],
      delete_any: flags['attachments.delete_any'] },
    isAdmin: false,
  } as UserPermissions };
}

/** Account controls are live, memory-only UI. Public data and offline queues
 * remain owned by their existing, separate providers. No session hint grants rights. */
export function PublicAccountProvider({ prepared, view, children }: {
  prepared: boolean; view: PublicView | null; children: ReactNode;
}) {
  const scope = view ? view.property.org_id + ':' + view.property.id : '';
  const orgId = view?.property.org_id ?? '', propertyId = view?.property.id ?? '';
  const [resolution, setResolution] = useState<Resolution>(() => empty(scope));
  const current = useRef<Resolution>(resolution);
  const generation = useRef(0);

  useEffect(() => {
    if (!prepared || !orgId || !propertyId || !scope) return;
    let disposed = false, scheduled = false;
    let client: ReturnType<typeof createClient> | undefined;
    let unsubscribe: (() => void) | undefined;
    const frames: number[] = [], timers: number[] = [];
    let expiryTimer: number | undefined;
    function clear(loading = false) {
      const next = empty(scope, loading); current.current = next; setResolution(next);
    }
    function revoke() { clear(); useDeleteStore.getState().clearPrepared(); }
    function publish(next: Resolution) { current.current = next; setResolution(next); }
    function schedule() {
      if (disposed) return;
      generation.current++; clear();
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
      if (scheduled || document.hidden) return;
      scheduled = true;
      const run = () => { scheduled = false; void validate(generation.current); };
      // Auth/network work starts after the public tree has had its first paint.
      if (typeof requestAnimationFrame === 'function') {
        frames.push(requestAnimationFrame(() => frames.push(requestAnimationFrame(run))));
      } else timers.push(window.setTimeout(run, 0));
    }
    function getClient() {
      if (!client) {
        client = createClient();
        const { data: { subscription } } = client.auth.onAuthStateChange(event => {
          if (event === 'INITIAL_SESSION') return;
          // Never await Supabase work while inside its auth callback lock.
          timers.push(window.setTimeout(schedule, 0));
        });
        unsubscribe = () => subscription.unsubscribe();
      }
      return client;
    }
    async function validate(epoch: number) {
      const unchanged = () => !disposed && generation.current === epoch;
      try {
        const hint = await currentOfflineIdentity();
        if (!unchanged()) return;
        if (!hint) { revoke(); return; }
        const storedActor = useDeleteStore.getState().preparedActorKey;
        if (storedActor && storedActor !== actorKey(scope, hint)) useDeleteStore.getState().clearPrepared();
        clear(true);
        const supabase = getClient();
        const { data: { user }, error } = await supabase.auth.getUser();
        if (!unchanged()) return;
        const identity = await currentOfflineIdentity();
        if (!unchanged()) return;
        if (!identity || identity.subject !== hint.subject || identity.fingerprint !== hint.fingerprint) { schedule(); return; }
        if (error || !user || user.id !== identity.subject) { revoke(); return; }
        const [profile, membership, session] = await Promise.all([
          supabase.from('users').select('is_platform_admin,deleted_at,is_temporary,session_expires_at').eq('id', user.id).maybeSingle(),
          supabase.from('org_memberships').select('roles ( base_role )')
            .eq('user_id', user.id).eq('org_id', orgId).eq('status', 'active').maybeSingle(),
          supabase.auth.getSession(),
        ]);
        if (!unchanged()) return;
        const temporaryExpiry = profile.data?.is_temporary ? Date.parse(profile.data.session_expires_at ?? '') : Infinity;
        let validUntil = Math.min((session.data.session?.expires_at ?? 0) * 1000, temporaryExpiry);
        if (profile.error || !profile.data || profile.data.deleted_at || !Number.isFinite(validUntil) || validUntil <= Date.now() ||
            session.error || session.data.session?.user.id !== user.id) { revoke(); return; }
        if (membership.error) { clear(); return; }
        // Caller-bound same-org scope closes the legacy permission RPC's
        // NULL-property grant fallback across unrelated organizations.
        const propertyScope = await supabase.rpc('offline_field_scope', { p_property_id: propertyId });
        if (!unchanged()) return;
        const scopeData = object(propertyScope.data);
        const scopeExpiry = typeof scopeData?.expiresAt === 'number' ? scopeData.expiresAt : NaN;
        let hasScope = !propertyScope.error && scopeData?.canSave === true &&
          Number.isFinite(scopeExpiry) && scopeExpiry > Date.now();
        if (hasScope) {
          validUntil = Math.min(validUntil, scopeExpiry);
          // Legacy check_permission may choose an unrelated org-wide grant
          // even alongside a valid target grant. Read only this user's grant
          // metadata under ordinary RLS and suppress ambiguous prepared rights.
          let verifiedGrants = false;
          try {
            const grants = await supabase.from('temporary_access_grants')
              .select('org_id,status,valid_from,valid_until').eq('user_id', user.id).is('property_id', null);
            verifiedGrants = !grants.error && !hasActiveForeignGrant(grants.data, orgId);
          } catch { /* Unavailable grant verification grants no prepared rights. */ }
          if (!unchanged()) return;
          hasScope = verifiedGrants;
        }
        if (!hasScope) useDeleteStore.getState().clearPrepared();
        const { permissions, flags } = hasScope
          ? await propertyPermissions(supabase, user.id, propertyId)
          : { permissions: EMPTY_PERMISSIONS, flags: {} as Record<string, boolean> };
        if (!unchanged()) return;
        const after = await currentOfflineIdentity();
        if (!unchanged()) return;
        if (!after || after.subject !== identity.subject || after.fingerprint !== identity.fingerprint) { schedule(); return; }
        if (validUntil <= Date.now()) { revoke(); return; }
        const role = object(Array.isArray(membership.data?.roles) ? membership.data.roles[0] : membership.data?.roles);
        const platformAdmin = profile.data.is_platform_admin === true, orgAdmin = role?.base_role === 'org_admin';
        if (hasScope) permissions.isAdmin = platformAdmin || orgAdmin;
        // This level describes effective public-layout access; every mutation
        // control uses the precise property capabilities above, never this label.
        const userBaseRole = !hasScope ? 'public' : platformAdmin ? 'platform_admin' : orgAdmin ? 'org_admin' :
          permissions.items.edit_any || permissions.updates.edit_any || flags['updates.delete_any'] ? 'org_staff' :
          permissions.items.create || permissions.updates.create || permissions.updates.edit_own ? 'contributor' :
          permissions.items.view || permissions.updates.view ? 'viewer' : 'public';
        publish({ scope, user: { id: user.id, email: user.email ?? null }, permissions, userBaseRole,
          canDeleteAnyUpdate: flags['updates.delete_any'] === true, actorKey: actorKey(scope, after), validUntil, loading: false });
        expiryTimer = window.setTimeout(() => {
          if (temporaryExpiry <= Date.now() || hasScope && scopeExpiry <= Date.now()) useDeleteStore.getState().clearPrepared();
          schedule();
        }, Math.min(validUntil - Date.now(), 2_147_483_647));
      } catch { if (unchanged()) clear(); }
    }
    const visible = () => { if (!document.hidden) schedule(); };
    const cookieApi = 'cookieStore' in window ? window.cookieStore as EventTarget : null;
    window.addEventListener('focus', visible); window.addEventListener('storage', visible);
    document.addEventListener('visibilitychange', visible); cookieApi?.addEventListener('change', visible);
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('fairbanks-offline-capability') : null;
    channel?.addEventListener('message', visible);
    schedule();
    return () => {
      disposed = true; generation.current++; current.current = empty('');
      frames.forEach(id => cancelAnimationFrame(id)); timers.forEach(id => clearTimeout(id));
      if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
      unsubscribe?.();
      window.removeEventListener('focus', visible); window.removeEventListener('storage', visible);
      document.removeEventListener('visibilitychange', visible); cookieApi?.removeEventListener('change', visible); channel?.close();
      useDeleteStore.getState().clearPrepared();
    };
  }, [prepared, orgId, propertyId, scope]);

  const resolved = resolution.scope === scope ? resolution : empty(scope);
  const account: PublicAccount = {
    ...resolved,
    isCurrentActor: async expected => {
      if (!prepared || !scope || current.current.scope !== scope || current.current.actorKey !== expected || current.current.validUntil <= Date.now()) return false;
      const identity = await currentOfflineIdentity();
      return !!identity && actorKey(scope, identity) === expected && current.current.actorKey === expected && current.current.validUntil > Date.now();
    },
  };
  return <AccountContext.Provider value={prepared ? account : null}>{children}</AccountContext.Provider>;
}
