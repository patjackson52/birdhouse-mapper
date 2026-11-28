// Explicitly authorized staging-only runner. Unknown business outcomes stop; no mutation is retried.
import fs from 'node:fs';
import path from 'node:path';
import { collectIsolatedTrials, clockOffset, mapServerClock, type ClientObservation, type TrialObservation, type Operation } from './freshness';
import { freshnessConfig, canonicalMarker, mutationFor, reconcileObserverResume } from './freshness-config';
import { launchPreparedBrowser, PreparedClient, type ExpectedMarker, type PreparedExpected } from './prepared-client';
import { parsePublicationReceipt } from './public-readiness';
const now=()=>performance.timeOrigin+performance.now();
const point=(n:number)=>({lowerMs:n,upperMs:n});
const delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function main() {
  const args=process.argv.slice(2).join(' '),resume=args==='--run-authorized=yes --resume-verified-after-observer-failure=yes';
  if(args!=='--run-authorized=yes'&&!resume)throw Error('explicit measurement admission required');
  const filename=process.env.PERF_FRESHNESS_CONFIG_FILE,output=process.env.PERF_FRESHNESS_OUTPUT_FILE;
  if(!filename||!output||!fs.realpathSync(filename).startsWith('/Volumes/FairbanksMigration/update-cache/')||
    fs.statSync(filename).mode&0o077)throw Error('private configuration required');
  const c=freshnessConfig(JSON.parse(fs.readFileSync(filename,'utf8')));
  if(path.basename(output)!=='update-cache-freshness-final.jsonl')throw Error('new evidence filename required');
  const journalPath=path.join(path.dirname(filename),'freshness-normal-journal.jsonl');
  let initialMarker={...c.marker},lastCommitted=0;
  const lease=path.join(path.dirname(filename),'freshness-resume-lease.json');
  if(resume){
    const records=fs.readFileSync(journalPath,'utf8').trim().split('\n').map(line=>JSON.parse(line));
    initialMarker=reconcileObserverResume(c,records);lastCommitted=records.length/3;
    const fd=fs.openSync(lease,'wx',0o600);fs.writeSync(fd,JSON.stringify({pid:process.pid,firstTrial:lastCommitted+1,lastTrial:101}));fs.closeSync(fd);
  }
  const journal=fs.openSync(journalPath,resume?'a':'wx',0o600);
  if(resume&&fs.existsSync(output)){const prior=fs.readFileSync(output,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
    const identities=new Set(prior.map(r=>r.trial+'|'+r.cohort));
    if(prior.length!==(lastCommitted-1)*3||identities.size!==prior.length||prior.some(r=>r.target!=='update-cache'||r.trial<2||r.trial>lastCommitted||
      !['connected','fresh','reconnecting'].includes(r.cohort)||!['freshness-interval-v2','freshness-interval-v3'].includes(r.method)))throw Error('prior evidence does not match known journal');}
  else if(resume&&lastCommitted!==1)throw Error('known prior evidence required');
  const evidence=fs.openSync(output,resume&&lastCommitted>1?'a':'wx',0o600);
  const save=(fd:number,value:unknown)=>{fs.writeSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);};
  const stateFile=path.join(process.cwd(),'.tmp-update-cache-freshness-state.json');
  let phase='setup',activeTrial=0,terminal=false;
  const firstTrial=resume?lastCommitted+1:1,count=resume?101-lastCommitted:100;
  const state=()=>fs.writeFileSync(stateFile,JSON.stringify({script:'scripts/performance/freshness-run.ts',pid:process.pid,phase,trial:activeTrial,total:resume?101:100,normalCount:100,firstTrial,terminal,observedAtUtc:new Date().toISOString(),configFile:filename,evidenceFile:output})+'\n',{mode:0o600});
  state();
  const browser=await launchPreparedBrowser();
  let connected:PreparedClient|undefined,reconnecting:PreparedClient|undefined,fresh:PreparedClient|undefined;
  let marker:ExpectedMarker=initialMarker,names=c.markerNames.map(n=>n===c.marker.name?marker.name:n),
    markers=c.expectedMarkers.map(m=>m.id===marker.id?{...marker}:{...m});
  const auth={'apikey':c.anonKey,'authorization':'Bearer '+c.accessToken,'content-type':'application/json','prefer':'return=representation'};
  const expected=():PreparedExpected=>({marker:{...marker},markerNames:[...names],markers:markers.map(m=>({...m}))});
  try {
    connected=await PreparedClient.create(browser,c.origin,c.propertyId,c.profile);
    reconnecting=await PreparedClient.create(browser,c.origin,c.propertyId,c.profile);
    for(const client of [connected,reconnecting]) {
      await client.goto('/map');await client.arm(expected());
      if((await client.wait(c.timeoutMs)).timedOut)throw Error('initial fixture readiness failed');
    }
    await connected.settledSockets(c.timeoutMs);await reconnecting.settledSockets(c.timeoutMs);
    // Verify exact own-row identity before any write. This read may warm the new staging database.
    const own=new URL('/rest/v1/items',c.apiOrigin);
    own.search=new URLSearchParams({id:'eq.'+c.marker.id,property_id:'eq.'+c.propertyId,org_id:'eq.'+c.orgId}).toString();
    const initial=await fetch(own,{headers:auth,redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!initial.ok)throw Error('fixture read failed');canonicalMarker(await initial.json(),c,marker);
    const operations:Operation[]=['marker-name','marker-name','marker-name','marker-name','marker-name',
      'marker-status','marker-status','marker-status','marker-position','marker-position'];
    for await(const row of collectIsolatedTrials({target:'update-cache',condition:'normal',profile:c.profile,location:c.location,
      clockMode:'calibrated-events',count,firstTrial,operationCycle:operations},async m=>{
      activeTrial=m.trial;phase='arming';state();
      const plan=mutationFor(c,marker,m.trial);
      if(plan.operation!==m.operation)throw Error('declared operation cycle changed');
      const nextNames=names.map(v=>v===marker.name?plan.expected.name:v);
      const nextMarkers=markers.map(m=>m.id===marker.id?plan.expected:m);
      const next={marker:plan.expected,markerNames:nextNames,markers:nextMarkers};
      await connected!.settledSockets(c.timeoutMs);
      await connected!.calibrate();await reconnecting!.calibrate();
      await connected!.arm(next,true,true);await reconnecting!.arm(next,true);
      const offlineSent=now();await reconnecting!.offline();
      const reconnectOfflineStart={lowerMs:offlineSent,upperMs:now()},connectedStart=point(now());
      phase='mutation';state();
      save(journal,{trial:m.trial,state:'intent',operation:m.operation,patch:plan.patch,expected:plan.expected});
      const send=now();
      let ack:Response;
      try {ack=await fetch(own,{method:'PATCH',headers:auth,body:JSON.stringify(plan.patch),redirect:'error',signal:AbortSignal.timeout(45000)});}
      catch {save(journal,{trial:m.trial,state:'unknown',sentAt:send,observedUntil:now()});throw Error('unknown business outcome');}
      const ackHeadersAt=now();
      const ticket=ack.headers.get('x-publication-ticket');
      if(!ack.ok||ack.headers.get('x-publication-state')!=='queued'||!ticket||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket)) {
        save(journal,{trial:m.trial,state:'unverified-ack',status:ack.status,ticket});throw Error('unverified business acknowledgement');
      }
      let canonical:ExpectedMarker;
      try {canonical=canonicalMarker(await ack.json(),c,plan.expected);}
      catch {save(journal,{trial:m.trial,state:'ambiguous-canonical',ticket});throw Error('unverified canonical acknowledgement');}
      const commitConfirmed={lowerMs:ackHeadersAt,upperMs:now()};
      save(journal,{trial:m.trial,state:'committed',ticket,canonical,commitConfirmed});
      marker=canonical;names=nextNames;markers=nextMarkers;
      phase='connected';state();
      const connectedResult=await connected!.wait(c.timeoutMs),connectedUntil=point(now());
      // Preserve lost-push failures: fresh arrivals, reconnects and receipt reads occur only afterward.
      phase='fresh-arrival';state();
      fresh=await PreparedClient.create(browser,c.origin,c.propertyId,c.profile);
      const freshStart=point(now());await fresh.goto('/map');await fresh.arm(next);
      const freshResult=await fresh.wait(c.timeoutMs),freshUntil=point(now());
      phase='reconnect';state();
      const reconnectStart={lowerMs:now(),upperMs:now()};await reconnecting!.online();reconnectStart.upperMs=now();
      const reconnectResult=await reconnecting!.wait(c.timeoutMs),reconnectUntil=point(now());
      let networkUntil=reconnectUntil;
      const observe=(client:PreparedClient,result:Awaited<ReturnType<PreparedClient['wait']>>,cohort:ClientObservation['cohort'],started:ReturnType<typeof point>,until:ReturnType<typeof point>,receiptMatched:boolean|null):ClientObservation=>{
        client.report(started.lowerMs,networkUntil.upperMs);
        return {cohort,...(cohort==='fresh'?{arrivalClass:'after' as const}:{}),route:'map',colo:client.locationColo(),started,
          visible:result.reading.visibleAt!==null?client.visibleRange(result.reading.visibleAt):null,
          observedUntil:until,outcome:result.timedOut?'timeout':'visible',checks:result.reading.checks,
          unchangedLargeBytes:client.unchangedBytes(started.lowerMs,networkUntil.upperMs),pushObserved:cohort==='connected'?result.reading.notificationObserved:null,receiptMatched,offlineSince:cohort==='reconnecting'?reconnectOfflineStart:null,networkObservedUntil:networkUntil};
      };
      // This endpoint is observational only and is never polled until every timed client concludes.
      phase='observational-receipt';state();
      let receipt=null,receiptOffset=null;
      const receiptDeadline=now()+10000;
      do {
        const sent=now();
        try {
          const response=await fetch(new URL('/_edge/publication-status',c.origin),{method:'POST',headers:{authorization:'Bearer '+c.publicationFence,'x-publication-ticket':ticket},redirect:'error',signal:AbortSignal.timeout(10000)});
          const received=now();
          if(response.ok){receipt=parsePublicationReceipt(await response.json());receiptOffset=clockOffset(sent,received,receipt.serverNow);}
        } catch { /* Missing phase proof stays missing in the aggregate result. */ }
        if(receipt?.state==='published')break;
        await delay(250);
      }while(now()<receiptDeadline);
      const matched=async(client:PreparedClient,result:Awaited<ReturnType<PreparedClient['wait']>>)=>
        receipt?.state==='published'&&receipt.revision&&result.reading.visibleAt!==null
          ?client.receiptMatches(receipt.revision,result.reading.visibleAt):null;
      const matches=await Promise.all([matched(connected!,connectedResult),matched(fresh,freshResult),matched(reconnecting!,reconnectResult)]);
      // Preserve each timed visibility/timeout cutoff while observing deferred network work separately.
      await delay(Math.max(0,reconnectUntil.upperMs+2000-now()));networkUntil=point(now());
      const phaseTime=(stamp:number|null|undefined)=>{if(stamp==null||!receiptOffset)return null;const mapped=mapServerClock(stamp,receiptOffset);
        // Date.now server clocks have millisecond quantization in addition to the measured RTT interval.
        return {lowerMs:mapped.lowerMs-1,upperMs:mapped.upperMs+1};};
      const observation:TrialObservation={phases:{commitConfirmed,snapshotReady:phaseTime(receipt?.readyAt),pointerPublished:phaseTime(receipt?.publishedAt)},publicationRecovered:receipt?.recovered===true,
        clients:[observe(connected!,connectedResult,'connected',connectedStart,connectedUntil,matches[0]),observe(fresh,freshResult,'fresh',freshStart,freshUntil,matches[1]),observe(reconnecting!,reconnectResult,'reconnecting',reconnectStart,reconnectUntil,matches[2])]};
      save(journal,{trial:m.trial,state:'measured',offlineSince:reconnectOfflineStart,receipt});
      await fresh.close();fresh=undefined;phase='trial-complete';state();
      const completed=resume?m.trial-1:m.trial;
      if(completed%10===0)process.stderr.write('Measured '+completed+'/100 intended normal cases (through unique edit '+m.trial+').\n');
      return observation;
    }))save(evidence,row);
  } finally {
    await Promise.allSettled([connected?.close(),reconnecting?.close(),fresh?.close()]);await browser.close();
    fs.closeSync(evidence);fs.closeSync(journal);if(resume)fs.unlinkSync(lease);terminal=true;phase='clients-closed';state();
  }
}
main().catch(()=>{process.stderr.write('Freshness measurement stopped. Private journal preserves intent; no business retry was performed.\n');process.exitCode=1;});
