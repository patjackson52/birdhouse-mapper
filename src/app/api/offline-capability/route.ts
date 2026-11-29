import { createHash } from 'node:crypto';
import { createClient } from '@/lib/supabase/server';
import { getTenantContext } from '@/lib/tenant/server';
import type { OfflineCapabilityRecord } from '@/lib/offline/account-types';

export const dynamic='force-dynamic';
export const runtime='nodejs';

export async function GET(request:Request) {
  const headers={'Cache-Control':'private, no-store'};
  if (process.env.FAIRBANKS_PUBLIC_EDGE_ENABLED!=='true') return new Response(null,{status:404,headers});
  try {
    const client=createClient();
    const {data:{user},error:userError}=await client.auth.getUser();
    if (userError || !user) return new Response(null,{status:401,headers});
    const {data:{session}}=await client.auth.getSession();
    if (!session || session.user.id!==user.id) return new Response(null,{status:401,headers});
    const tenant=await getTenantContext();
    if (!tenant.orgId) return new Response(null,{status:403,headers});
    const propertyResult=await client.rpc('offline_field_properties');
    const properties=propertyResult.data as Array<{id:string;org_id:string;name:string;slug:string;
      map_default_lat:number|null;map_default_lng:number|null;map_default_zoom:number|null}>|null;
    if (propertyResult.error || !Array.isArray(properties) || properties.length>100 ||
        properties.some(property=>property.org_id!==tenant.orgId)) throw new Error('Scope unavailable');
    const now=Date.now(),fingerprint=createHash('sha256').update(session.access_token).digest('hex');
    const profile=await client.from('users').select('is_temporary,session_expires_at,is_platform_admin').eq('id',user.id).single();
    if (profile.error || !profile.data) throw new Error('Profile lifetime unavailable');
    let profileUntil=now+7*86400000;
    if (profile.data.is_temporary) {
      profileUntil=Date.parse(profile.data.session_expires_at??'');
      if (!Number.isFinite(profileUntil) || profileUntil<=now) return new Response(null,{status:403,headers});
    }
    const records:OfflineCapabilityRecord[]=[];
    let totalItems=0;
    for (const property of properties??[]) {
      const scope=await client.rpc('offline_field_scope',{p_property_id:property.id});
      if (scope.error) throw new Error('Private scope unavailable');
      const value:unknown=scope.data;
      if (!value || typeof value!=='object' || !('canSave' in value) || value.canSave!==true) continue;
      if (!('canEditAny' in value) || typeof value.canEditAny!=='boolean' ||
          !('canCreate' in value) || typeof value.canCreate!=='boolean' ||
          !('expiresAt' in value) || typeof value.expiresAt!=='number' || !Number.isFinite(value.expiresAt))
        throw new Error('Invalid private scope');
      const expiresAt=Math.min(now+7*86400000,profileUntil,value.expiresAt);
      if (expiresAt<=now) continue;
      const view=await client.rpc('check_permission',{p_user_id:user.id,p_property_id:property.id,p_category:'items',p_action:'view'});
      if (view.error) throw new Error('Private view permission unavailable');
      if (view.data!==true) continue;
      const items:OfflineCapabilityRecord['items']=[];
      let after:string|null=null,expected:number|null=null;
      for (;;) {
        let page=client.from('items').select('id,name,status,latitude,longitude,item_type_id,created_by',{count:'exact'})
          .eq('org_id',property.org_id).eq('property_id',property.id).neq('status','removed').order('id').limit(500);
        if (after) page=page.gt('id',after);
        const result=await page;
        if (result.error || result.count===null) throw new Error('Item projection unavailable');
        if (expected===null) expected=result.count;
        if (expected+totalItems>5000) throw new Error('Offline projection exceeds limit');
        const rows=result.data??[];items.push(...rows);
        if (items.length===expected) break;
        if (!rows.length || items.length>expected) throw new Error('Projection changed during pagination');
        after=rows[rows.length-1].id;
      }
      totalItems+=items.length;
      const [{data:canEditAny,error:editError},{data:canCreate,error:createError}]=await Promise.all([
        client.rpc('check_permission',{p_user_id:user.id,p_property_id:property.id,p_category:'items',p_action:'edit_any'}),
        client.rpc('check_permission',{p_user_id:user.id,p_property_id:property.id,p_category:'items',p_action:'create'}),
      ]);
      if (editError || createError) throw new Error('Projection unavailable');
      const typeIds=Array.from(new Set(items.map(i=>i.item_type_id)));
      const types=typeIds.length ? await client.from('item_types').select('id,name,icon')
        .eq('org_id',property.org_id).in('id',typeIds).limit(500) : {data:[],error:null};
      if (types.error || typeIds.length>500 || types.data?.length!==typeIds.length) throw new Error('Type projection unavailable');
      records.push({schema:1,id:property.id,subject:user.id,site:new URL(request.url).origin,
        orgId:property.org_id,propertyId:property.id,sessionFingerprint:fingerprint,
        property:{name:property.name,slug:property.slug,lat:property.map_default_lat??0,
          lng:property.map_default_lng??0,zoom:property.map_default_zoom??13},
        permissions:{canEditAny:canEditAny===true && value.canEditAny,canEditOwn:false,
          canCreate:canCreate===true && value.canCreate},
        items,types:(types.data??[]).map(t=>({id:t.id,name:t.name,icon:t.icon &&
          typeof t.icon==='object' && 'set' in t.icon && 'name' in t.icon &&
          typeof t.icon.set==='string' && typeof t.icon.name==='string' ? {set:t.icon.set,name:t.icon.name}:null})),
        issuedAt:now,expiresAt,pendingCount:0});
    }
    // Forwarded host is validated by the ingress/middleware, never the Cloud Run loopback origin.
    const site='https://'+process.env.FAIRBANKS_STAGING_HOST;
    for (const record of records) record.site=site;
    if (new TextEncoder().encode(JSON.stringify(records)).length>2000000) throw new Error('Offline projection exceeds limit');
    return Response.json({subject:user.id,sessionFingerprint:fingerprint,capabilities:records},{headers});
  } catch { return new Response(null,{status:503,headers}); }
}
