import {EventEmitter} from 'node:events';
import {describe,it,expect,vi} from 'vitest';
import type {CDPSession,BrowserContext} from '@playwright/test';
import {PageNetwork} from './network';
const hash='a'.repeat(64);
function fixture(worker=false,cache=false) {
  const cdp=new EventEmitter(),ctx=new EventEmitter(),network=new PageNetwork(cdp as unknown as CDPSession,ctx as unknown as BrowserContext);
  cdp.emit('Network.requestWillBeSent',{requestId:'synthetic',wallTime:1,timestamp:1,request:{url:'https://fixture.invalid/public/map/body/'+hash+'.json',headers:{}},initiator:{type:'script'},type:'Fetch'});
  cdp.emit('Network.responseReceived',{requestId:'synthetic',timestamp:1.01,response:{status:200,headers:{'cache-control':'public, immutable'},fromServiceWorker:worker,fromDiskCache:cache}});
  cdp.emit('Network.loadingFinished',{requestId:'synthetic',timestamp:1.02,encodedDataLength:343});
  return {network,ctx};
}
describe('unchanged immutable public transfer accounting',()=>{
  it('counts only selected hash bodies and excludes browser-cache/service-worker envelopes',()=>{
    expect(fixture().network.unchangedPublicBytes(new Set([hash]),900,1100)).toBe(343);
    expect(fixture().network.unchangedPublicBytes(new Set(),900,1100)).toBe(0);
    expect(fixture(true).network.unchangedPublicBytes(new Set([hash]),900,1100)).toBe(0);
    expect(fixture(false,true).network.unchangedPublicBytes(new Set([hash]),900,1100)).toBe(0);
    expect(JSON.stringify(fixture().network.report(900,1100))).not.toContain(hash);
  });
  it('counts an underlying worker network fetch once rather than its page envelope',async()=>{
    const clock=vi.spyOn(Date,'now').mockReturnValue(1000);
    try {
      const {network,ctx}=fixture(true);
      ctx.emit('request',{serviceWorker:()=>({}),url:()=> 'https://fixture.invalid/public/map/body/'+hash+'.json',resourceType:()=> 'fetch',
        response:async()=>({finished:async()=>{}}),timing:()=>({startTime:1000,responseEnd:20}),sizes:async()=>({responseBodySize:320,responseHeadersSize:23})});
      await new Promise(resolve=>setImmediate(resolve));
      expect(network.unchangedPublicBytes(new Set([hash]),900,1100)).toBe(343);
    } finally {clock.mockRestore();}
  });
});
