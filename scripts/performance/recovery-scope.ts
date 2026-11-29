import type { Cookie } from '@playwright/test';
import { UPDATE_CACHE_ORIGIN } from './target-guards';
export const RECOVERY_API='https://fairbanks-compat-cache-89400879355.us-east1.run.app';
export const RECOVERY_DIRECTORY='/Volumes/FairbanksMigration/update-cache/';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export type RecoveryConfig={schema:1;target:'update-cache-protected-recovery';origin:string;apiOrigin:string;
  protectedPath:'/org/members';fixtureFile:string;storageFile:string;rotatedStorageFile:string;
  expectedSubject:string;expectedOrg:string;expectedMember:string;expectedRole:'org_admin';anonKey:string;
  workerVersion:string;apiRevision:string;webRevision:string;trial:number};
export function recoveryScope(value:unknown):RecoveryConfig {
  const c=value as RecoveryConfig;
  if(c?.schema!==1||c.target!=='update-cache-protected-recovery'||c.origin!==UPDATE_CACHE_ORIGIN||c.apiOrigin!==RECOVERY_API||
    c.protectedPath!=='/org/members'||!uuid.test(c.expectedSubject)||!uuid.test(c.expectedOrg)||!uuid.test(c.workerVersion)||
    !/^fairbanks-compat-cache-[a-z0-9-]+$/.test(c.apiRevision)||!/^fairbanks-cache-[a-z0-9-]+$/.test(c.webRevision)||
    !Number.isInteger(c.trial)||c.trial<1||c.trial>1000||c.expectedRole!=='org_admin'||
    typeof c.expectedMember!=='string'||!/^cache-admin-[a-f0-9-]+@example\.invalid$/.test(c.expectedMember)||
    typeof c.anonKey!=='string'||c.anonKey.length<16||
    [c.fixtureFile,c.storageFile,c.rotatedStorageFile].some(p=>typeof p!=='string'||!p.startsWith(RECOVERY_DIRECTORY)||p.includes('/../'))||
    c.rotatedStorageFile===c.storageFile||c.rotatedStorageFile===c.fixtureFile)
    throw Error('protected recovery scope');
  return c;
}
export function recoveryFixture(c:RecoveryConfig,manifest:unknown) {
  const m=manifest as {api?:string;host?:string;org_id?:string;run?:string;admin?:{id:string;email:string};viewer?:{id:string}};
  if(m?.api!==RECOVERY_API||m.host!==new URL(c.origin).hostname||m.org_id!==c.expectedOrg||!uuid.test(m.run||'')||
    m.admin?.id!==c.expectedSubject||m.admin.email!==c.expectedMember||m.admin.email!=='cache-admin-'+m.run+'@example.invalid'||
    !uuid.test(m.viewer?.id||'')||m.viewer?.id===c.expectedSubject)
    throw Error('attributed recovery fixture');
}
export function recoveryCookies(c:RecoveryConfig,state:unknown,now:number) {
  const s=state as {cookies?:Cookie[];origins?:unknown[]};
  const prefix='sb-'+new URL(c.apiOrigin).hostname.split('.')[0]+'-auth-token';
  if(!Array.isArray(s?.cookies)||!s.cookies.length||!Array.isArray(s.origins)||s.origins.length||s.cookies.some(cookie=>
    cookie.domain!==new URL(c.origin).hostname||cookie.path!=='/'||cookie.secure!==true||!Number.isFinite(cookie.expires)||cookie.expires<=now/1000||
    !(cookie.name===prefix||new RegExp('^'+prefix+'\\.\\d+$').test(cookie.name))))
    throw Error('isolated recovery cookie state');
  const session=privateCookieSession(s.cookies);
  if(session.subject!==c.expectedSubject)throw Error('recovery subject');
  return {cookies:s.cookies,session};
}
// Private memory only. The runner exports fixed booleans, never this object.
export function privateCookieSession(cookies:{name:string;value:string}[]) {
  const selected=cookies.filter(cookie=>/^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name));
  if(!selected.length||new Set(selected.map(c=>c.name.replace(/\.\d+$/,''))).size!==1)throw Error('recovery session cookies');
  if(selected.length>1&&selected.some(c=>!c.name.match(/\.\d+$/)))throw Error('mixed recovery cookie chunks');
  const indices=selected.map(c=>Number(c.name.match(/\.(\d+)$/)?.[1]||0)).sort((a,b)=>a-b);
  if(indices.some((n,i)=>n!==i))throw Error('incomplete recovery cookie chunks');
  const text=selected.sort((a,b)=>Number(a.name.match(/\.(\d+)$/)?.[1]||0)-Number(b.name.match(/\.(\d+)$/)?.[1]||0)).map(c=>c.value).join('');
  const session=JSON.parse(text.startsWith('base64-')?Buffer.from(text.slice(7),'base64url').toString():text) as {access_token?:string;refresh_token?:string};
  if(typeof session.access_token!=='string'||typeof session.refresh_token!=='string'||!session.refresh_token)throw Error('recovery session encoding');
  const pieces=session.access_token.split('.');if(pieces.length!==3)throw Error('recovery access encoding');
  const claims=JSON.parse(Buffer.from(pieces[1],'base64url').toString()) as {sub?:string;exp?:number;session_id?:string};
  if(!uuid.test(claims.sub||'')||!uuid.test(claims.session_id||'')||typeof claims.exp!=='number'||!Number.isFinite(claims.exp))throw Error('recovery claims');
  return {access:session.access_token,refresh:session.refresh_token,subject:claims.sub!,session:claims.session_id!,expires:claims.exp*1000};
}
export function recoveryColdProof(c:RecoveryConfig,value:unknown,now:number) {
  const p=value as {target?:string;trial?:number;observedAtUtc:string;commonZeroUtc:string;suspendFinishedUtc:string;
    branchNameVerified?:boolean;databaseMinCU?:number;databaseMaxCU?:number;appActive?:number;appIdle?:number;apiActive?:number;apiIdle?:number;
    databaseIdle?:boolean;coldReady?:boolean;otherRevisionsDrained?:boolean;routes?:{web?:{revision:string;ready?:boolean};api?:{revision:string;ready?:boolean}}};
  const observed=Date.parse(p?.observedAtUtc),zero=Date.parse(p?.commonZeroUtc),suspended=Date.parse(p?.suspendFinishedUtc);
  if(p?.target!=='update-cache'||p.trial!==c.trial||p.branchNameVerified!==true||p.databaseMinCU!==.25||p.databaseMaxCU!==2||
    p.appActive!==0||p.appIdle!==0||p.apiActive!==0||p.apiIdle!==0||p.databaseIdle!==true||p.coldReady!==true||p.otherRevisionsDrained!==true||
    p.routes?.web?.revision!==c.webRevision||p.routes?.api?.revision!==c.apiRevision||p.routes.web.ready!==true||p.routes.api.ready!==true||
    !Number.isFinite(observed)||observed>now||now-observed>120000||!Number.isFinite(zero)||zero>observed||!Number.isFinite(suspended)||suspended>observed)
    throw Error('protected recovery cold gate');
  return {observedAtUtc:new Date(observed).toISOString(),commonZeroUtc:new Date(zero).toISOString(),suspendFinishedUtc:new Date(suspended).toISOString()};
}
