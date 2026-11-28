import { beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import type { OfflineDatabase } from '../db';
import { accountClient, ensureAccountClient } from '../account-client';

const state=vi.hoisted(()=>({identity:null as {subject:string;fingerprint:string}|null,
  session:{access_token:'synthetic-token',user:{id:'actor-a'},expires_at:0},
  profile:{is_temporary:false,session_expires_at:null as string|null},
  getUser:vi.fn(),getSession:vi.fn(),raw:vi.fn()}));
vi.mock('../account-identity',()=>({currentOfflineIdentity:async()=>state.identity}));
vi.mock('@/lib/supabase/client',()=>({createClient:()=>({auth:{getUser:state.getUser,getSession:state.getSession}})}));
vi.mock('@supabase/supabase-js',()=>({createClient:state.raw}));
const db={actorUserId:'actor-a',accountBound:true} as OfflineDatabase;
async function identity(token:string) {
  const bytes=await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
  state.identity={subject:'actor-a',fingerprint:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')};
}
describe('Verified fixed account client',()=>{
  beforeEach(async()=>{
    vi.clearAllMocks();Object.defineProperty(globalThis,'crypto',{configurable:true,value:webcrypto});
    state.session={access_token:'synthetic-token',user:{id:'actor-a'},expires_at:Math.floor(Date.now()/1000)+3600};
    state.profile={is_temporary:false,session_expires_at:null};
    state.getSession.mockImplementation(async()=>({data:{session:state.session},error:null}));
    state.getUser.mockImplementation(async()=>({data:{user:{id:'actor-a'}},error:null}));
    state.raw.mockImplementation(()=>({from:()=>({select:()=>({eq:()=>({single:async()=>({data:state.profile,error:null})})})})}));
    await identity(state.session.access_token);
  });

  it('validates the captured JWT and uses its fixed header even for the profile query',async()=>{
    const client=await accountClient(db);expect(client).not.toBeNull();
    expect(state.getUser).toHaveBeenCalledWith('synthetic-token');
    expect(state.raw.mock.calls[0][2]).toEqual({global:{headers:{Authorization:'Bearer synthetic-token'}},
      auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    expect(await ensureAccountClient(db,client!)).toBe(client);
    expect(state.raw).toHaveBeenCalledTimes(1);
  });

  it('does not use an A credential after an account switch',async()=>{
    const client=await accountClient(db);state.identity={subject:'actor-b',fingerprint:'other'};
    expect(await ensureAccountClient(db,client!)).toBeNull();expect(state.raw).toHaveBeenCalledTimes(1);
  });

  it('binds a newly rotated session instead of reusing the previous token',async()=>{
    const client=await accountClient(db);state.session.access_token='rotated-synthetic';await identity(state.session.access_token);
    expect(await ensureAccountClient(db,client!)).not.toBe(client);expect(state.raw).toHaveBeenCalledTimes(2);
    expect(state.raw.mock.calls[1][2].global.headers.Authorization).toBe('Bearer rotated-synthetic');
  });

  it('rejects a known expired temporary profile before queue replay',async()=>{
    state.profile={is_temporary:true,session_expires_at:new Date(Date.now()-1).toISOString()};
    expect(await accountClient(db)).toBeNull();
  });

  it('uses an explicitly anonymous client only while signed out',async()=>{
    state.identity=null;const anonymous={accountBound:true,actorUserId:null} as OfflineDatabase;
    expect(await accountClient(anonymous)).not.toBeNull();expect(state.getSession).not.toHaveBeenCalled();
    state.identity={subject:'actor-a',fingerprint:'session'};expect(await accountClient(anonymous)).toBeNull();
  });
});
