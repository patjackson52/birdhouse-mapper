// One warm, read-only diagnostic after the consumed cold attempt. Never reload the cold input.
import fs from 'node:fs';
import path from 'node:path';
import {chromium,type Cookie} from '@playwright/test';
import {blockedHostPatterns} from './target-guards';
import {privateCookieSession,recoveryScope,recoveryFixture,recoveryCookies,RECOVERY_DIRECTORY} from './recovery-scope';

function privateJson(filename:string):unknown {
  if(!fs.realpathSync(filename).startsWith(RECOVERY_DIRECTORY)||fs.lstatSync(filename).isSymbolicLink()||fs.statSync(filename).mode&0o077)throw Error();
  return JSON.parse(fs.readFileSync(filename,'utf8')) as unknown;
}
async function main(){
  if(process.argv.slice(2).join(' ')!=='--run-authorized=yes'||!process.env.PERF_RECOVERY_CONFIG_FILE)throw Error();
  const c=recoveryScope(privateJson(process.env.PERF_RECOVERY_CONFIG_FILE));recoveryFixture(c,privateJson(c.fixtureFile));
  if(!fs.existsSync(path.join(path.dirname(c.fixtureFile),'protected-recovery-trial-'+c.trial+'.consumed.json')))throw Error();
  const returned=privateJson(c.rotatedStorageFile) as {cookies?:Cookie[];origins?:unknown[]};
  if(!Array.isArray(returned.cookies)||returned.cookies.some(cookie=>typeof cookie.secure!=='boolean'))throw Error();
  // Check every cold-input boundary except Secure: this warm diagnostic must observe
  // the actual server-returned cookie. Pass its original attributes to Chromium.
  // The stricter original recoveryCookies and anonymous source guards stay unchanged.
  const admitted=recoveryCookies(c,{...returned,cookies:returned.cookies.map(cookie=>({...cookie,secure:true}))},Date.now());
  const input={...admitted,cookies:returned.cookies};
  if(input.session.expires<=Date.now())throw Error();
  const claim=path.join(path.dirname(c.fixtureFile),'protected-recovery-warm-'+c.trial+'.consumed.json');
  fs.writeFileSync(claim,JSON.stringify({claimedAtUtc:new Date().toISOString(),warmOnly:true}),{flag:'wx',mode:0o600});
  const record:Record<string,unknown>={schema:1,target:'update-cache',scenario:'protected-recovery-warm-verification',method:'saved-rotated-session-one-shot-v1',
    trial:c.trial,workerVersion:c.workerVersion,apiRevision:c.apiRevision,webRevision:c.webRevision,warmOnly:true,coldInputReused:false,coldLatencyVerified:false,
    startedAtUtc:new Date().toISOString(),stage:'setup',ready:false,serverReturnedCookiesAllSecure:input.cookies.every(cookie=>cookie.secure)};
  const stateFile='.tmp-update-cache-protected-warm-state.json';
  const stage=(value:string)=>{record.stage=value;fs.writeFileSync(stateFile,JSON.stringify({script:'scripts/performance/protected-recovery-warm.ts',pid:process.pid,phase:value,trial:c.trial,atUtc:new Date().toISOString()})+'\n',{mode:0o600});};
  const get=async(route:string)=>{const response=await fetch(c.apiOrigin+route,{headers:{apikey:c.anonKey,authorization:'Bearer '+input.session.access},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
    const value:unknown=await response.json();return {status:response.status,value};};
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined,context:Awaited<ReturnType<Awaited<ReturnType<typeof chromium.launch>>['newContext']>>|undefined;
  try{
    stage('actual-server-user');
    const user=await get('/auth/v1/user');record.userHttpStatus=user.status;
    record.actualServerSubjectVerified=user.status===200&&!!user.value&&typeof user.value==='object'&&'id' in user.value&&user.value.id===c.expectedSubject;
    record.savedExpectedSubjectAndSession=input.session.subject===c.expectedSubject;
    stage('actual-scoped-role');
    const query=new URLSearchParams({select:'user_id,org_id,roles(base_role)',user_id:'eq.'+c.expectedSubject,org_id:'eq.'+c.expectedOrg,status:'eq.active'});
    const membership=await get('/rest/v1/org_memberships?'+query);record.membershipHttpStatus=membership.status;
    const values=Array.isArray(membership.value)?membership.value:[];
    record.membershipRowCount=values.length;
    const member=values[0] as {user_id?:unknown;org_id?:unknown;roles?:unknown}|undefined;
    const nested=Array.isArray(member?.roles)?member.roles:member?.roles&&typeof member.roles==='object'?[member.roles]:[];
    record.membershipRoleShape=Array.isArray(member?.roles)?'array':member?.roles&&typeof member.roles==='object'?'object':member?.roles===null?'null':'missing';
    record.actualScopedAdminRoleVerified=membership.status===200&&values.length===1&&member?.user_id===c.expectedSubject&&member.org_id===c.expectedOrg&&nested.length===1&&nested[0]?.base_role==='org_admin';
    stage('protected-navigation');
    const temp=path.join(path.dirname(c.fixtureFile),'tmp-protected-warm');fs.mkdirSync(temp,{recursive:true,mode:0o700});process.env.TMPDIR=temp;
    const host=new URL(c.origin).hostname,apiHost=new URL(c.apiOrigin).hostname;
    browser=await chromium.launch({headless:true,args:['--disable-breakpad','--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE '+host+',EXCLUDE '+apiHost]});
    context=await browser.newContext({viewport:{width:1150,height:850},deviceScaleFactor:1,acceptDownloads:false});await context.addCookies(input.cookies);
    let unexpected=0,actions=0,action200=0;const pending:Promise<void>[]=[];
    context.on('request',request=>{try{if(![c.origin,c.apiOrigin].includes(new URL(request.url()).origin))unexpected++;}catch{unexpected++;}});
    context.on('response',response=>{pending.push((async()=>{const req=response.request();if(req.method()==='POST'&&new URL(req.url()).origin===c.origin&&await req.headerValue('next-action')){actions++;if(response.status()===200&&(await response.headerValue('content-type'))?.includes('text/x-component'))action200++;}})());});
    const page=await context.newPage(),cdp=await context.newCDPSession(page);await cdp.send('Network.enable');await cdp.send('Network.setBlockedURLs',{urls:blockedHostPatterns('update-cache').map(h=>'*://'+h+'/*')});
    const response=await page.goto(c.origin+c.protectedPath,{waitUntil:'domcontentloaded',timeout:45000});
    record.documentHttpStatus=response?.status()??null;record.documentPathMatched=page.url()===c.origin+c.protectedPath;
    record.privateDocumentNoStore=(await response?.headerValue('cache-control'))?.includes('no-store')??false;
    stage('protected-visible-member-role');
    await page.waitForFunction(({member,role})=>Array.from(document.querySelectorAll('table tbody tr')).some(row=>{
      const cells=Array.from(row.querySelectorAll('td,span')).filter(cell=>!cell.childElementCount).map(cell=>cell.textContent?.trim());
      return (row as HTMLElement).checkVisibility({opacityProperty:true,visibilityProperty:true})&&row.getClientRects().length>0&&cells.includes(member)&&cells.includes(role);
    }),{member:c.expectedMember,role:c.expectedRole},{timeout:30000});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    record.protectedMemberAndRoleVisible=true;await Promise.allSettled(pending);
    record.readOnlyServerActionRequests=actions;record.readOnlyServerAction200=action200;
    record.unexpectedOriginRequests=unexpected;
    const after=privateCookieSession(await context.cookies(c.origin));record.sameSubjectAndSessionAfterUi=after.subject===input.session.subject&&after.session===input.session.session;
    record.ready=record.actualServerSubjectVerified===true&&record.actualScopedAdminRoleVerified===true&&record.documentHttpStatus===200&&record.documentPathMatched===true&&record.privateDocumentNoStore===true&&action200>=1&&record.sameSubjectAndSessionAfterUi===true&&unexpected===0;
    stage(record.ready?'all-checks-verified':'completed-with-unverified-check');
  }catch{record.failureStage=record.stage;record.ready=false;record.failureCategory='planned-check-not-verified';}
  finally{await context?.close();await browser?.close();record.clientsClosed=true;record.closedAtUtc=new Date().toISOString();stage('clients-closed');}
  console.log(JSON.stringify(record));if(!record.ready)process.exitCode=1;
}
main().catch(()=>{process.stderr.write('Warm diagnostic setup failed; no cold input or business edit was replayed.\n');process.exitCode=1;});
