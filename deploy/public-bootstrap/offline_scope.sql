-- Isolated experiment only; no synchronized row shapes or source policies change.
BEGIN;
DO $$ BEGIN
 IF current_database()<>'fairbanks_staging' OR NOT EXISTS (
   SELECT FROM edge.site WHERE host IN ('fairbanks-eagle-update-cache.patjackson52.workers.dev','www.fairbankseagle.org')
 ) THEN RAISE EXCEPTION 'Expected approved offline deployment'; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='offline_scope_reader') THEN
   CREATE ROLE offline_scope_reader NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='offline_scope_reader' AND
   (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole))
 OR EXISTS(SELECT FROM pg_auth_members WHERE member='offline_scope_reader'::regrole)
 OR EXISTS(SELECT FROM pg_class WHERE relowner='offline_scope_reader'::regrole AND relkind IN ('r','p','v','m'))
 OR EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p')
   AND (has_table_privilege('offline_scope_reader',oid,'INSERT') OR has_table_privilege('offline_scope_reader',oid,'UPDATE')
     OR has_table_privilege('offline_scope_reader',oid,'DELETE')))
 THEN RAISE EXCEPTION 'Unexpected offline scope owner privileges'; END IF;
END $$;
GRANT offline_scope_reader TO CURRENT_USER;
GRANT USAGE ON SCHEMA public,auth,edge TO offline_scope_reader;
GRANT EXECUTE ON FUNCTION auth.uid() TO offline_scope_reader;
GRANT SELECT ON edge.site TO offline_scope_reader;
DROP POLICY IF EXISTS offline_site ON edge.site;
CREATE POLICY offline_site ON edge.site FOR SELECT TO offline_scope_reader USING(true);
GRANT SELECT(id,org_id,is_active,deleted_at,name,slug,map_default_lat,map_default_lng,map_default_zoom)
 ON public.properties TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_property ON public.properties;
CREATE POLICY offline_scope_property ON public.properties FOR SELECT TO offline_scope_reader
 USING(org_id IN (SELECT org_id FROM edge.site) AND is_active AND deleted_at IS NULL);
GRANT SELECT(id,is_platform_admin,is_temporary,session_expires_at) ON public.users TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_profile ON public.users;
CREATE POLICY offline_scope_profile ON public.users FOR SELECT TO offline_scope_reader USING(id=auth.uid());
GRANT SELECT(org_id,user_id,role_id,status) ON public.org_memberships TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_membership ON public.org_memberships;
CREATE POLICY offline_scope_membership ON public.org_memberships FOR SELECT TO offline_scope_reader
 USING(user_id=auth.uid() AND org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT(org_id,user_id,role_id,property_id) ON public.property_memberships TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_property_membership ON public.property_memberships;
CREATE POLICY offline_scope_property_membership ON public.property_memberships FOR SELECT TO offline_scope_reader
 USING(user_id=auth.uid() AND org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT(org_id,user_id,role_id,property_id,status,valid_from,valid_until,item_ids,is_single_use)
 ON public.temporary_access_grants TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_grant ON public.temporary_access_grants;
CREATE POLICY offline_scope_grant ON public.temporary_access_grants FOR SELECT TO offline_scope_reader
 USING(user_id=auth.uid() AND org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT(id,org_id,base_role,permissions) ON public.roles TO offline_scope_reader;
DROP POLICY IF EXISTS offline_scope_role ON public.roles;
CREATE POLICY offline_scope_role ON public.roles FOR SELECT TO offline_scope_reader
 USING(org_id IN (SELECT org_id FROM edge.site));

-- No caller-supplied user/org. The function owner cannot bypass RLS, log in,
-- write rows, or expose membership records to the requesting browser.
CREATE OR REPLACE FUNCTION public.offline_field_scope(p_property_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE subject uuid=auth.uid(); tenant uuid; role_id uuid; permission jsonb='{}';
  elevated boolean=false; deadline timestamptz=now()+interval '7 days'; profile record; grant_deadline timestamptz;
BEGIN
 IF subject IS NULL THEN RETURN NULL; END IF;
 SELECT org_id INTO tenant FROM public.properties WHERE id=p_property_id;
 IF tenant IS NULL THEN RETURN NULL; END IF;
 SELECT is_platform_admin,is_temporary,session_expires_at INTO profile FROM public.users WHERE id=subject;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF profile.is_temporary THEN
   IF profile.session_expires_at IS NULL OR profile.session_expires_at<=now() THEN RETURN NULL; END IF;
   deadline=least(deadline,profile.session_expires_at);
 END IF;
 elevated=coalesce(profile.is_platform_admin,false) OR EXISTS(
   SELECT FROM public.org_memberships m JOIN public.roles r ON r.id=m.role_id AND r.org_id=m.org_id
   WHERE m.user_id=subject AND m.org_id=tenant AND m.status='active' AND r.base_role='org_admin');
 SELECT m.role_id INTO role_id FROM public.property_memberships m
   JOIN public.roles r ON r.id=m.role_id AND r.org_id=tenant
   WHERE m.user_id=subject AND m.org_id=tenant AND m.property_id=p_property_id;
 IF role_id IS NULL THEN
   SELECT m.role_id INTO role_id FROM public.org_memberships m
     JOIN public.roles r ON r.id=m.role_id AND r.org_id=tenant
     WHERE m.user_id=subject AND m.org_id=tenant AND m.status='active';
 END IF;
 IF role_id IS NOT NULL THEN
   SELECT permissions INTO permission FROM public.roles WHERE id=role_id AND org_id=tenant;
 ELSE
   -- Same-org only. Multiple temporary grants use conservative expiry and
   -- still require the ordinary effective-permission RPC at the API boundary.
   SELECT jsonb_build_object('items',jsonb_build_object(
       'view',coalesce(bool_or((r.permissions->'items'->>'view')::boolean),false),
       'edit_any',coalesce(bool_or((r.permissions->'items'->>'edit_any')::boolean),false),
       'create',coalesce(bool_or((r.permissions->'items'->>'create')::boolean),false)),
       'attachments',jsonb_build_object('upload',coalesce(bool_or((r.permissions->'attachments'->>'upload')::boolean),false))),min(g.valid_until)
     INTO permission,grant_deadline
     FROM public.temporary_access_grants g JOIN public.roles r ON r.id=g.role_id AND r.org_id=tenant
     WHERE g.user_id=subject AND g.org_id=tenant AND (g.property_id IS NULL OR g.property_id=p_property_id)
       AND g.item_ids IS NULL AND NOT g.is_single_use AND g.status='active' AND g.valid_from<=now() AND g.valid_until>now();
   IF grant_deadline IS NOT NULL THEN deadline=least(deadline,grant_deadline); END IF;
 END IF;
 IF NOT elevated AND role_id IS NULL AND grant_deadline IS NULL THEN RETURN NULL; END IF;
 IF NOT elevated AND NOT coalesce((permission->'items'->>'view')::boolean,false) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('canSave',true,
   'canEditAny',elevated OR coalesce((permission->'items'->>'edit_any')::boolean,false),
   'canCreate',elevated OR coalesce((permission->'items'->>'create')::boolean,false),
   'canUpload',elevated OR coalesce((permission->'attachments'->>'upload')::boolean,false),
   'expiresAt',floor(extract(epoch FROM deadline)*1000));
END $$;
GRANT CREATE ON SCHEMA public TO offline_scope_reader;
ALTER FUNCTION public.offline_field_scope(uuid) OWNER TO offline_scope_reader;
REVOKE CREATE ON SCHEMA public FROM offline_scope_reader;
REVOKE ALL ON FUNCTION public.offline_field_scope(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.offline_field_scope(uuid) TO authenticated;

-- Legacy authenticated property/config policies require an organization
-- membership, even when item RLS and effective actions authorize a property-
-- only member. Return only this approved metadata under caller-bound RLS;
-- never expand authenticated SELECT on the draft-bearing properties table.
CREATE OR REPLACE FUNCTION public.offline_field_properties()
RETURNS TABLE(id uuid,org_id uuid,name text,slug text,map_default_lat double precision,
 map_default_lng double precision,map_default_zoom integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p.id,p.org_id,p.name::text,p.slug::text,p.map_default_lat::double precision,
   p.map_default_lng::double precision,p.map_default_zoom::integer
 FROM public.properties p WHERE public.offline_field_scope(p.id) IS NOT NULL
 ORDER BY p.id LIMIT 101;
$$;
GRANT CREATE ON SCHEMA public TO offline_scope_reader;
ALTER FUNCTION public.offline_field_properties() OWNER TO offline_scope_reader;
REVOKE CREATE ON SCHEMA public FROM offline_scope_reader;
REVOKE ALL ON FUNCTION public.offline_field_properties() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.offline_field_properties() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
