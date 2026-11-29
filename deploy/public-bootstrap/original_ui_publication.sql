-- Version B only. Deploy the gateway's signup/profile fencing BEFORE this file.
-- Apply through publication_write.py in a coordinated staging window.
-- Additional triggers/permissions do not change synchronized row shapes.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF coalesce((SELECT host FROM edge.site),'') NOT IN ('fairbanks-eagle-update-cache.patjackson52.workers.dev','www.fairbankseagle.org')
 THEN RAISE EXCEPTION 'Dedicated version B clone required'; END IF;
END $$;

-- The protected Node publisher can witness only the same fixed public scope.
-- No business DML or owner credentials are granted to the runtime.
GRANT EXECUTE ON FUNCTION edge.capture_publication() TO edge_encoder;
GRANT CREATE ON SCHEMA edge TO edge_publisher;
GRANT SELECT(anon_visible_field_keys) ON public.property_access_config TO edge_publisher;

-- A small witness includes only the fixed site's public eligibility and field
-- policy. Password hashes, drafts and memberships are never returned.
CREATE OR REPLACE FUNCTION edge.original_public_scope() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,pg_temp AS $$
 WITH snapshot AS MATERIALIZED(SELECT edge.public_snapshot() data)
 SELECT jsonb_build_object('revision',c.revision::text,
  'openIntents',(SELECT count(*) FROM edge.publication_intents WHERE NOT closed),
  'orgId',s.org_id,'propertyId',p.id,'eligible',snapshot.data IS NOT NULL,
  'canViewDetails',coalesce(a.anon_can_view_item_details,false),
  'canViewMap',coalesce((snapshot.data->'property'->>'mapAllowed')::boolean,false),
  'visibleFieldKeys',a.anon_visible_field_keys)
 FROM edge.publication_clock c CROSS JOIN edge.site s CROSS JOIN snapshot
 LEFT JOIN public.properties p ON p.id=(snapshot.data->'property'->>'id')::uuid AND p.org_id=s.org_id
 LEFT JOIN public.property_access_config a ON a.property_id=p.id AND a.org_id=s.org_id
 WHERE c.singleton
$$;
ALTER FUNCTION edge.original_public_scope() OWNER TO edge_publisher;
REVOKE ALL ON FUNCTION edge.original_public_scope() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edge.original_public_scope() TO edge_encoder;

CREATE OR REPLACE FUNCTION edge.capture_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE a jsonb; b jsonb; scoped boolean=false; rev bigint; transaction_id xid8=pg_current_xact_id();
BEGIN
 IF TG_OP='TRUNCATE' THEN scoped=true;
 ELSE
  IF TG_OP<>'INSERT' THEN a=to_jsonb(OLD); END IF;
  IF TG_OP<>'DELETE' THEN b=to_jsonb(NEW); END IF;
  IF TG_TABLE_SCHEMA='storage' THEN
   -- The original interface may use public custom-map/branding buckets in
   -- addition to landing-assets/vault-public. Never omit their withdrawals.
   -- Private-vault operations remain outside the public publisher.
   IF TG_TABLE_NAME='objects' THEN
    scoped=coalesce(a->>'bucket_id','vault-private')<>'vault-private'
      OR coalesce(b->>'bucket_id','vault-private')<>'vault-private';
   ELSE
    scoped=coalesce(a->>'id','vault-private')<>'vault-private'
      OR coalesce(b->>'id','vault-private')<>'vault-private';
   END IF;
  ELSIF TG_TABLE_SCHEMA='edge' THEN scoped=true;
  ELSIF TG_TABLE_NAME IN ('users','knowledge_attachments') THEN
   -- These tables have no org_id. Rebuild conservatively for profile/attachment
   -- changes and their cascades in the isolated site's view.
   scoped=true;
  ELSIF TG_TABLE_NAME='orgs' THEN
   scoped=EXISTS(SELECT FROM edge.site WHERE org_id::text IN (a->>'id',b->>'id'));
  ELSIF TG_TABLE_NAME='vault_item_property_exclusions' THEN scoped=true;
  ELSE scoped=EXISTS(SELECT FROM edge.site WHERE org_id::text IN (a->>'org_id',b->>'org_id'));
  END IF;
 END IF;
 IF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='redirects' AND TG_OP='UPDATE'
  AND (a->>'slug',a->>'org_id',a->>'property_id') IS NOT DISTINCT FROM (b->>'slug',b->>'org_id',b->>'property_id')
 THEN scoped=false; END IF;
 IF scoped THEN
  PERFORM 1 FROM edge.publication_clock WHERE singleton FOR UPDATE;
  IF NOT EXISTS(SELECT FROM edge.publication_clock WHERE singleton AND last_xid=transaction_id)
    AND NOT EXISTS(SELECT FROM edge.publication_intents WHERE NOT closed AND deadline>clock_timestamp())
  THEN RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='Public write requires a durable publication intent'; END IF;
  UPDATE edge.publication_clock SET
   revision=revision+CASE WHEN last_xid IS DISTINCT FROM transaction_id THEN 1 ELSE 0 END,
   last_xid=transaction_id,changed_at=clock_timestamp() WHERE singleton RETURNING revision INTO rev;
  INSERT INTO edge.publication_outbox VALUES(rev,transaction_id,clock_timestamp()) ON CONFLICT DO NOTHING;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
ALTER FUNCTION edge.capture_change() OWNER TO edge_publisher;
REVOKE ALL ON FUNCTION edge.capture_change() FROM PUBLIC;

DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY[
  'public.item_updates','public.update_types','public.update_type_fields','public.custom_fields',
  'public.photos','public.entities','public.entity_types','public.item_entities','public.update_entities',
  'public.knowledge_items','public.knowledge_attachments','public.knowledge_item_items',
  'public.knowledge_item_updates','public.knowledge_item_entities',
  'public.maintenance_projects','public.maintenance_project_items','public.maintenance_project_knowledge',
  'public.roles','public.users'
 ] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS edge_public_change ON %s',rel);
  EXECUTE format('CREATE TRIGGER edge_public_change AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION edge.capture_change()',rel);
  EXECUTE format('DROP TRIGGER IF EXISTS edge_public_truncate ON %s',rel);
  EXECUTE format('CREATE TRIGGER edge_public_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION edge.capture_change()',rel);
 END LOOP;
END $$;
REVOKE CREATE ON SCHEMA edge FROM edge_publisher;
COMMIT;
