import {describe,it,expect,vi} from 'vitest';
import {installPreparedProbe,type Probe} from './prepared-client';
describe('prepared observer before HTML parser creates the root',()=>{
 it('reports not-ready during the navigation commit gap without throwing or fetching',()=>{
  const root=document.documentElement,nativeSocket=window.WebSocket,nativeFetch=window.fetch;
  const raf=vi.spyOn(window,'requestAnimationFrame').mockReturnValue(1);
  const fetch=vi.fn();window.fetch=fetch;
  try{root.remove();installPreparedProbe({property:'11111111-1111-4111-8111-111111111111'});
   const probe=(window as unknown as {__perfPrepared:Probe}).__perfPrepared;
   expect(()=>probe.read()).not.toThrow();
   expect(probe.read().ready).toBe(false);expect(probe.read().checks.fieldsMatched).toBe(false);
   expect(fetch).not.toHaveBeenCalled();
  }finally{document.append(root);window.WebSocket=nativeSocket;window.fetch=nativeFetch;raf.mockRestore();delete(window as unknown as {__perfPrepared?:Probe}).__perfPrepared;}
 });
});
