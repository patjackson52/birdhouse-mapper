-- Isolated performance branch only. Install roles/site binding before this file.
-- No synchronized row shapes change; public snapshots never seed authoritative Dexie tables.
BEGIN;
SET LOCAL search_path = pg_catalog;
-- An exempt analytics RPC must never begin publishing business data silently.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.log_scan(text,text,text)'::regprocedure)
   IS DISTINCT FROM '2af419d2027b762b7ef12916dca98940' THEN
   RAISE EXCEPTION 'Re-audit QR analytics before changing publication fencing';
 END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS edge;
REVOKE ALL ON SCHEMA edge FROM PUBLIC;
GRANT USAGE ON SCHEMA edge TO edge_publisher, edge_reader, edge_encoder;
GRANT CREATE ON SCHEMA edge TO edge_publisher;
GRANT USAGE ON SCHEMA public, auth, extensions, storage TO edge_publisher;
GRANT EXECUTE ON FUNCTION public.check_anon_access(uuid,text), auth.uid(), auth.role(),
  public.user_active_org_ids(), public.user_org_admin_org_ids(), public.is_platform_admin()
  TO edge_publisher;

CREATE TABLE IF NOT EXISTS edge.site (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  host text NOT NULL,
  org_id uuid NOT NULL,
  source_domain text NOT NULL,
  media_hosts text[] NOT NULL
);
ALTER TABLE edge.site ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON edge.site FROM PUBLIC;
GRANT SELECT ON edge.site TO edge_publisher;
DROP POLICY IF EXISTS site_publisher ON edge.site;
CREATE POLICY site_publisher ON edge.site FOR SELECT TO edge_publisher USING (true);

-- Explicit, narrow role policies avoid inheriting the recursive anonymous vault policy.
GRANT SELECT (id,is_active,default_property_id,name,logo_url,allow_public_contributions)
  ON public.orgs TO edge_publisher;
DROP POLICY IF EXISTS edge_org ON public.orgs;
CREATE POLICY edge_org ON public.orgs FOR SELECT TO edge_publisher
  USING (id IN (SELECT org_id FROM edge.site) AND is_active);
GRANT SELECT (id,org_id,name,description,is_active,is_publicly_listed,deleted_at,
  map_default_lat,map_default_lng,map_default_zoom,boundary_layer_id,puck_pages,puck_root,logo_url)
  ON public.properties TO edge_publisher;
DROP POLICY IF EXISTS edge_property ON public.properties;
CREATE POLICY edge_property ON public.properties FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site) AND is_active AND is_publicly_listed
    AND deleted_at IS NULL AND EXISTS (SELECT FROM public.property_access_config a
      WHERE a.org_id=properties.org_id AND a.property_id=properties.id
        AND a.anon_access_enabled AND NOT a.password_protected));
GRANT SELECT (org_id,property_id,anon_access_enabled,anon_can_view_map,
  anon_can_view_items,anon_can_view_item_details,password_protected)
  ON public.property_access_config TO edge_publisher;
DROP POLICY IF EXISTS edge_access ON public.property_access_config;
CREATE POLICY edge_access ON public.property_access_config FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (id,org_id,property_id,name,latitude,longitude,status,item_type_id)
  ON public.items TO edge_publisher;
DROP POLICY IF EXISTS edge_item ON public.items;
CREATE POLICY edge_item ON public.items FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site)
    AND public.check_anon_access(property_id,'map')
    AND public.check_anon_access(property_id,'items'));
GRANT SELECT (id,org_id,name,icon,sort_order) ON public.item_types TO edge_publisher;
DROP POLICY IF EXISTS edge_type ON public.item_types;
CREATE POLICY edge_type ON public.item_types FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (id,org_id,geojson,is_property_boundary,created_at) ON public.geo_layers TO edge_publisher;
DROP POLICY IF EXISTS edge_boundary ON public.geo_layers;
CREATE POLICY edge_boundary ON public.geo_layers FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (org_id,property_id,geo_layer_id) ON public.geo_layer_properties TO edge_publisher;
DROP POLICY IF EXISTS edge_assignment ON public.geo_layer_properties;
CREATE POLICY edge_assignment ON public.geo_layer_properties FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (org_id,property_id,domain,status) ON public.custom_domains TO edge_publisher;
DROP POLICY IF EXISTS edge_domain ON public.custom_domains;
CREATE POLICY edge_domain ON public.custom_domains FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site) AND status='active'
    AND domain IN (SELECT source_domain FROM edge.site));
GRANT SELECT (slug,org_id,property_id) ON public.redirects TO edge_publisher;
DROP POLICY IF EXISTS edge_redirect ON public.redirects;
CREATE POLICY edge_redirect ON public.redirects FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (org_id,user_id,status) ON public.org_memberships TO edge_publisher;
DROP POLICY IF EXISTS edge_media_owner ON public.org_memberships;
CREATE POLICY edge_media_owner ON public.org_memberships FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (id,org_id,storage_bucket,storage_path,mime_type,category,visibility,
  moderation_status,updated_at) ON public.vault_items TO edge_publisher;
DROP POLICY IF EXISTS edge_media ON public.vault_items;
CREATE POLICY edge_media ON public.vault_items FOR SELECT TO edge_publisher
  USING (org_id IN (SELECT org_id FROM edge.site));
GRANT SELECT (vault_item_id,property_id) ON public.vault_item_property_exclusions TO edge_publisher;
DROP POLICY IF EXISTS edge_exclusion ON public.vault_item_property_exclusions;
CREATE POLICY edge_exclusion ON public.vault_item_property_exclusions FOR SELECT TO edge_publisher
  USING (property_id IN (SELECT id FROM public.properties));
GRANT SELECT (bucket_id,name,owner,metadata,updated_at,version,archived_at,is_delete_marker)
  ON storage.objects TO edge_publisher;
DROP POLICY IF EXISTS edge_object ON storage.objects;
CREATE POLICY edge_object ON storage.objects FOR SELECT TO edge_publisher
  USING (bucket_id IN ('landing-assets','vault-public'));
GRANT SELECT (id,public) ON storage.buckets TO edge_publisher;
DROP POLICY IF EXISTS edge_bucket ON storage.buckets;
CREATE POLICY edge_bucket ON storage.buckets FOR SELECT TO edge_publisher
  USING (id IN ('landing-assets','vault-public') AND public);

-- Only exact public storage URLs on configured origins can identify an asset.
CREATE OR REPLACE FUNCTION edge.storage_reference(value text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE raw text; bytes bytea=''; i integer=1; c text;
BEGIN
  IF value !~ '^https://[^/?#]+/storage/v1/object/public/(landing-assets|vault-public)/[^?#]+$'
    THEN RETURN NULL; END IF;
  raw=substring(value from '/storage/v1/object/public/(.*)$');
  WHILE i<=length(raw) LOOP
    c=substr(raw,i,1);
    IF c='%' THEN
      IF substr(raw,i+1,2) !~ '^[0-9a-fA-F]{2}$' THEN RETURN NULL; END IF;
      bytes=bytes||decode(substr(raw,i+1,2),'hex'); i=i+3;
    ELSE bytes=bytes||convert_to(c,'UTF8'); i=i+1; END IF;
  END LOOP;
  raw=convert_from(bytes,'UTF8');
  IF raw ~ '(^|/)\.\.(/|$)' OR raw ~ '[\\\x00-\x1f]' THEN RETURN NULL; END IF;
  RETURN raw;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;

-- Helper executes only as the fixed, non-owner, NOBYPASSRLS publication role.
CREATE OR REPLACE FUNCTION edge.media_urls(nodes jsonb) RETURNS SETOF text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE node jsonb; props jsonb; image jsonb; i integer;
BEGIN
 IF jsonb_typeof(nodes)<>'array' THEN RETURN; END IF;
 FOR node IN SELECT value FROM jsonb_array_elements(nodes) LIMIT 50 LOOP
   props=node->'props';
   CASE node->>'type'
   WHEN 'ImageBlock' THEN RETURN NEXT props->>'url';
   WHEN 'Gallery' THEN
     FOR image IN SELECT value FROM jsonb_array_elements(coalesce(props->'images','[]')) LIMIT 40 LOOP
       RETURN NEXT image->>'url';
     END LOOP;
   WHEN 'Columns' THEN FOR i IN 0..least(coalesce((props->>'columnCount')::int,2),4)-1 LOOP
     RETURN QUERY SELECT * FROM edge.media_urls(props->('column-'||i));
   END LOOP;
   WHEN 'Section' THEN RETURN QUERY SELECT * FROM edge.media_urls(props->'content');
   ELSE NULL;
   END CASE;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION edge.safe_href(value jsonb) RETURNS text LANGUAGE sql IMMUTABLE
SET search_path=pg_catalog AS $$
 WITH link AS (SELECT CASE WHEN jsonb_typeof(value)='object' THEN value->>'href'
   ELSE value#>>'{}' END href)
 SELECT CASE WHEN href IN ('/','/map','/about','/list')
   OR (href ~ '^/[a-z][a-z0-9-]{0,80}$' AND href !~ '^/(admin|account|manage|login|signin|signup|invite|setup|onboard|api|platform|auth)(-|$)')
   THEN href ELSE '' END FROM link
$$;

-- Puck Hero titles are optional. Match the first rendered heading, including
-- supported nested rich-text blocks, rather than manufacturing a blank H1.
CREATE OR REPLACE FUNCTION edge.published_headline(nodes jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE node jsonb; props jsonb; candidate text; i integer;
BEGIN
 IF jsonb_typeof(nodes)<>'array' THEN RETURN NULL; END IF;
 FOR node IN SELECT value FROM jsonb_array_elements(nodes) LIMIT 50 LOOP
   props=node->'props'; candidate=NULL;
   CASE node->>'type'
   WHEN 'Hero' THEN candidate=props->>'title';
   WHEN 'RichText' THEN
     candidate=substring(props->>'content' from '(?i)<h1[^>]*>(.*?)</h1>');
     IF candidate IS NULL THEN
       candidate=substring(props->>'content' from '(?n)^ {0,3}# +([^\r\n]+)');
       candidate=regexp_replace(candidate,'\[(.*?)\]\([^)]*\)','\1','g');
       candidate=regexp_replace(candidate,'[*_`~]','','g');
       candidate=regexp_replace(candidate,'[[:blank:]]+#+[[:blank:]]*$','');
     END IF;
   WHEN 'Section' THEN candidate=edge.published_headline(props->'content');
   WHEN 'Columns' THEN FOR i IN 0..least(coalesce((props->>'columnCount')::int,2),4)-1 LOOP
     candidate=edge.published_headline(props->('column-'||i));
     EXIT WHEN nullif(btrim(candidate),'') IS NOT NULL;
   END LOOP;
   ELSE NULL;
   END CASE;
   candidate=nullif(btrim(regexp_replace(candidate,'<[^>]*>',' ','g')),'');
   IF candidate IS NOT NULL THEN RETURN left(candidate,500); END IF;
 END LOOP;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION edge.eligible_media()
RETURNS TABLE(id text,bucket text,path text,source_type text) LANGUAGE sql STABLE
SET search_path=pg_catalog,edge,public,extensions,pg_temp AS $$
 WITH scope AS (
   SELECT p.id property_id,p.org_id,p.puck_pages->'/' page,p.puck_root root,
     p.logo_url property_logo,o.logo_url org_logo,o.allow_public_contributions,s.media_hosts
   FROM edge.site s JOIN public.orgs o ON o.id=s.org_id
   JOIN public.custom_domains d ON d.org_id=o.id AND d.domain=s.source_domain AND d.status='active'
   JOIN public.properties p ON p.org_id=o.id AND p.id=coalesce(d.property_id,o.default_property_id)
 ), refs AS (
   SELECT DISTINCT s.*,j.url FROM scope s CROSS JOIN LATERAL (
     SELECT edge.media_urls(s.page->'content') url
     UNION ALL SELECT hero.url FROM (SELECT node->'props'->>'backgroundImageUrl' url
       FROM jsonb_array_elements(coalesce(s.page->'content','[]')) node
       WHERE node->>'type'='Hero' LIMIT 1) hero
   ) j
   UNION ALL SELECT s.*,coalesce(nullif((SELECT node->'props'->>'logoUrl'
     FROM jsonb_array_elements(coalesce(s.root->'content','[]')) node
     WHERE node->>'type'='HeaderBar' LIMIT 1),''),nullif(s.property_logo,''),s.org_logo) FROM scope s
 ), objects AS (
   SELECT r.*,o.bucket_id,o.name,o.metadata,o.updated_at object_updated,o.version,
     v.id vault_id,v.updated_at vault_updated,v.visibility,v.moderation_status,v.category
   FROM refs r JOIN storage.objects o
     ON edge.storage_reference(r.url)=o.bucket_id||'/'||o.name
   JOIN storage.buckets b ON b.id=o.bucket_id AND b.public
   LEFT JOIN public.vault_items v ON v.org_id=r.org_id
     AND v.storage_bucket=o.bucket_id AND v.storage_path=o.name
   WHERE substring(r.url from '^https://([^/]+)')=ANY(r.media_hosts)
     AND o.archived_at IS NULL AND NOT coalesce(o.is_delete_marker,false)
     AND o.metadata->>'mimetype' IN ('image/jpeg','image/png','image/webp','image/avif')
     AND coalesce((o.metadata->>'size')::bigint,0) BETWEEN 1 AND 10485760
     AND ((o.bucket_id='landing-assets' AND EXISTS (
       SELECT FROM public.org_memberships m WHERE m.org_id=r.org_id
         AND m.user_id=o.owner AND m.status='active'))
       OR (o.bucket_id='vault-public' AND v.id IS NOT NULL
         AND v.visibility='public' AND v.moderation_status='approved'
         AND v.category IN ('photo','branding') AND r.allow_public_contributions
         AND NOT EXISTS (SELECT FROM public.vault_item_property_exclusions e
           WHERE e.vault_item_id=v.id AND e.property_id=r.property_id)))
 ) SELECT DISTINCT encode(sha256(convert_to(bucket_id||'/'||name||'/'||
     object_updated::text||'/'||coalesce(version,'')||'/'||coalesce(vault_updated::text,''),'UTF8')),'hex'),
   bucket_id,name,metadata->>'mimetype' FROM objects
$$;

CREATE OR REPLACE FUNCTION edge.media_id(value text) RETURNS text LANGUAGE sql STABLE
SET search_path=pg_catalog,edge,pg_temp AS $$
 SELECT id FROM edge.eligible_media() WHERE bucket||'/'||path=edge.storage_reference(value)
   AND substring(value from '^https://([^/]+)') IN (SELECT unnest(media_hosts) FROM edge.site) LIMIT 1
$$;

CREATE OR REPLACE FUNCTION edge.components(nodes jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE result jsonb='[]'; node jsonb; props jsonb; normalized jsonb; arr jsonb; child jsonb; i integer;
BEGIN
 IF jsonb_typeof(nodes)<>'array' THEN RETURN result; END IF;
 FOR node IN SELECT value FROM jsonb_array_elements(nodes) LIMIT 50 LOOP
   props=node->'props'; normalized=NULL;
   CASE node->>'type'
   WHEN 'RichText' THEN normalized=jsonb_build_object('type','RichText','text',
     left(regexp_replace(coalesce(props->>'content',''),'<[^>]*>',' ','g'),20000));
   WHEN 'ButtonGroup' THEN normalized=jsonb_build_object('type','ButtonGroup','buttons',
     coalesce((SELECT jsonb_agg(jsonb_build_object('label',left(value->>'label',200),
       'href',edge.safe_href(value->'href')))
       FROM jsonb_array_elements(coalesce(props->'buttons','[]'))),'[]'));
   WHEN 'Gallery' THEN normalized=jsonb_build_object('type','Gallery','images',
     coalesce((SELECT jsonb_agg(jsonb_build_object('mediaId',edge.media_id(value->>'url'),
       'alt',left(value->>'alt',500),'caption',left(value->>'caption',1000)))
       FROM jsonb_array_elements(coalesce(props->'images','[]')) WHERE edge.media_id(value->>'url') IS NOT NULL),'[]'));
   WHEN 'ImageBlock' THEN IF edge.media_id(props->>'url') IS NOT NULL THEN
     normalized=jsonb_build_object('type','ImageBlock','mediaId',edge.media_id(props->>'url'),
       'alt',left(props->>'alt',500),'caption',left(props->>'caption',1000)); END IF;
   WHEN 'Columns' THEN
     arr='[]'; FOR i IN 0..least(coalesce((props->>'columnCount')::int,2),4)-1 LOOP
       child=props->('column-'||i); arr=arr||jsonb_build_array(edge.components(child));
     END LOOP; normalized=jsonb_build_object('type','Columns','columns',arr);
   WHEN 'Section' THEN result=result||edge.components(props->'content');
   ELSE NULL;
   END CASE;
   IF normalized IS NOT NULL THEN result=result||jsonb_build_array(normalized); END IF;
 END LOOP;
 RETURN result;
END $$;

-- One statement-private eligibility sequence serves every published media reference.
CREATE OR REPLACE FUNCTION edge.media_id(value text, media_lookup jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT
SET search_path=pg_catalog,edge,pg_temp AS $$
 SELECT CASE WHEN substring(value from '^https://([^/]+)') IN (
   SELECT jsonb_array_elements_text(media_lookup->'hosts')
 ) THEN (media_lookup->'byRef')->>edge.storage_reference(value) END
$$;

CREATE OR REPLACE FUNCTION edge.components(nodes jsonb, media_lookup jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path=pg_catalog,edge,pg_temp AS $$
DECLARE result jsonb='[]'; node jsonb; props jsonb; normalized jsonb; arr jsonb; child jsonb; i integer; image_id text;
BEGIN
 IF jsonb_typeof(nodes)<>'array' THEN RETURN result; END IF;
 FOR node IN SELECT value FROM jsonb_array_elements(nodes) LIMIT 50 LOOP
   props=node->'props'; normalized=NULL;
   CASE node->>'type'
   WHEN 'RichText' THEN normalized=jsonb_build_object('type','RichText','text',
     left(regexp_replace(coalesce(props->>'content',''),'<[^>]*>',' ','g'),20000));
   WHEN 'ButtonGroup' THEN normalized=jsonb_build_object('type','ButtonGroup','buttons',
     coalesce((SELECT jsonb_agg(jsonb_build_object('label',left(value->>'label',200),
       'href',edge.safe_href(value->'href')))
       FROM jsonb_array_elements(coalesce(props->'buttons','[]'))),'[]'));
   WHEN 'Gallery' THEN normalized=jsonb_build_object('type','Gallery','images',
     coalesce((WITH resolved AS MATERIALIZED (
       SELECT image, pos, edge.media_id(image->>'url',media_lookup) id
       FROM jsonb_array_elements(coalesce(props->'images','[]')) WITH ORDINALITY images(image,pos)
     ) SELECT jsonb_agg(jsonb_build_object('mediaId',id,
       'alt',left(image->>'alt',500),'caption',left(image->>'caption',1000)) ORDER BY pos)
       FROM resolved WHERE id IS NOT NULL),'[]'));
   WHEN 'ImageBlock' THEN
     image_id=edge.media_id(props->>'url',media_lookup);
     IF image_id IS NOT NULL THEN
       normalized=jsonb_build_object('type','ImageBlock','mediaId',image_id,
         'alt',left(props->>'alt',500),'caption',left(props->>'caption',1000));
     END IF;
   WHEN 'Columns' THEN
     arr='[]'; FOR i IN 0..least(coalesce((props->>'columnCount')::int,2),4)-1 LOOP
       child=props->('column-'||i); arr=arr||jsonb_build_array(edge.components(child,media_lookup));
     END LOOP; normalized=jsonb_build_object('type','Columns','columns',arr);
   WHEN 'Section' THEN result=result||edge.components(props->'content',media_lookup);
   ELSE NULL;
   END CASE;
   IF normalized IS NOT NULL THEN result=result||jsonb_build_array(normalized); END IF;
 END LOOP;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION edge.public_snapshot() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,extensions,pg_temp AS $$
 WITH scope AS (
   SELECT p.id,p.org_id,p.name,p.description,p.logo_url,p.map_default_lat,p.map_default_lng,
     p.map_default_zoom,p.boundary_layer_id,p.puck_pages,p.puck_root,
     o.logo_url org_logo,o.name org_name,a.anon_can_view_map map_allowed,
     a.anon_can_view_map AND a.anon_can_view_items items_allowed
   FROM edge.site s JOIN public.orgs o ON o.id=s.org_id
   JOIN public.custom_domains d ON d.org_id=o.id AND d.domain=s.source_domain AND d.status='active'
   JOIN public.properties p ON p.org_id=o.id AND p.id=coalesce(d.property_id,o.default_property_id)
   JOIN public.property_access_config a ON a.org_id=p.org_id AND a.property_id=p.id
   WHERE o.is_active AND p.is_active AND p.is_publicly_listed AND p.deleted_at IS NULL
     AND a.anon_access_enabled AND NOT a.password_protected
 ), eligible AS MATERIALIZED (
   -- The existing helper still performs every RLS, publication, ownership and moderation check.
   SELECT m.id, m.bucket||'/'||m.path ref, m.pos
   FROM edge.eligible_media() WITH ORDINALITY AS m(id,bucket,path,source_type,pos)
   WHERE EXISTS (SELECT 1 FROM scope)
 ), media_state AS MATERIALIZED (
   SELECT jsonb_build_object(
     'hosts',coalesce((SELECT to_jsonb(media_hosts) FROM edge.site),'[]'::jsonb),
     'byRef',coalesce((
       SELECT jsonb_object_agg(first_match.ref,first_match.id)
       FROM (
         SELECT DISTINCT ON (ref) ref,id FROM eligible ORDER BY ref,pos
       ) first_match
     ),'{}'::jsonb)
   ) lookup,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'contentType','image/webp') ORDER BY pos)
     FROM eligible),'[]'::jsonb) manifest
 ), boundary AS (
   SELECT s.id,(SELECT feature->'geometry' FROM jsonb_array_elements(g.geojson->'features') feature
     WHERE feature->'geometry'->>'type' IN ('Polygon','MultiPolygon') LIMIT 1) geometry
   FROM scope s LEFT JOIN LATERAL (SELECT gl.geojson FROM public.geo_layer_properties a
     JOIN public.geo_layers gl ON gl.id=a.geo_layer_id AND gl.org_id=s.org_id
     WHERE a.org_id=s.org_id AND a.property_id=s.id AND gl.is_property_boundary
     ORDER BY gl.created_at,gl.id LIMIT 1) g ON true
 ), markers AS (
   SELECT i.id,i.name,i.latitude,i.longitude,i.status,i.item_type_id FROM scope s
   JOIN public.items i ON i.org_id=s.org_id AND i.property_id=s.id
   JOIN boundary b ON b.id=s.id
   WHERE s.items_allowed AND i.status<>'removed' AND i.latitude BETWEEN -90 AND 90
     AND i.longitude BETWEEN -180 AND 180
     AND (b.geometry IS NULL OR extensions.ST_Covers(
       extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(b.geometry),4326),
       extensions.ST_SetSRID(extensions.ST_MakePoint(i.longitude,i.latitude),4326)))
 ), hero AS (
   SELECT node->'props' props FROM scope s CROSS JOIN LATERAL
     jsonb_array_elements(coalesce(s.puck_pages->'/'->'content','[]')) node
   WHERE node->>'type'='Hero' LIMIT 1
 ) SELECT jsonb_build_object(
   'property',jsonb_build_object('id',s.id,'name',s.name,'description',s.description,
     'lat',CASE WHEN s.map_allowed THEN s.map_default_lat ELSE 0 END,
     'lng',CASE WHEN s.map_allowed THEN s.map_default_lng ELSE 0 END,
     'zoom',CASE WHEN s.map_allowed THEN s.map_default_zoom ELSE 2 END,'mapAllowed',s.map_allowed),
   'landing',jsonb_build_object('published',coalesce(jsonb_typeof(s.puck_pages->'/')='object',false),
     'title',coalesce(edge.published_headline(s.puck_pages->'/'->'content'),s.name),
     'subtitle',coalesce((SELECT props->>'subtitle' FROM hero),s.description),
     'brand',s.org_name,'heroMediaId',(SELECT edge.media_id(props->>'backgroundImageUrl',ms.lookup) FROM hero),
     'announcement',(SELECT left(regexp_replace(node->'props'->>'text','<[^>]*>',' ','g'),2000)
       FROM jsonb_array_elements(coalesce(s.puck_root->'content','[]')) node
       WHERE node->>'type'='AnnouncementBar' LIMIT 1),
     'footer',(SELECT left(regexp_replace(node->'props'->>'text','<[^>]*>',' ','g'),2000)
       FROM jsonb_array_elements(coalesce(s.puck_root->'content','[]')) node
       WHERE node->>'type'='SimpleFooter' LIMIT 1),
     'logoMediaId',edge.media_id(coalesce(nullif((SELECT node->'props'->>'logoUrl'
       FROM jsonb_array_elements(coalesce(s.puck_root->'content','[]')) node
       WHERE node->>'type'='HeaderBar' LIMIT 1),''),nullif(s.logo_url,''),s.org_logo),ms.lookup),
     'ctaLabel',(SELECT props->>'ctaLabel' FROM hero),
     'ctaHref',(SELECT edge.safe_href(props->'ctaHref') FROM hero),
     'components',edge.components(s.puck_pages->'/'->'content',ms.lookup)),
   'markers',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM markers m),'[]'),
   'types',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,
     'icon',CASE WHEN t.icon->>'set'='emoji' AND length(t.icon->>'name')<=16
       OR t.icon->>'set'='lucide' AND t.icon->>'name'='Birdhouse'
       THEN jsonb_build_object('set',t.icon->>'set','name',t.icon->>'name') ELSE NULL END,'sort_order',t.sort_order))
     FROM public.item_types t WHERE t.org_id=s.org_id AND t.id IN (SELECT item_type_id FROM markers)),'[]'),
   'media',ms.manifest
 ) FROM scope s CROSS JOIN media_state ms
$$;

CREATE OR REPLACE FUNCTION edge.public_media(wanted text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,pg_temp AS $$
 SELECT jsonb_build_object('bucket',bucket,'path',path,'contentType',source_type)
 FROM edge.eligible_media() WHERE id=wanted AND wanted ~ '^[a-f0-9]{64}$'
$$;

CREATE OR REPLACE FUNCTION edge.public_redirect(wanted text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,pg_temp AS $$
 SELECT EXISTS (SELECT FROM edge.site s JOIN public.orgs o ON o.id=s.org_id AND o.is_active
   JOIN public.custom_domains d ON d.org_id=o.id AND d.domain=s.source_domain AND d.status='active'
   JOIN public.properties p ON p.org_id=o.id AND p.id=coalesce(d.property_id,o.default_property_id)
   JOIN public.property_access_config a ON a.property_id=p.id AND a.org_id=p.org_id
   JOIN public.redirects r ON r.org_id=p.org_id AND r.property_id=p.id
   WHERE r.slug=wanted AND p.is_active AND p.is_publicly_listed AND p.deleted_at IS NULL
     AND a.anon_access_enabled AND NOT a.password_protected)
$$;

ALTER FUNCTION edge.media_id(text,jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.components(jsonb,jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.storage_reference(text) OWNER TO edge_publisher;
ALTER FUNCTION edge.media_urls(jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.safe_href(jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.published_headline(jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.eligible_media() OWNER TO edge_publisher;
ALTER FUNCTION edge.media_id(text) OWNER TO edge_publisher;
ALTER FUNCTION edge.components(jsonb) OWNER TO edge_publisher;
ALTER FUNCTION edge.public_snapshot() OWNER TO edge_publisher;
ALTER FUNCTION edge.public_media(text) OWNER TO edge_publisher;
ALTER FUNCTION edge.public_redirect(text) OWNER TO edge_publisher;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA edge FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION edge.public_media(text) FROM edge_reader;
GRANT EXECUTE ON FUNCTION edge.public_snapshot() TO edge_reader,edge_encoder;
GRANT EXECUTE ON FUNCTION edge.public_media(text) TO edge_encoder;
GRANT EXECUTE ON FUNCTION edge.public_redirect(text) TO edge_reader;
DROP FUNCTION IF EXISTS edge.public_snapshot_dedup();
REVOKE CREATE ON SCHEMA edge FROM edge_publisher;
COMMIT;
