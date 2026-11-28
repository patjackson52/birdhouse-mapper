// Pure local verification of the review scanner: no browser, network or real records.
import assert from 'node:assert/strict';
import {inspectCacheStorage} from './cache-scan.mjs';
const origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const response=(headers={},status=200)=>({status,type:'basic',redirected:false,headers:new Headers(headers)});
const immutable=(mime='application/javascript')=>response({'content-type':mime,'cache-control':'public,max-age=31536000,immutable'});
const opaque={status:0,type:'opaque',redirected:false,get headers(){throw Error('Opaque response headers must remain uninspected');}};
const request=(path,headers={})=>({url:new URL(path,origin).href,headers:new Headers(headers)});
const document=()=>response({'content-type':'text/html; charset=utf-8','x-public-prepared':'1','x-public-revision':'123'});
const shell=()=>response({'x-offline-shell':'1','x-offline-script':'/_edge/static/offline-A1B2C3D4.js','x-offline-style':'/_edge/static/workspace-A1B2C3D4.css'},204);
function storage(rows){return{keys:async()=>[...new Set(rows.map(row=>row[0]))],open:async name=>({keys:async()=>rows.filter(row=>row[0]===name).map(row=>row[1]),match:async req=>rows.find(row=>row[0]===name&&row[1]===req)?.[2]})};}
const good=[
 ['experiment-immutable-code',request('/_edge/static/map-A1B2C3D4.js'),immutable()],
 ['experiment-immutable-code',request('/_edge/static/workspace-A1B2C3D4.css'),immutable('text/css')],
 ['old-code-cache',request('/_next/static/css/abcdef0123456789.css'),immutable('text/css')],
 ['old-code-cache',request('/_next/static/chunks/app/%5Bslug%5D/page-abcdef0123456789.js'),immutable()],
 ['experiment-offline-workspace-v1',request('/_edge/offline/shell'),shell()],
 ['fairbanks-public-prepared-v1',request('/map'),document()],
 ['fairbanks-public-prepared-v1',request('/'),document()],
 ['map-tiles',request('https://tile.openstreetmap.org/10/1/2.png'),opaque],
 ['legacy-public-tiles',request('https://a.tile.opentopomap.org/10/1/2.png'),opaque],
];
const accepted=await inspectCacheStorage({storage:storage(good),origin});
assert.deepEqual({forbidden:accepted.forbidden,code:accepted.code,shell:accepted.shell,docs:accepted.publicDocuments,tiles:accepted.tiles},
 {forbidden:0,code:4,shell:1,docs:2,tiles:2});
const bad=[
 ['untrusted',request('/public/map/current.json'),response()],
 ['untrusted',request('/public/map/body/'+'a'.repeat(64)+'.json'),response()],
 ['untrusted',request('/account'),response({'content-type':'text/html'})],
 ['untrusted',request('/private-photo.png'),response({'content-type':'image/png'})],
 ['map-tiles',request('https://tile.openstreetmap.org.evil.invalid/10/1/2.png'),opaque],
 ['map-tiles',request('https://tile.openstreetmap.org/10/1/2.png?token=synthetic'),opaque],
 ['map-tiles',request('https://tile.openstreetmap.org/10/1/2.png',{authorization:'synthetic'}),opaque],
 ['experiment-immutable-code',request('/_edge/static/map-A1B2C3D4.js'),response({'content-type':'application/javascript','cache-control':'private,immutable'})],
 ['fairbanks-public-prepared-v1',request('/map'),response({'content-type':'text/html','x-public-prepared':'1','x-public-revision':'123','set-cookie':'synthetic=1'})],
 ['experiment-offline-workspace-v1',request('/_edge/offline/shell'),response({'x-offline-shell':'1'},204)],
];
const rejected=await inspectCacheStorage({storage:storage(bad),origin});
assert.equal(rejected.forbidden,bad.length);assert.equal(rejected.current,1);assert.equal(rejected.bodies,1);
assert.equal(Object.values(rejected.rejected).reduce((sum,count)=>sum+count,0),bad.length);
console.log(JSON.stringify({passed:true,pure_local:true,legitimate_entries_accepted:good.length,forbidden_entries_rejected:bad.length,opaque_headers_never_inspected:true}));
