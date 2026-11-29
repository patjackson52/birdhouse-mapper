// Read-only browser observer. Raw public data/IDs stay in memory; callers retain only aggregate checks.
import { chromium, devices, type Browser, type BrowserContext, type CDPSession, type Page, type Worker } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { PageNetwork } from './network';
import { clockOffset, mapServerClock, type ClientChecks, type TimeRange } from './freshness';
import { blockedHostPatterns } from './target-guards';

export type ExpectedMarker = { id: string; name: string; status: string; latitude: number; longitude: number };
export type PreparedExpected = { marker?: ExpectedMarker; markerNames?: string[]; markers?: ExpectedMarker[]; headline?: string };
export type PreparedReading = { checks: ClientChecks; ready: boolean; visibleAt: number | null;
  currentResponses: number; pendingCurrentRequests: number; applicationEvents: number; socketMessages: number;
  openSockets: number; handshakenSockets: number; notificationObserved: boolean; withdrawn: boolean };
export type Probe = { arm: (expected: PreparedExpected, requireNew?: boolean, requireNotification?: boolean) => void;
  network: (pointer: unknown, ok: boolean, requestNonce: string) => void; read: () => PreparedReading; disconnect: () => void;
  receipt: (revision: string, stamp: number) => boolean };

// This function is serialized by Playwright. Keep all dependencies inside its body.
export function installPreparedProbe(options: { property: string }) {
  type Pointer = { protocol: number; revision: string; property: string; manifest: string;
    components: Record<string,string>; binding: { epoch: number; property: string; sourceRevision: string } };
  type Data = { property: { id: string; mapAllowed: boolean; [key:string]: unknown }; landing: { title: string; [key:string]: unknown };
    markers: ExpectedMarker[]; types: unknown[]; media: unknown[] };
  const w = window as unknown as Window & { __perfPrepared: Probe };
  const keys = ['markers','types','property','settings','branding','geometry','media','redirects'];
  const hash = /^[a-f0-9]{64}$/, rev = /^[1-9][0-9]{0,17}$/;
  const canonical = (v: unknown): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    const o = v as Record<string,unknown>;
    return '{' + Object.keys(o).sort().map(k => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
  };
  const digest = async (v: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(v)))))
    .map(v => v.toString(16).padStart(2,'0')).join('');
  const pointer = (v: unknown): Pointer => {
    const p = v as Pointer;
    if (p?.protocol !== 1 || typeof p.revision !== 'string' || !rev.test(p.revision) || p.property !== options.property ||
      typeof p.manifest !== 'string' || !hash.test(p.manifest) ||
      !p.components || Object.keys(p.components).length !== 8 || keys.some(k => typeof p.components[k] !== 'string' || !hash.test(p.components[k])) ||
      !Number.isSafeInteger(p.binding?.epoch) || p.binding.epoch < 0 || p.binding.property !== options.property ||
      typeof p.binding.sourceRevision !== 'string' || !/^(?:0|[1-9][0-9]{0,17})$/.test(p.binding.sourceRevision)) throw Error('invalid prepared pointer');
    return p;
  };
  const same = (a: Pointer | null,b: Pointer | null) => !!a && !!b && canonical(a) === canonical(b);
  const visible = (el: Element | null) => {
    if (!el) return false;
    const r=el.getBoundingClientRect();
    return r.width>0 && r.height>0 && r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth &&
      el.checkVisibility({opacityProperty:true,visibilityProperty:true});
  };
  const namesEqual = (a: string[],b: string[]) => {
    const expected=[...b].sort();return a.length===b.length && [...a].sort().every((v,i)=>v===expected[i]);
  };
  const empty = (): ClientChecks => ({currentChecked:false,versionMatched:false,bindingMatched:false,fieldsMatched:false,changedMediaDecoded:false,renderConfirmed:false});
  const networks = new Map<string,Pointer>();
  const requestModes = new Map<string,Pointer>();
  const sockets = new Set<WebSocket>();
  const handshaken=new WeakSet<WebSocket>();
  const visiblePointers=new Map<number,Pointer>();
  let currentNonce='',requestSequence=0,acceptedSequence=0;
  let current: Pointer|null=null, applied: Pointer|null=null, data: Data|null=null;
  let expected: PreparedExpected={}, baseRevision='', baseMessages=0, notificationRequired=false, contentVerified=false;
  let generation=0, applicationGeneration=0, pendingFrame=false, pendingPaint=false;
  let visibleAt:number|null=null, checks=empty(), currentResponses=0, pendingCurrentRequests=0, applicationEvents=0, socketMessages=0, withdrawn=false;
  const rawFetch=window.fetch;
  window.fetch=function(input:RequestInfo|URL,init?:RequestInit) {
    let currentRequest=false,nonce='',sequence=0;
    try{
      const url=new URL(input instanceof Request?input.url:String(input),location.href);
      currentRequest=url.origin===location.origin&&url.pathname==='/public/map/current.json';
      if(currentRequest){nonce=crypto.randomUUID();sequence=++requestSequence;
        const headers=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));
        headers.set('x-perf-current-observer',nonce);init={...init,headers};}
    }catch{}
    const promise=rawFetch.call(this,input,init);
    if(currentRequest){
      pendingCurrentRequests++;
      const noStore=(init?.cache??(input instanceof Request?input.cache:undefined))==='no-store';
      void promise.then(async response=>{
        if(!noStore||!response.ok||!response.headers.get('cache-control')?.includes('no-store'))return;
        const p=pointer(await response.clone().json());
        if(sequence<acceptedSequence)return;acceptedSequence=sequence;
        requestModes.set(p.manifest,p);current=p;currentNonce=nonce;currentResponses++;
      }).catch(()=>{}).finally(()=>{pendingCurrentRequests--;});
    }
    return promise;
  };
  const NativeSocket=window.WebSocket;
  class ObservedSocket extends NativeSocket {
    constructor(url:string|URL,protocols?:string|string[]) {
      super(url,protocols);
      const target=new URL(String(url),location.href);
      if(target.host===location.host&&['/public/site/events','/public/map/events'].includes(target.pathname)) {
        sockets.add(this);
        this.addEventListener('message',()=>{socketMessages++;handshaken.add(this);});
        this.addEventListener('close',()=>sockets.delete(this));
      }
    }
  }
  window.WebSocket=ObservedSocket;
  document.addEventListener('public-withdrawn',()=>{withdrawn=true;visibleAt=null;checks=empty();});
  document.addEventListener('public-data',event=>{
    const detail=(event as CustomEvent<{pointer:unknown;data:Data;geometry:unknown}>).detail;
    const token=++applicationGeneration;generation++;pendingPaint=false;contentVerified=false;visibleAt=null;checks=empty();applicationEvents++;
    void (async()=>{
      const p=pointer(detail.pointer), d=detail.data;
      if(d?.property?.id!==options.property || !Array.isArray(d.markers))return;
      const {mapAllowed,...property}=d.property;
      const values:Record<string,unknown>={markers:d.markers,types:d.types,property,settings:{mapAllowed},
        branding:{landing:d.landing},media:d.media,geometry:detail.geometry};
      const manifest={protocol:1,revision:p.revision,property:p.property,components:p.components};
      const valid=await digest(manifest)===p.manifest && (await Promise.all(Object.entries(values)
        .map(async([k,v])=>(await digest(v))===p.components[k]))).every(Boolean);
      if(token!==applicationGeneration)return;
      applied=p;data=d;contentVerified=valid;withdrawn=false;
    })().catch(()=>{});
  });
  function sample() {
    pendingFrame=false;
    const p=current, a=applied, d=data, root=document.documentElement;
    // A waitUntil:commit poll can precede creation of the document's <html>.
    if(!root){checks=empty();visibleAt=null;return;}
    const proof=networks.get(currentNonce);
    const currentChecked=!!p&&!!proof&&same(proof,p)&&same(requestModes.get(p.manifest)??null,p);
    const versionMatched=!!p && same(p,a) && root.dataset.publicVersion===p.revision &&
      (!baseRevision||BigInt(p.revision)>BigInt(baseRevision));
    const bindingMatched=!!p && p.property===options.property && root.dataset.publicBinding===String(p.binding.epoch);
    let fieldsMatched=!!d && contentVerified;
    if(d && fieldsMatched) {
      if(location.pathname==='/map') {
        const markerElements=Array.from(document.querySelectorAll<HTMLElement>('.leaflet-marker-icon,[data-perf-marker]'));
        const names=markerElements.map(el=>el.getAttribute('title')??el.getAttribute('alt')??'');
        fieldsMatched=namesEqual(names,d.markers.map(m=>m.name)) && (!expected.markerNames||namesEqual(names,expected.markerNames));
        const expectedMarkers=expected.markers??d.markers;
        fieldsMatched=fieldsMatched&&expectedMarkers.length===d.markers.length&&expectedMarkers.every(wanted=>{
          const actual=d!.markers.find(m=>m.id===wanted.id),pin=markerElements.find(el=>el.dataset.publicItem===wanted.id);
          return !!actual&&['name','status','latitude','longitude'].every(k=>actual[k as keyof ExpectedMarker]===wanted[k as keyof ExpectedMarker])&&
            !!pin&&pin.getAttribute('title')===wanted.name&&(pin.tagName!=='IMG'||pin.getAttribute('alt')===wanted.name)&&
            pin.querySelector('.pin')?.classList.contains(wanted.status)===true&&
            Number(pin.dataset.publicLatitude)===wanted.latitude&&Number(pin.dataset.publicLongitude)===wanted.longitude;
        });
        if(expected.marker) {
          const wanted=expected.marker, actual=d.markers.find(m=>m.id===wanted.id);
          const pin=markerElements.find(el=>el.dataset.publicItem===wanted.id);
          fieldsMatched=fieldsMatched && !!actual && ['name','status','latitude','longitude'].every(k=>
            actual[k as keyof ExpectedMarker]===wanted[k as keyof ExpectedMarker]) && !!pin &&
            pin.getAttribute('title')===wanted.name && (pin.tagName!=='IMG'||pin.getAttribute('alt')===wanted.name) &&
            pin.querySelector('.pin')?.classList.contains(wanted.status)===true &&
            Number(pin.dataset.publicLatitude)===wanted.latitude && Number(pin.dataset.publicLongitude)===wanted.longitude && visible(pin);
        }
      } else {
        const heading=document.querySelector('main h1,[data-perf-headline]');
        fieldsMatched=!!d.landing.title && heading?.textContent?.trim()===d.landing.title.trim() &&
          (!expected.headline||d.landing.title===expected.headline) && visible(heading);
      }
    }
    const candidate=root.dataset.publicVerified==='true' && currentChecked && versionMatched && bindingMatched && fieldsMatched &&
      (!notificationRequired||socketMessages>baseMessages);
    checks={currentChecked,versionMatched,bindingMatched,fieldsMatched,changedMediaDecoded:candidate,renderConfirmed:false};
    if(candidate && visibleAt===null && !pendingPaint) {
      pendingPaint=true;
      const token=generation, version=p?.revision;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        if(token!==generation)return;
        sample();
        pendingPaint=false;
        if(token===generation && current?.revision===version && document.documentElement.dataset.publicVerified==='true' &&
          checks.currentChecked&&checks.versionMatched&&checks.bindingMatched&&checks.fieldsMatched&&checks.changedMediaDecoded) {
          checks.renderConfirmed=true;visibleAt=performance.timeOrigin+performance.now();
          if(current)visiblePointers.set(visibleAt,current);
          if(visiblePointers.size>1000)visiblePointers.delete(visiblePointers.keys().next().value!);
        }
      }));
    } else if(!candidate) visibleAt=null;
    if(visibleAt!==null && candidate)checks.renderConfirmed=true;
  }
  w.__perfPrepared={
    arm(next,requireNew=false,requireNotification=false){expected=next;baseRevision=requireNew?(current?.revision??''):'';baseMessages=socketMessages;notificationRequired=requireNotification;visibleAt=null;pendingPaint=false;checks=empty();generation++;},
    network(value,ok,nonce){try{const p=pointer(value);if(ok&&/^[a-f0-9-]{36}$/.test(nonce)){networks.set(nonce,p);if(networks.size>300)networks.delete(networks.keys().next().value!);}}catch{}},
    read(){sample();return {checks:{...checks},ready:visibleAt!==null&&Object.values(checks).every(Boolean),visibleAt,
      currentResponses,pendingCurrentRequests,applicationEvents,socketMessages,
      openSockets:Array.from(sockets).filter(s=>s.readyState===NativeSocket.OPEN).length,
      handshakenSockets:Array.from(sockets).filter(s=>s.readyState===NativeSocket.OPEN&&handshaken.has(s)).length,
      notificationObserved:socketMessages>baseMessages,withdrawn};},
    disconnect(){for(const socket of Array.from(sockets))socket.close(1000,'network unavailable');},
    receipt(revision,stamp){const p=visiblePointers.get(stamp);return !!p&&rev.test(revision)&&BigInt(p.revision)>=BigInt(revision);},
  };
  const tick=()=>{if(!pendingFrame){pendingFrame=true;requestAnimationFrame(()=>{sample();tick();});}};tick();
}

export function preparedProbeScript(property:string) {
  const source=ts.createSourceFile('prepared-client.ts',fs.readFileSync(path.join(__dirname,'prepared-client.ts'),'utf8'),ts.ScriptTarget.ES2022,true);
  const fn=source.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='installPreparedProbe');
  if(!fn)throw Error('prepared probe source unavailable');
  const code=fn.getText(source).replace(/^export /,'')+';installPreparedProbe('+JSON.stringify({property})+');';
  return ts.transpileModule(code,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
}

export function observePreparedNetwork(context:BrowserContext,page:Page,origin:string,
  observed?:(pointer:unknown,colo:string|null)=>void,pending=new Set<Promise<void>>()) {
  const workers=new Map<Worker,Promise<void>>();
  const key=(p:unknown)=>{const v=p as {protocol?:unknown;revision?:unknown;property?:unknown;manifest?:unknown;binding?:unknown;components?:unknown};
    return JSON.stringify([v.protocol,v.revision,v.property,v.manifest,v.binding,v.components]);};
  const install=(worker:Worker)=>{
    try{if(new URL(worker.url()).origin!==origin)return;}catch{return;}
    if(workers.has(worker))return;
    const task=worker.evaluate(`(()=>{
      if(self.__perfOriginCurrent)return;
      const records=[];self.__perfOriginCurrent=records;
      const native=self.fetch;
      self.fetch=function(input,init){
        const promise=native.call(this,input,init);
        try{const url=new URL(input instanceof Request?input.url:String(input),self.location.href);
          const mode=init?.cache??(input instanceof Request?input.cache:undefined);
          const nonce=new Headers(init?.headers??(input instanceof Request?input.headers:undefined)).get('x-perf-current-observer');
          if(url.origin===self.location.origin&&url.pathname==='/public/map/current.json'&&mode==='no-store'&&nonce)
            void promise.then(async response=>{
              const target=new URL(response.url);
              if(response.status!==200||response.redirected||target.origin!==url.origin||target.pathname!==url.pathname||
                !response.headers.get('cache-control')?.includes('no-store'))return;
              const pointer=await response.clone().json();records.push({pointer,nonce});if(records.length>100)records.shift();
            }).catch(()=>{});
        }catch{}return promise;
      };
    })()` ).then(()=>{}).catch(()=>{});
    workers.set(worker,task);
  };
  context.on('serviceworker',install);for(const worker of context.serviceWorkers())install(worker);
  context.on('response',response=>{
    const task=(async()=>{
      const u=new URL(response.url());
      if(u.origin!==origin||u.pathname!=='/public/map/current.json'||response.status()!==200||response.request().serviceWorker())return;
      if(!(await response.headerValue('cache-control'))?.includes('no-store'))return;
      const nonce=(await response.request().allHeaders())['x-perf-current-observer'];
      if(!nonce||!/^[a-f0-9-]{36}$/.test(nonce))return;
      const pointer:unknown=await response.json();
      if(response.fromServiceWorker()){
        let proven=false;const deadline=Date.now()+1500;
        do{for(const [worker,installed] of Array.from(workers.entries())){await installed;
          const records=await worker.evaluate< {pointer:unknown;nonce:string}[]>('self.__perfOriginCurrent??[]').catch(()=>[]);
          if(records.some(r=>r.nonce===nonce&&key(r.pointer)===key(pointer))){proven=true;break;}}
          if(proven)break;await new Promise(resolve=>setTimeout(resolve,15));
        }while(Date.now()<deadline);
        if(!proven)return;
      }
      const ray=await response.headerValue('cf-ray'),suffix=ray?.split('-').at(-1);
      observed?.(pointer,suffix&&/^[A-Z]{3}$/.test(suffix)?suffix:null);
      await page.evaluate(({pointer,nonce})=>{
        (window as unknown as {__perfPrepared?:Probe}).__perfPrepared?.network(pointer,true,nonce);
      },{pointer,nonce});
    })().catch(()=>{});
    pending.add(task);void task.finally(()=>pending.delete(task));
  });
}

const now=()=>performance.timeOrigin+performance.now();
export class PreparedClient {
  private offset:TimeRange={lowerMs:0,upperMs:0};
  private forbidden=0;
  private hashes=new Set<string>();
  private unchangedHashes=new Set<string>();
  private colo='unknown';
  private cdp!:CDPSession;
  private network!:PageNetwork;
  private readonly pending=new Set<Promise<void>>();
  private constructor(readonly context:BrowserContext,readonly page:Page,readonly origin:string){}
  static async create(browser:Browser,origin:string,property:string,profile:'desktop'|'mobile4g') {
    const context=await browser.newContext(profile==='mobile4g'?{...devices['Pixel 7'],viewport:{width:393,height:851},acceptDownloads:false}
      :{viewport:{width:1150,height:850},deviceScaleFactor:1,acceptDownloads:false});
    await context.addInitScript({content:preparedProbeScript(property)});
    const page=await context.newPage(),client=new PreparedClient(context,page,origin);
    client.cdp=await context.newCDPSession(page);client.network=new PageNetwork(client.cdp,context);
    await client.cdp.send('Network.enable');
    const blocked=blockedHostPatterns('update-cache');
    await client.cdp.send('Network.setBlockedURLs',{urls:blocked.flatMap(h=>['*://'+h+'/*','*/_next/image?*'+h+'*'])});
    const patterns=blocked.map(h=>new RegExp('^'+h.split('*').map(s=>s.replaceAll('.','\\.')).join('.*')+'$','i'));
    context.on('request',request=>{try{const u=new URL(request.url()),nested=u.pathname==='/_next/image'?u.searchParams.get('url'):null;
      if(patterns.some(p=>p.test(u.hostname))||nested&&patterns.some(p=>p.test(new URL(nested,u.origin).hostname)))client.forbidden++;
    }catch{}});
    observePreparedNetwork(context,page,origin,(pointer,colo)=>{
      const components=(pointer as {components?:Record<string,string>}).components;
      if(components)client.hashes=new Set(Object.entries(components).filter(([kind])=>kind!=='markers').map(([,hash])=>hash));
      if(colo)client.colo=colo;
    },client.pending);
    if(profile==='mobile4g') {
      await client.cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:1600000/8,uploadThroughput:750000/8,connectionType:'cellular4g'});
      await client.cdp.send('Emulation.setCPUThrottlingRate',{rate:4});
    }
    return client;
  }
  async goto(route:'/map'|'/') {
    const response=await this.page.goto(new URL(route,this.origin).href,{waitUntil:'commit',timeout:90000});
    if(!response||new URL(response.url()).origin!==this.origin||![200,503].includes(response.status()))throw Error('public navigation failed');
    await this.calibrate();
  }
  async calibrate() {
    const send=now(),remote=await this.page.evaluate(()=>performance.timeOrigin+performance.now()),receive=now();
    this.offset=clockOffset(send,receive,remote);
  }
  async arm(expected:PreparedExpected,requireNew=false,requireNotification=false) {this.unchangedHashes=new Set(this.hashes);await this.page.evaluate(({expected,requireNew,requireNotification})=>(window as unknown as {__perfPrepared:Probe}).__perfPrepared.arm(expected,requireNew,requireNotification),{expected,requireNew,requireNotification});}
  async reading() {return this.page.evaluate(()=>(window as unknown as {__perfPrepared:Probe}).__perfPrepared.read());}
  async receiptMatches(revision:string,stamp:number) {return this.page.evaluate(({revision,stamp})=>
    (window as unknown as {__perfPrepared:Probe}).__perfPrepared.receipt(revision,stamp),{revision,stamp});}
  visibleRange(stamp:number) {return mapServerClock(stamp,this.offset);}
  async wait(timeoutMs=30000) {
    const end=now()+timeoutMs;
    let reading:PreparedReading|null=null;
    while(now()<end) {reading=await this.reading();if(reading.ready)return {reading,timedOut:false};await new Promise(r=>setTimeout(r,20));}
    return {reading:reading??await this.reading(),timedOut:true};
  }
  async settledSockets(timeoutMs=30000) {
    const deadline=now()+timeoutMs;
    while(now()<deadline){const r=await this.reading();
      if(r.ready&&r.openSockets===2&&r.handshakenSockets===2&&r.pendingCurrentRequests===0)return;
      await new Promise(resolve=>setTimeout(resolve,25));}
    throw Error('connected socket handshake did not settle');
  }
  async offline() {await this.context.setOffline(true);await this.page.evaluate(()=>{(window as unknown as {__perfPrepared:Probe}).__perfPrepared.disconnect();window.dispatchEvent(new Event('offline'));});}
  async online() {await this.context.setOffline(false);await this.page.evaluate(()=>window.dispatchEvent(new Event('online')));}
  unchangedBytes(start:number,end:number) {return this.network.unchangedPublicBytes(this.unchangedHashes,start,end);}
  locationColo() {return this.colo;}
  report(start:number,end:number) {if(this.forbidden)throw Error('forbidden dependency observed');return this.network.report(start,end);}
  async close() {await this.context.close();await Promise.allSettled(this.pending);}
}
export async function launchPreparedBrowser() {return chromium.launch({headless:true,args:['--disable-breakpad']});}
