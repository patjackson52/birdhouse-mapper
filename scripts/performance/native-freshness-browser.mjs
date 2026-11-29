import{chromium}from'@playwright/test';import{readFile}from'node:fs/promises';import{createInterface}from'node:readline/promises';
process.umask(0o077);const c=JSON.parse(await readFile('/Volumes/FairbanksMigration/ui-cache/native-timing-fixture.json','utf8')),origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP *supabase.co ~NOTFOUND, MAP www.fairbankseagle.org ~NOTFOUND, MAP *vercel.app ~NOTFOUND']});let context;
const lines=createInterface({input:process.stdin,terminal:false});
function observe({id,initial}){let latest=null,expected=initial,visible=null,push=0,pushBase=0,generation=0,paintPending=false,socketReady=false,handshaken=false;const events=[];const raw=window.fetch,Socket=window.WebSocket;
 window.WebSocket=class extends Socket{constructor(...args){super(...args);this.addEventListener('open',()=>{socketReady=true;});this.addEventListener('close',()=>{socketReady=false;});this.addEventListener('message',event=>{push++;try{const v=JSON.parse(event.data);if(typeof v.binding?.sourceRevision==='string')handshaken=true;events.push({sequence:push,revision:v.binding?.sourceRevision,pending:v.pending===true});}catch{}});}};
 window.fetch=function(input,init){const promise=raw.call(this,input,init),url=new URL(input instanceof Request?input.url:String(input),location.href);
  if(url.origin===location.origin&&url.pathname==='/public/ui/current.json'&&init?.cache==='no-store')void promise.then(async r=>{if(r.status===200&&r.headers.get('cache-control')?.includes('no-store')){const v=await r.clone().json();if(r.headers.get('x-public-revision')===v.revision)latest=v;}}).catch(()=>{});return promise;};
 const shown=node=>{const r=node.getBoundingClientRect();return r.width>0&&r.height>0&&node.checkVisibility({visibilityProperty:true,opacityProperty:true});};
 function matches(){return latest?.rows?.items?.some(v=>v.id===id&&v.name===expected)&&document.documentElement.getAttribute('data-native-public')===latest.build&&document.querySelectorAll('.leaflet-marker-icon').length===8&&Array.from(document.querySelectorAll('h1,h2,h3')).some(n=>n.textContent?.trim()===expected&&shown(n));}
 function frame(){if(visible===null&&!paintPending&&matches()){paintPending=true;const observedGeneration=generation;requestAnimationFrame(()=>requestAnimationFrame(()=>{paintPending=false;if(visible===null&&generation===observedGeneration&&matches())visible=performance.timeOrigin+performance.now();}));}requestAnimationFrame(frame);}requestAnimationFrame(frame);
 window.__nativeTiming={arm(name){if(!socketReady||!handshaken)throw Error('Socket was not established before arming');generation++;expected=name;visible=null;pushBase=push;},read(){return{socketReady,handshaken,visibleAt:visible,currentMatched:latest?.rows?.items?.some(v=>v.id===id&&v.name===expected)===true,pushObserved:events.some(e=>e.sequence>pushBase&&e.revision===latest?.revision&&!e.pending),revision:latest?.revision??null};}};
}
try{
 context=await browser.newContext({viewport:{width:1150,height:850}});await context.addInitScript(observe,{id:c.id,initial:c.name});const page=await context.newPage();
 await page.goto(origin+'/map?item='+c.id,{waitUntil:'domcontentloaded',timeout:60000});
 const wait=async()=>{const until=Date.now()+45000;while(Date.now()<until){const value=await page.evaluate(()=>window.__nativeTiming.read());if(value.visibleAt!==null&&value.socketReady&&value.handshaken)return value;await new Promise(r=>setTimeout(r,25));}throw Error('Native current/detail propagation timed out');};
 await wait();console.log(JSON.stringify({ready:true}));
 for await(const line of lines){const input=JSON.parse(line);if(input.action==='close')break;
  if(input.action==='arm'){await page.evaluate(name=>window.__nativeTiming.arm(name),input.name);console.log(JSON.stringify({armed:true}));}
  else if(input.action==='observe'){const value=await wait();console.log(JSON.stringify({observed:true,...value}));}
 }
}finally{lines.close();await context?.close();await browser.close();}
