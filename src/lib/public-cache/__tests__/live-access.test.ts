// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({user:null as null|{id:string},query:vi.fn(),auth:vi.fn()}));
// Next's RSC React build supplies cache; this unit runs ordinary React18.
vi.mock('react',async original=>({...await original<typeof import('react')>(),cache:<T>(work:T)=>work}));
vi.mock('@/lib/supabase/server',()=>({createClient:()=>({auth:{getUser:state.auth}})}));
vi.mock('../sql-reader',()=>({createPublicSqlReader:()=>state.query}));
import { originalUiLiveAccess } from '../live-access';
function enabled(){vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE','true');vi.stubEnv('FAIRBANKS_STAGING_HOST','fairbanks-eagle-update-cache.patjackson52.workers.dev');
  state.auth.mockImplementation(async()=>({data:{user:state.user}}));}
afterEach(()=>{vi.unstubAllEnvs();state.user=null;state.query.mockReset();state.auth.mockReset();});
it('checks the current fixed-site eligibility before allowing an anonymous live variant',async()=>{
  enabled();state.query.mockResolvedValueOnce([{data:{eligible:true,openIntents:0}}]);expect((await originalUiLiveAccess())?.restricted).toBe(false);
  state.query.mockResolvedValueOnce([{data:{eligible:false,openIntents:0}}]);expect((await originalUiLiveAccess())?.restricted).toBe(true);
  state.query.mockResolvedValueOnce([{data:{eligible:true,openIntents:1}}]);expect((await originalUiLiveAccess())?.restricted).toBe(true);
  state.query.mockRejectedValueOnce(Error('Unavailable'));expect((await originalUiLiveAccess())?.restricted).toBe(true);
});
it('preserves authenticated live flows and does not activate outside the isolated site',async()=>{
  enabled();state.user={id:'fixture'};expect(await originalUiLiveAccess()).toEqual({user:state.user,restricted:false});expect(state.query).not.toHaveBeenCalled();
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE','false');expect(await originalUiLiveAccess()).toBeNull();expect(state.auth).toHaveBeenCalledTimes(1);
});
