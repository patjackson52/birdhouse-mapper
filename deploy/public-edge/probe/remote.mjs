// Node22 one-shot HTTP probe for a real second network origin. Never a Worker,
// browser keep-alive, backend warm-up, or source of business-record artifacts.
import { createHash } from 'node:crypto';
const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const colos=new Set();
const request=async(path,method='GET')=>{
  const response=await fetch(origin+path,{method,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000),headers:{'user-agent':'Fairbanks-Public-Cache-Probe/1.0'}});
  const colo=response.headers.get('cf-ray')?.split('-').at(-1);if(colo&&/^[A-Z]{3}$/.test(colo))colos.add(colo);
  return response;
};
const hash=text=>createHash('sha256').update(text).digest('hex');
try{
 const current=await request('/public/map/current.json');
 if(current.status!==200)throw Error('Current unavailable');
 const pointer=await current.json();
 if(pointer.protocol!==1||!/^[a-f0-9]{64}$/.test(pointer.manifest))throw Error('Invalid pointer');
 const componentNames=['branding','geometry','markers','media','property','redirects','settings','types'];
 if(!pointer.components||Object.keys(pointer.components).sort().join(',')!==componentNames.join(',')||!Object.values(pointer.components).every(value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)))throw Error('Invalid components');
 const body=await request('/public/map/body/'+pointer.manifest+'.json');
 const text=await body.text(),manifest=JSON.parse(text);
 const markers=await request('/public/map/body/'+pointer.components.markers+'.json');
 const markerText=await markers.text();
 const document=await request('/map','HEAD');
 const cacheStatuses=[body.headers.get('x-public-body-cache'),markers.headers.get('x-public-body-cache')];
 const checks={currentNoStore:current.headers.get('cache-control')==='no-store',manifestImmutable:(body.headers.get('cache-control')??'').includes('immutable'),
   componentImmutable:(markers.headers.get('cache-control')??'').includes('immutable'),manifestHashMatches:hash(text)===pointer.manifest,componentHashMatches:hash(markerText)===pointer.components.markers,
   currentBodyVersionMatches:manifest.revision===pointer.revision&&manifest.property===pointer.property,
   preparedHtml:document.status===200&&document.headers.get('x-public-prepared')==='1'&&(document.headers.get('cache-control')??'').includes('no-store'),
   bodiesAvailable:body.status===200&&markers.status===200,cacheStatusesValid:cacheStatuses.every(value=>['HIT','MISS'].includes(value))};
 console.log(JSON.stringify({schema:1,proof:'remote-http-public-cache-v1',networkOrigin:'gcp-us-east1',colos:[...colos],...checks,
   immutableCacheStatuses:cacheStatuses,publicBodiesOnly:true,passed:Object.values(checks).every(Boolean)}));

}catch{
 console.log(JSON.stringify({schema:1,proof:'remote-http-public-cache-v1',networkOrigin:'gcp-us-east1',colos:[...colos],passed:false}));process.exitCode=1;
}
