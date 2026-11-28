import {describe,it,expect} from 'vitest';
import {recoveryScope,recoveryFixture,recoveryCookies,recoveryColdProof,RECOVERY_API,RECOVERY_DIRECTORY} from './recovery-scope';
import {UPDATE_CACHE_ORIGIN,assertBrowserScope} from './target-guards';
const subject='11111111-1111-4111-8111-111111111111',org='22222222-2222-4222-8222-222222222222',run='33333333-3333-4333-8333-333333333333';
function config(){return recoveryScope({schema:1,target:'update-cache-protected-recovery',origin:UPDATE_CACHE_ORIGIN,apiOrigin:RECOVERY_API,protectedPath:'/org/members',
 fixtureFile:RECOVERY_DIRECTORY+'fixture.json',storageFile:RECOVERY_DIRECTORY+'admin.json',rotatedStorageFile:RECOVERY_DIRECTORY+'recovered.json',
 expectedSubject:subject,expectedOrg:org,expectedMember:'cache-admin-'+run+'@example.invalid',expectedRole:'org_admin',anonKey:'synthetic-anon-key-value',workerVersion:run,
 apiRevision:'fairbanks-compat-cache-00002-test',webRevision:'fairbanks-cache-00001-test',trial:7});}
function state(){const token=['header',Buffer.from(JSON.stringify({sub:subject,exp:1000,session_id:org})).toString('base64url'),'signature'].join('.');
 const raw='base64-'+Buffer.from(JSON.stringify({access_token:token,refresh_token:'synthetic-refresh'})).toString('base64url');
 return {cookies:[{name:'sb-fairbanks-compat-cache-89400879355-auth-token',value:raw,domain:new URL(UPDATE_CACHE_ORIGIN).hostname,path:'/',expires:9000000,secure:true,httpOnly:false,sameSite:'Lax'}],origins:[]};}
describe('separate protected recovery boundary',()=>{
 it('pins exact new hosts and real protected route while preserving anonymous public guards',()=>{
  const c=config();expect(c.protectedPath).toBe('/org/members');
  for(const patch of [{origin:'https://www.fairbankseagle.org'},{apiOrigin:'https://fairbanks-compat-perf-89400879355.us-east1.run.app'},
   {protectedPath:'/login'},{workerVersion:null},{rotatedStorageFile:c.storageFile},{expectedRole:'viewer'}])expect(()=>recoveryScope({...c,...patch})).toThrow();
  expect(()=>assertBrowserScope(c,'protected')).toThrow();
  expect(()=>assertBrowserScope({target:'update-cache',origin:UPDATE_CACHE_ORIGIN,series:'update-cache-final',publicCriterion:'current-fields-v1',expectedProperty:org,minCU:.25,maxCU:2,projectionVersion:'deduplicated',cookies:[]},'protected')).toThrow();
 });
 it('requires the attributed disposable admin manifest',()=>{
  const c=config(),m={api:RECOVERY_API,host:new URL(c.origin).hostname,org_id:org,run,admin:{id:subject,email:c.expectedMember},viewer:{id:run}};
  expect(()=>recoveryFixture(c,m)).not.toThrow();expect(()=>recoveryFixture(c,{...m,org_id:run})).toThrow();
  expect(()=>recoveryFixture(c,{...m,admin:{id:run,email:c.expectedMember}})).toThrow();
 });
 it('accepts a naturally expired access cookie without editing it and rejects foreign/private profile material',()=>{
  const c=config(),s=state(),before=JSON.stringify(s),parsed=recoveryCookies(c,s,2000000);
  expect(parsed.session.expires).toBeLessThan(2000000);expect(JSON.stringify(s)).toBe(before);
  expect(()=>recoveryCookies(c,{...s,origins:[{origin:c.origin}]},2000000)).toThrow();
  expect(()=>recoveryCookies(c,{...s,cookies:[{...s.cookies[0],domain:'www.fairbankseagle.org'}]},2000000)).toThrow();
  expect(()=>recoveryCookies(c,{...s,cookies:[{...s.cookies[0],name:'sb-fairbanks-compat-perf-auth-token'}]},2000000)).toThrow();
  expect(()=>recoveryCookies({...c,expectedSubject:run},s,2000000)).toThrow();
 });
 it('requires fresh exact-revision four-state zero and actual database suspension proof',()=>{
  const c=config(),now=2000000,proof={target:'update-cache',trial:7,observedAtUtc:new Date(now-1000).toISOString(),commonZeroUtc:new Date(now-60000).toISOString(),suspendFinishedUtc:new Date(now-50000).toISOString(),
   branchNameVerified:true,databaseMinCU:.25,databaseMaxCU:2,appActive:0,appIdle:0,apiActive:0,apiIdle:0,databaseIdle:true,coldReady:true,otherRevisionsDrained:true,routes:{web:{revision:c.webRevision,ready:true},api:{revision:c.apiRevision,ready:true}}};
  expect(()=>recoveryColdProof(c,proof,now)).not.toThrow();
  for(const patch of [{target:'experiment'},{branchNameVerified:false},{appIdle:1},{apiActive:1},{databaseIdle:false},{observedAtUtc:new Date(now-180000).toISOString()},
   {routes:{...proof.routes,api:{revision:'fairbanks-compat-cache-00001-old'}}}])expect(()=>recoveryColdProof(c,{...proof,...patch},now)).toThrow();
 });
});
