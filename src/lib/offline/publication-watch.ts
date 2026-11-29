import { nativeBrowserHost } from '../public-cache/site';

/** Notification-only bridge. It never supplies public data to private Dexie.
 * The caller revalidates through its existing account-bound RLS client. */
export type PublicationNotice={revision:string;components:Record<string,string>;withdrawn:boolean};
export function watchPublicProperty(propertyId:string,onChange:(notice:PublicationNotice)=>void){
 if(typeof window==='undefined'||location.origin!=='https://'+nativeBrowserHost())return ()=>{};
 let stopped=false,socket:WebSocket|undefined,timer:ReturnType<typeof setTimeout>|undefined;
 let seen:string|null=null,matched=false,checking=false,again=false;
 async function check(){
  if(stopped||document.hidden||!navigator.onLine)return;
  if(checking){again=true;return;}checking=true;
  try{
   const response=await fetch('/public/map/current.json',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
   if(!response.ok){if(matched&&[401,403,404,410].includes(response.status)&&seen!=='withdrawn'){seen='withdrawn';onChange({revision:'withdrawn',components:{},withdrawn:true});}return;}
   const p:unknown=await response.json();if(!p||typeof p!=='object')return;
   const pointer=p as {property?:unknown;revision?:unknown;components?:unknown};
   if(pointer.property!==propertyId||typeof pointer.revision!=='string'||!/^[1-9][0-9]{0,17}$/.test(pointer.revision)||!pointer.components||typeof pointer.components!=='object')return;
   matched=true;const changed=seen!==null&&seen!==pointer.revision;seen=pointer.revision;
   if(changed)onChange({revision:pointer.revision,components:pointer.components as Record<string,string>,withdrawn:false});
  }catch{/* No fresh private authorization or data is inferred from failure. */}
  finally{checking=false;if(again){again=false;void check();}}
 }
 function connect(){
  if(stopped||document.hidden||!navigator.onLine||socket&&socket.readyState<=1)return;
  socket=new WebSocket('wss://'+location.host+'/public/site/events?last='+encodeURIComponent(seen??''));
  socket.onmessage=event=>{try{if(!JSON.parse(event.data).pending)void check();}catch{}};
  socket.onopen=()=>void check();socket.onerror=()=>socket?.close();socket.onclose=()=>{socket=undefined;if(!stopped&&!document.hidden&&navigator.onLine)timer=setTimeout(connect,2000);};
 }
 const resume=()=>{if(document.hidden){socket?.close();}else{connect();void check();}};
 window.addEventListener('online',resume);window.addEventListener('focus',resume);document.addEventListener('visibilitychange',resume);
 connect();void check();
 return()=>{stopped=true;clearTimeout(timer);socket?.close();window.removeEventListener('online',resume);window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);};
}
