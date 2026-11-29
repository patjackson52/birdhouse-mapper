-- Activate only after the isolated Worker's durable pre-write endpoint exists.
-- Bootstrap/import restoration must precede activation. No synchronized row shapes change.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF coalesce((SELECT host FROM edge.site),'') NOT IN ('fairbanks-eagle-update-cache.patjackson52.workers.dev','www.fairbankseagle.org')
 THEN RAISE EXCEPTION 'Dedicated cache clone required'; END IF;
END $$;
GRANT CREATE ON SCHEMA edge TO edge_publisher;
CREATE TABLE IF NOT EXISTS edge.publication_clock (
 singleton boolean PRIMARY KEY CHECK(singleton), revision bigint NOT NULL DEFAULT 1,
 last_xid xid8, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS edge.publication_intents (
 nonce uuid PRIMARY KEY, deadline timestamptz NOT NULL, closed boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS edge.publication_outbox (
 revision bigint PRIMARY KEY, committed_xid xid8 NOT NULL, changed_at timestamptz NOT NULL
);
INSERT INTO edge.publication_clock(singleton) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE edge.publication_clock ENABLE ROW LEVEL SECURITY;
ALTER TABLE edge.publication_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE edge.publication_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON edge.publication_clock,edge.publication_intents,edge.publication_outbox FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON edge.publication_clock,edge.publication_intents,edge.publication_outbox TO edge_publisher;
DROP POLICY IF EXISTS publisher ON edge.publication_clock;
CREATE POLICY publisher ON edge.publication_clock TO edge_publisher USING(true) WITH CHECK(true);
DROP POLICY IF EXISTS publisher ON edge.publication_intents;
CREATE POLICY publisher ON edge.publication_intents TO edge_publisher USING(true) WITH CHECK(true);
DROP POLICY IF EXISTS publisher ON edge.publication_outbox;
CREATE POLICY publisher ON edge.publication_outbox TO edge_publisher USING(true) WITH CHECK(true);

CREATE OR REPLACE FUNCTION edge.register_intent(wanted uuid, until_ms bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,edge,pg_temp AS $$
BEGIN
 PERFORM 1 FROM edge.publication_clock WHERE singleton FOR UPDATE;
 IF until_ms <= extract(epoch FROM clock_timestamp())*1000 OR until_ms > extract(epoch FROM clock_timestamp())*1000+300000
 THEN RETURN false; END IF;
 INSERT INTO edge.publication_intents(nonce,deadline) VALUES(wanted,to_timestamp(until_ms/1000.0))
 ON CONFLICT(nonce) DO UPDATE SET deadline=greatest(publication_intents.deadline,EXCLUDED.deadline)
 WHERE NOT publication_intents.closed;
 RETURN EXISTS(SELECT FROM edge.publication_intents WHERE nonce=wanted AND NOT closed);
END $$;
CREATE OR REPLACE FUNCTION edge.close_intents(wanted uuid[], observed_deadlines bigint[], completed boolean[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE i integer;
BEGIN
 -- Held through every relevant business transaction. Compare the observed
 -- lease while holding the lock: a successful renewal must defeat expiry.
 PERFORM 1 FROM edge.publication_clock WHERE singleton FOR UPDATE;
 IF cardinality(wanted)<>cardinality(observed_deadlines) OR cardinality(wanted)<>cardinality(completed)
 THEN RAISE EXCEPTION 'Invalid intent closure'; END IF;
 FOR i IN 1..cardinality(wanted) LOOP
  IF NOT completed[i] AND EXISTS(SELECT FROM edge.publication_intents WHERE nonce=wanted[i] AND NOT closed
    AND (deadline>to_timestamp(observed_deadlines[i]/1000.0) OR deadline>clock_timestamp()))
  THEN RETURN false; END IF;
 END LOOP;
 FOR i IN 1..cardinality(wanted) LOOP
  INSERT INTO edge.publication_intents(nonce,deadline,closed) VALUES(wanted[i],clock_timestamp(),true)
  ON CONFLICT(nonce) DO UPDATE SET closed=true;
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION edge.capture_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE a jsonb; b jsonb; scoped boolean=false; rev bigint; transaction_id xid8=pg_current_xact_id();
BEGIN
 IF TG_OP='TRUNCATE' THEN scoped=true;
 ELSE
  IF TG_OP<>'INSERT' THEN a=to_jsonb(OLD); END IF;
  IF TG_OP<>'DELETE' THEN b=to_jsonb(NEW); END IF;
  IF TG_TABLE_SCHEMA='storage' THEN
   IF TG_TABLE_NAME='objects' THEN scoped=coalesce(a->>'bucket_id','') IN ('landing-assets','vault-public') OR coalesce(b->>'bucket_id','') IN ('landing-assets','vault-public');
   ELSE scoped=coalesce(a->>'id','') IN ('landing-assets','vault-public') OR coalesce(b->>'id','') IN ('landing-assets','vault-public'); END IF;
  ELSIF TG_TABLE_SCHEMA='edge' THEN scoped=true;
  ELSIF TG_TABLE_NAME='orgs' THEN scoped=EXISTS(SELECT FROM edge.site WHERE org_id::text IN (a->>'id',b->>'id'));
  ELSIF TG_TABLE_NAME='vault_item_property_exclusions' THEN
   -- UUID exclusions belonging to this public org; delete cascades retain OLD.
   -- A conservative site rebuild is safer than losing a withdrawal on a cascade.
   scoped=true;
  ELSE scoped=EXISTS(SELECT FROM edge.site WHERE org_id::text IN (a->>'org_id',b->>'org_id')); END IF;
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

-- Publication is a single SQL statement/MVCC snapshot, including its revision.
-- Geometry has no source names/authors/arbitrary feature properties.
GRANT SELECT(id,org_id,name,color,opacity,status,geojson) ON public.geo_layers TO edge_publisher;
GRANT SELECT(visible_default) ON public.geo_layer_properties TO edge_publisher;
CREATE OR REPLACE FUNCTION edge.capture_publication() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,pg_temp AS $$
 WITH snapshot AS MATERIALIZED(SELECT edge.public_snapshot() data), layers AS (
  SELECT g.id,g.name,g.color,g.opacity,a.visible_default,
   jsonb_build_object('type','FeatureCollection','features',coalesce((
    SELECT jsonb_agg(jsonb_build_object('type','Feature','properties','{}'::jsonb,
      'geometry',jsonb_build_object('type',feature->'geometry'->>'type','coordinates',feature->'geometry'->'coordinates')))
    FROM jsonb_array_elements(g.geojson->'features') feature
    WHERE feature->'geometry'->>'type' IN ('Point','MultiPoint','LineString','MultiLineString','Polygon','MultiPolygon')
   ),'[]'::jsonb)) geojson
  FROM snapshot s JOIN public.geo_layer_properties a ON a.property_id=(s.data->'property'->>'id')::uuid
   JOIN public.geo_layers g ON g.id=a.geo_layer_id AND g.org_id=a.org_id
  WHERE g.status='published' AND (s.data->'property'->>'mapAllowed')::boolean
 ), qr AS (
  SELECT r.slug FROM public.redirects r,snapshot s
  WHERE r.property_id=(s.data->'property'->>'id')::uuid AND edge.public_redirect(r.slug)
 ) SELECT jsonb_build_object('revision',c.revision::text,'snapshot',s.data,
  'geometry',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM layers l),'[]'::jsonb),
  'redirects',coalesce((SELECT jsonb_agg(slug ORDER BY slug) FROM qr),'[]'::jsonb),
  'openIntents',(SELECT count(*) FROM edge.publication_intents WHERE NOT closed))
 FROM edge.publication_clock c CROSS JOIN snapshot s WHERE c.singleton
$$;
ALTER FUNCTION edge.register_intent(uuid,bigint) OWNER TO edge_publisher;
ALTER FUNCTION edge.close_intents(uuid[],bigint[],boolean[]) OWNER TO edge_publisher;
ALTER FUNCTION edge.capture_change() OWNER TO edge_publisher;
ALTER FUNCTION edge.capture_publication() OWNER TO edge_publisher;
REVOKE ALL ON FUNCTION edge.register_intent(uuid,bigint),edge.close_intents(uuid[],bigint[],boolean[]),edge.capture_change(),edge.capture_publication() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edge.register_intent(uuid,bigint),edge.close_intents(uuid[],bigint[],boolean[]),edge.capture_publication() TO edge_reader;
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['edge.site','public.orgs','public.properties','public.property_access_config',
  'public.items','public.item_types','public.geo_layers','public.geo_layer_properties','public.custom_domains',
  'public.org_memberships','public.vault_items','public.vault_item_property_exclusions','public.redirects',
  'storage.objects','storage.buckets'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS edge_public_change ON %s',rel);
  EXECUTE format('CREATE TRIGGER edge_public_change AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION edge.capture_change()',rel);
  EXECUTE format('DROP TRIGGER IF EXISTS edge_public_truncate ON %s',rel);
  EXECUTE format('CREATE TRIGGER edge_public_truncate BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION edge.capture_change()',rel);
 END LOOP;
END $$;
REVOKE CREATE ON SCHEMA edge FROM edge_publisher;
COMMIT;
