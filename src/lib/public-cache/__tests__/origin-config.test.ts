// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({pages:{} as Record<string,unknown>,captured:null as null|{config:Record<string,unknown>},restricted:false,cached:vi.fn()}));
vi.mock('next/cache',()=>({unstable_cache:()=>state.cached,revalidateTag:vi.fn()}));
vi.mock('../render-context',()=>({getPublicRenderContext:()=>state.captured}));
vi.mock('../live-access',()=>({originalUiLiveAccess:async()=>({restricted:state.restricted})}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({from:(table:string)=>{
  const query={select:()=>query,eq:()=>query,is:()=>query,limit:()=>query,abortSignal:()=>query,single:async()=>({error:null,data:table==='orgs'
    ?{name:'Fixture organization',default_property_id:'22222222-2222-4222-8222-222222222222',setup_complete:true,theme:null}
    :{id:'22222222-2222-4222-8222-222222222222',name:'Fixture property',puck_pages:state.pages}})};return query;
}})}));
import {getConfig} from '@/lib/config/server';
afterEach(()=>{vi.unstubAllEnvs();state.captured=null;state.restricted=false;state.cached.mockReset();state.pages={};});
it('live B variants see a SQL/import page withdrawal without waiting for the ordinary config TTL',async()=>{
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE','true');vi.stubEnv('FAIRBANKS_STAGING_HOST','fairbanks-eagle-update-cache.patjackson52.workers.dev');
  vi.stubEnv('PUBLIC_READINESS_PROPERTY_ID','22222222-2222-4222-8222-222222222222');
  state.pages={'/retired':{content:[]}};expect((await getConfig()).puckPages).toHaveProperty('/retired');
  state.pages={};expect((await getConfig()).puckPages).not.toHaveProperty('/retired');expect(state.cached).not.toHaveBeenCalled();
});
it('a captured render keeps its coherent configuration and ordinary deployments keep their existing cache',async()=>{
  const config={siteName:'Captured fixture'};state.captured={config};expect(await getConfig()).toBe(config);
  state.captured=null;state.cached.mockResolvedValue(config);expect(await getConfig()).toBe(config);expect(state.cached).toHaveBeenCalledTimes(1);
});
it('returns neutral configuration for an ineligible anonymous live variant, including the shared login layout',async()=>{
  vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE','true');vi.stubEnv('FAIRBANKS_STAGING_HOST','fairbanks-eagle-update-cache.patjackson52.workers.dev');
  state.pages={'/protected':{content:[{type:'Published private-after-withdrawal'}]}};state.restricted=true;
  const config=await getConfig();expect(config.puckPages).toBeNull();expect(config.puckRoot).toBeNull();expect(config.propertyId).toBeNull();
  expect(state.cached).not.toHaveBeenCalled();
});
