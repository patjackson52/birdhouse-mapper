import{readFile}from'node:fs/promises';
import{join}from'node:path';
import{createInterface}from'node:readline/promises';
import{chromium}from'@playwright/test';
const dir=process.argv[2],c=JSON.parse(await readFile(join(dir,'config.json'),'utf8'));
const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const input=createInterface({input:process.stdin,terminal:false}),lines=input[Symbol.asyncIterator]();
let browser,phase='target';const colos=new Set();
const check=x=>{if(!x)throw Error('Declared check failed');};
async function gate(name){console.log(JSON.stringify({gate:name}));const next=await lines.next();check(!next.done);return JSON.parse(next.value);}
async function until(test,timeout=30000){const end=Date.now()+timeout;while(Date.now()<end){if(await test())return;await new Promise(r=>setTimeout(r,100));}throw Error('Deadline');}
async function ready(p,name){await until(()=>p.evaluate(({item,name})=>document.documentElement.dataset.publicVerified==='true'&&document.querySelector('[data-public-item="'+item+'"]')?.title===name,{item:c.item,name}));}
const popup=p=>p.locator('.leaflet-popup-content a[href*="'+c.item+'"]').count().then(n=>n===1);
try{
 check('https://'+c.host===origin);
 browser=await chromium.launch({headless:true,executablePath:process.env.REVIEW_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const context=await browser.newContext();
 context.on('response',async response=>{try{if(new URL(response.url()).origin===origin){const suffix=(await response.headerValue('cf-ray'))?.split('-').at(-1);if(/^[A-Z]{3}$/.test(suffix??''))colos.add(suffix);}}catch{}});
 await context.route('**/*',route=>{const u=new URL(route.request().url());return u.origin===origin||/^(?:[abc]\.)?tile\.openstreetmap\.org$/.test(u.hostname)?route.continue():route.abort();});
 const pending=await context.newPage();const next=await gate('begin-held');
 phase='pending_document';const response=await pending.goto(origin+'/map?item='+c.item,{waitUntil:'domcontentloaded'});
 check(response?.status()===503&&await pending.locator('[data-public-item]').count()===0);
 await gate('finish-held');phase='pending_deep_popup';await ready(pending,next.name);await until(()=>popup(pending),3000);
 check(await pending.locator('.leaflet-popup-content strong').textContent()===next.name);
 phase='dismiss_then_update';await pending.locator('.leaflet-popup-close-button').click();await until(async()=>await pending.locator('.leaflet-popup').count()===0);
 const changed=await gate('dismissed-edit');await ready(pending,changed.name);await new Promise(r=>setTimeout(r,350));
 check(await pending.locator('.leaflet-popup').count()===0);
 phase='fresh_direct_popup';const after=await context.newPage();const fresh=await after.goto(origin+'/map?item='+c.item,{waitUntil:'domcontentloaded'});check(fresh?.status()===200);
 await ready(after,changed.name);await until(()=>popup(after),3000);
 console.log(JSON.stringify({passed:true,pending_deep_link_caught_up:true,pending_item_popup_opened:true,selected_popup_value_correct:true,
  dismissed_popup_not_reopened_after_later_update:true,fresh_direct_popup_still_correct:true,observedColos:[...colos].sort()}));
}catch{console.log(JSON.stringify({failed:phase}));process.exitCode=1;}
finally{await browser?.close();input.close();}
