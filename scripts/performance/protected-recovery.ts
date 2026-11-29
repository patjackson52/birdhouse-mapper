// One direct first navigation from a provider-proven natural idle state. No login submission or edit.
import fs from 'node:fs';
import path from 'node:path';
import {chromium} from '@playwright/test';
import {PageNetwork} from './network';
import {clockOffset,mapServerClock} from './freshness';
import {retainedRefresh} from './retained-session';
import {blockedHostPatterns} from './target-guards';
import {recoveryScope,recoveryFixture,recoveryCookies,recoveryColdProof,privateCookieSession,RECOVERY_DIRECTORY} from './recovery-scope';
const now=()=>performance.timeOrigin+performance.now();
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
function privateJson(filename:string) {
  if(!fs.realpathSync(filename).startsWith(RECOVERY_DIRECTORY)||fs.lstatSync(filename).isSymbolicLink()||fs.statSync(filename).mode&0o077)
    throw Error('encrypted recovery input');
  return JSON.parse(fs.readFileSync(filename,'utf8')) as unknown;
}
async function main(){
  if(process.argv.slice(2).join(' ')!=='--run-authorized=yes'||process.env.DEBUG||process.env.PWDEBUG&&process.env.PWDEBUG!=='0')throw Error('recovery admission');
  const filename=process.env.PERF_RECOVERY_CONFIG_FILE,proofFile=process.env.PERF_COLD_PROOF_FILE;
  if(!filename||!proofFile)throw Error('recovery inputs');
  const c=recoveryScope(privateJson(filename));recoveryFixture(c,privateJson(c.fixtureFile));
  const input=recoveryCookies(c,privateJson(c.storageFile),Date.now());
  if(fs.existsSync(c.rotatedStorageFile))throw Error('separate unused rotated state output required');
  const proofValue=privateJson(proofFile),proof=recoveryColdProof(c,proofValue,Date.now());
  const outputParent=fs.realpathSync(path.dirname(c.rotatedStorageFile));if(outputParent!==RECOVERY_DIRECTORY.slice(0,-1)&&!outputParent.startsWith(RECOVERY_DIRECTORY))throw Error('encrypted recovery output');
  const temp=path.join(path.dirname(filename),'tmp-protected-recovery');fs.mkdirSync(temp,{recursive:true,mode:0o700});
  if(fs.statSync(temp).mode&0o077)throw Error('private browser temporary directory');process.env.TMPDIR=temp;
  const host=new URL(c.origin).hostname,apiHost=new URL(c.apiOrigin).hostname;
  const browser=await chromium.launch({headless:true,args:['--disable-breakpad','--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE '+host+',EXCLUDE '+apiHost]});
  let context:Awaited<ReturnType<typeof browser.newContext>>|undefined,started=0,claimed=false,saved=false,result:Record<string,unknown>|undefined;
  const stateFile=path.join(process.cwd(),'.tmp-update-cache-protected-recovery-state.json');let phase='setup',terminal=false;
  const state=()=>fs.writeFileSync(stateFile,JSON.stringify({script:'scripts/performance/protected-recovery.ts',pid:process.pid,trial:c.trial,phase,terminal,observedAtUtc:new Date().toISOString()})+'\n',{mode:0o600});state();
  const base={schema:1,target:'update-cache',scenario:'protected-recovery',method:'retained-protected-cold-v1',profile:'desktop',trial:c.trial,
    workerVersion:c.workerVersion,apiRevision:c.apiRevision,webRevision:c.webRevision,proof};
  try{
    context=await browser.newContext({viewport:{width:1150,height:850},deviceScaleFactor:1,acceptDownloads:false});
    await context.addCookies(input.cookies);
    await context.addInitScript({content:`if(location.origin===${JSON.stringify(c.origin)}){(()=>{
      const label=${JSON.stringify(c.expectedMember)},role=${JSON.stringify(c.expectedRole)};let result={ready:false,member:false,role:false,at:null};
      window.__perfRecovery=()=>({...result});
      const matches=()=>Array.from(document.querySelectorAll('table tbody tr')).some(row=>{
        const cells=Array.from(row.querySelectorAll('td,span')).filter(cell=>!cell.childElementCount).map(cell=>cell.textContent.trim());
        return row.checkVisibility({opacityProperty:true,visibilityProperty:true})&&row.getClientRects().length>0&&cells.includes(label)&&cells.includes(role);});
      const frame=()=>{if(location.pathname==='/org/members'&&matches())requestAnimationFrame(()=>requestAnimationFrame(()=>{if(matches())result={ready:true,member:true,role:true,at:performance.timeOrigin+performance.now()};else requestAnimationFrame(frame);}));else requestAnimationFrame(frame);};requestAnimationFrame(frame);
    })();}`});
    const page=await context.newPage(),cdp=await context.newCDPSession(page),network=new PageNetwork(cdp,context);
    await cdp.send('Network.enable');await cdp.send('Network.setBlockedURLs',{urls:blockedHostPatterns('update-cache').map(h=>'*://'+h+'/*')});
    let forbidden=0;
    context.on('request',request=>{try{const u=new URL(request.url());if(![c.origin,c.apiOrigin].includes(u.origin))forbidden++;}catch{forbidden++;}});
    recoveryColdProof(c,proofValue,Date.now());
    const claim=fs.openSync(path.join(path.dirname(filename),'protected-recovery-trial-'+c.trial+'.consumed.json'),'wx',0o600);
    fs.writeSync(claim,JSON.stringify({trial:c.trial,claimedAtUtc:new Date().toISOString(),reservedInputConsumed:true}));fs.fsyncSync(claim);fs.closeSync(claim);claimed=true;
    phase='first-protected-navigation';state();started=now();const incomingExpired=input.session.expires<=started;
    const response=await page.goto(c.origin+c.protectedPath,{waitUntil:'commit',timeout:90000});
    if(!response||response.status()!==200||response.url()!==c.origin+c.protectedPath)throw Error('protected navigation');
    if(!(await response.headerValue('cache-control'))?.includes('no-store'))throw Error('protected document cache boundary');
    const sent=now(),browserClock=await page.evaluate(()=>performance.timeOrigin+performance.now()),received=now();
    const offset=clockOffset(sent,received,browserClock);
    let reading:{ready:boolean;member:boolean;role:boolean;at:number|null}|null=null;
    const deadline=now()+90000;
    while(now()<deadline){reading=await page.evaluate('window.__perfRecovery?.()??null');if(reading?.ready)break;await delay(30);}
    if(!reading?.ready||reading.at===null||new URL(page.url()).origin!==c.origin||new URL(page.url()).pathname!==c.protectedPath)throw Error('protected role readiness');
    const visible=mapServerClock(reading.at,offset),afterCookies=await context.cookies(c.origin),after=privateCookieSession(afterCookies);
    const atReady=network.report(started,visible.upperMs);
    if(!atReady.groups['server-action']?.count)throw Error('actual protected server action not observed');
    if(after.subject!==c.expectedSubject||after.session!==input.session.session||after.expires<=now())throw Error('protected retained identity');
    const rotation={incomingExpired,resultingUnexpired:after.expires>now(),sameSubject:after.subject===input.session.subject,
      sameSession:after.session===input.session.session,accessRotated:after.access!==input.session.access,refreshRotated:after.refresh!==input.session.refresh};
    if(incomingExpired)retainedRefresh(input.cookies,afterCookies,started,now());
    phase='post-readiness-identity-role-proof';state();
    // Only after first protected readiness, verify the actual signature/subject and scoped database role.
    const headers={apikey:c.anonKey,authorization:'Bearer '+after.access};
    const get=async(route:string)=>{const r=await fetch(c.apiOrigin+route,{headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('protected server identity');return r.json() as Promise<unknown>;};
    const user=await get('/auth/v1/user') as {id?:string};if(user.id!==c.expectedSubject)throw Error('protected server subject');
    const query=new URLSearchParams({select:'user_id,org_id,roles(base_role)',user_id:'eq.'+c.expectedSubject,org_id:'eq.'+c.expectedOrg,status:'eq.active'});
    const memberships=await get('/rest/v1/org_memberships?'+query) as {user_id:string;org_id:string;roles:{base_role:string}|{base_role:string}[]}[];
    if(!Array.isArray(memberships)||memberships.length!==1||memberships[0].user_id!==c.expectedSubject||memberships[0].org_id!==c.expectedOrg)throw Error('protected scoped membership');
    if(Array.isArray(memberships[0].roles)&&memberships[0].roles.length!==1)throw Error('ambiguous protected role');
    const role=Array.isArray(memberships[0].roles)?memberships[0].roles[0]:memberships[0].roles;if(role?.base_role!=='org_admin')throw Error('protected admin role');
    await delay(Math.max(0,visible.upperMs+2000-now()));if(forbidden)throw Error('protected source scope');
    result={...base,firstRequestUtc:new Date(started).toISOString(),ready:true,recoveryKind:incomingExpired?'naturally-expired-refresh':'valid-retained-session',
      readyMs:{lowerMs:visible.lowerMs-started,upperMs:visible.upperMs-started},protectedRouteVerified:true,memberVerified:reading.member,orgAdminRoleVisible:reading.role,
      actualServerSubjectVerified:true,actualScopedAdminRoleVerified:true,retainedSession:rotation,naturallyExpiredRefreshVerified:incomingExpired,
      privateDocumentNoStore:true,timedServerActionObserved:true,postReadinessApiValidation:true,
      atReady,throughReadyPlus2s:network.report(started,visible.upperMs+2000)};
  }catch{
    result={...base,ready:false,firstRequestUtc:started?new Date(started).toISOString():null,reservedInputConsumed:claimed,reason:'protected-recovery-not-verified'};process.exitCode=1;
  }finally{
    if(context&&claimed){try{const auth=(await context.cookies(c.origin)).filter(cookie=>/^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name));
      const fd=fs.openSync(c.rotatedStorageFile,'wx',0o600);fs.writeSync(fd,JSON.stringify({cookies:auth,origins:[]}));fs.fsyncSync(fd);fs.closeSync(fd);saved=true;}catch{process.exitCode=1;}}
    await context?.close();await browser.close();
    terminal=true;phase='clients-closed';state();
    if(claimed&&!saved)process.stderr.write('Protected recovery state could not be preserved; no retry was performed.\n');
  }
  console.log(JSON.stringify({...result,retainedStatePreserved:saved,clientsClosed:true,...(claimed&&!saved?{ready:false,reason:'rotated-state-not-preserved'}:{})}));
}
main().catch(()=>{process.stderr.write('Protected recovery setup failed. No private diagnostics or credentials were recorded.\n');process.exitCode=1;});
