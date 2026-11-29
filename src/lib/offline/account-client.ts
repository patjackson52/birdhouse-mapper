import { createClient as createRawClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import type { OfflineDatabase } from './db';
import { currentOfflineIdentity } from './account-identity';
const boundSubjects=new WeakMap<SupabaseClient,{subject:string|null;fingerprint:string|null;until:number}>();

/** Capture one verified credential. Later account switches cannot change its Authorization header. */
export async function accountClient(db: OfflineDatabase): Promise<SupabaseClient|null> {
  const normal=createClient();
  if (!db.accountBound) return normal;
  if (!db.actorUserId) {
    if (await currentOfflineIdentity()) return null;
    const anon=createRawClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
      global:{headers:{Authorization:'Bearer '+process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!}},
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    });
    boundSubjects.set(anon,{subject:null,fingerprint:null,until:Infinity}); return anon;
  }
  const {data:{session},error}=await normal.auth.getSession();
  if (error || !session || session.user.id!==db.actorUserId) return null;
  const {data:{user},error:verificationError}=await normal.auth.getUser(session.access_token);
  if (verificationError || !user || user.id!==db.actorUserId) return null;
  const bound=createRawClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,{
    global:{headers:{Authorization:'Bearer '+session.access_token}},
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  });
  const profile=await bound.from('users').select('is_temporary,session_expires_at').eq('id',user.id).single();
  if (profile.error || !profile.data || profile.data.is_temporary &&
      (!Number.isFinite(Date.parse(profile.data.session_expires_at??'')) ||
       Date.parse(profile.data.session_expires_at)<=Date.now())) return null;
  const identity=await currentOfflineIdentity();
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(session.access_token));
  const fingerprint=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  if (!identity || identity.subject!==db.actorUserId || identity.fingerprint!==fingerprint) return null;
  boundSubjects.set(bound,{subject:user.id,fingerprint,until:Math.min((session.expires_at??0)*1000,
    profile.data.is_temporary?Date.parse(profile.data.session_expires_at):Infinity)});
  return bound;
}

export async function ensureAccountClient(db:OfflineDatabase,candidate:SupabaseClient) {
  if (!db.accountBound) return candidate;
  const identity=await currentOfflineIdentity();
  if ((identity?.subject??null)!==db.actorUserId) return null;
  const scope=boundSubjects.get(candidate);
  return scope && scope.subject===db.actorUserId && scope.fingerprint===(identity?.fingerprint??null) &&
    scope.until>Date.now() ? candidate : accountClient(db);
}
