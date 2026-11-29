// This function is also serialized into the anonymous browser review context.
// Opaque responses are classified from their request key/type, never their URL or headers.
export async function inspectCacheStorage({storage=caches,origin=location.origin}={}){
 const counts={forbidden:0,tiles:0,opaqueTiles:0,code:0,shell:0,publicDocuments:0,current:0,bodies:0,rejected:{}};
 const reject=category=>{counts.forbidden++;counts.rejected[category]=(counts.rejected[category]??0)+1;};
 function codeAsset(u){return u.origin===origin&&!u.search&&(
  /^\/_edge\/static\/(?:map|intent|offline|live)-[A-Z0-9]{8}\.js$/.test(u.pathname)||
  /^\/_edge\/static\/(?:site|workspace)-[A-Z0-9]{8}\.css$/.test(u.pathname)||
  /^\/_next\/static\/css\/[a-f0-9]{16,64}\.css$/.test(u.pathname)||
  /^\/_next\/static\/chunks\/(?:(?:[a-z0-9_@.()~-]|%5[bBdD])+\/)*(?:[a-z0-9_-]+-)?[a-f0-9]{16,64}\.js$/i.test(u.pathname));}
 function publicTile(u){
  if(u.protocol!=='https:'||u.port||u.search||u.username||u.password)return false;
  if(/^(?:[abc]\.)?tile\.(?:openstreetmap|opentopomap)\.org$/.test(u.hostname))return /^\/\d{1,2}\/\d+\/\d+\.png$/.test(u.pathname);
  if(/^(?:[abcd]\.)?basemaps\.cartocdn\.com$/.test(u.hostname))return /^\/(?:rastertiles\/voyager|light_all|dark_all)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.png$/.test(u.pathname);
  if(u.hostname==='tiles.stadiamaps.com')return /^\/tiles\/(?:outdoors|alidade_smooth|alidade_smooth_dark|stamen_watercolor)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.(?:png|jpg)$/.test(u.pathname);
  return u.hostname==='server.arcgisonline.com'&&/^\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/\d{1,2}\/\d+\/\d+$/.test(u.pathname);
 }
 for(const name of await storage.keys()){
  const cache=await storage.open(name);
  for(const request of await cache.keys()){
   const u=new URL(request.url),response=await cache.match(request);
   if(/^\/public\/(?:map|site)\/current\.json$/.test(u.pathname))counts.current++;
   if(/^\/public\/map\/body\//.test(u.pathname))counts.bodies++;
   if(['authorization','rsc','next-action'].some(header=>request.headers.has(header))){reject('sensitive_request_headers');continue;}
   if(publicTile(u)){
    if(response?.type==='opaque'){counts.tiles++;counts.opaqueTiles++;continue;}
    if(response?.status===200&&!response.redirected&&/^image\//.test(response.headers.get('content-type')??'')){counts.tiles++;continue;}
    reject('public_tile_response_mismatch');continue;
   }
   if(u.origin!==origin){reject('external_noneligible_key');continue;}
   if(name==='experiment-offline-workspace-v1'&&u.pathname==='/_edge/offline/shell'&&!u.search){
    const allowed=['x-offline-shell','x-offline-script','x-offline-style'];
    if(response?.status===204&&[...response.headers.keys()].every(header=>allowed.includes(header))&&
     response.headers.get('x-offline-shell')==='1'&&/^\/_edge\/static\/offline-[A-Z0-9]{8}\.js$/.test(response.headers.get('x-offline-script')??'')&&
     /^\/_edge\/static\/workspace-[A-Z0-9]{8}\.css$/.test(response.headers.get('x-offline-style')??'')){counts.shell++;continue;}
    reject('offline_shell_metadata_mismatch');continue;
   }
   if(name==='fairbanks-public-prepared-v1'&&['/','/map'].includes(u.pathname)&&!u.search){
    if(response?.status===200&&!response.redirected&&response.headers.get('x-public-prepared')==='1'&&
     /^[1-9][0-9]{0,17}$/.test(response.headers.get('x-public-revision')??'')&&response.headers.get('content-type')?.startsWith('text/html')&&!response.headers.has('set-cookie')){
     counts.publicDocuments++;continue;
    }reject('public_document_metadata_mismatch');continue;
   }
   if(codeAsset(u)){
    const mime=response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const policy=(response?.headers.get('cache-control')??'').toLowerCase().split(',').map(value=>value.trim());
    const varies=(response?.headers.get('vary')??'').toLowerCase().split(',').map(value=>value.trim());
    const privateCDN=['cdn-cache-control','cloudflare-cdn-cache-control'].some(header=>/(?:private|no-store|no-cache)/i.test(response?.headers.get(header)??''));
    if(response?.status===200&&!response.redirected&&!response.headers.has('set-cookie')&&!privateCDN&&
     (u.pathname.endsWith('.css')?mime==='text/css':mime==='application/javascript'||mime==='text/javascript')&&
     varies.every(value=>value===''||value==='accept-encoding')&&policy.includes('public')&&policy.includes('immutable')&&
     !policy.some(value=>/^(?:private|no-cache|no-store)(?:=|$)/.test(value))){counts.code++;continue;}
    reject('immutable_code_policy_mismatch');continue;
   }
   reject(/^\/public\/(?:map|site)\/current\.json$/.test(u.pathname)?'cached_current_authority':/^\/public\/map\/body\//.test(u.pathname)?'cached_public_body':'same_origin_noneligible_key');
  }
 }
 return counts;
}
