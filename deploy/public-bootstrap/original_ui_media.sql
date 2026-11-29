-- Version B only. Fixed-scope eligibility metadata for explicitly referenced
-- public raster media; no private paths, filenames or file authority returned.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF coalesce((SELECT host FROM edge.site),'') NOT IN ('fairbanks-eagle-update-cache.patjackson52.workers.dev','www.fairbankseagle.org')
 THEN RAISE EXCEPTION 'Dedicated version B clone required'; END IF;
END $$;
GRANT CREATE ON SCHEMA edge TO edge_publisher;
GRANT SELECT(id,org_id,property_id,storage_path,item_id,update_id) ON public.photos TO edge_publisher;
DROP POLICY IF EXISTS edge_original_photo ON public.photos;
CREATE POLICY edge_original_photo ON public.photos FOR SELECT TO edge_publisher USING (
 org_id IN(SELECT org_id FROM edge.site) AND public.check_anon_access(property_id,'item_details')
);
-- Keep public-object metadata available to this non-login projection role for
-- custom-map/branding buckets too; every returned reference is scoped below.
DROP POLICY IF EXISTS edge_object ON storage.objects;
CREATE POLICY edge_object ON storage.objects FOR SELECT TO edge_publisher USING (
 EXISTS(SELECT FROM storage.buckets b WHERE b.id=bucket_id AND b.public)
);
DROP POLICY IF EXISTS edge_bucket ON storage.buckets;
CREATE POLICY edge_bucket ON storage.buckets FOR SELECT TO edge_publisher USING(public);

CREATE OR REPLACE FUNCTION edge.original_public_media(wanted_bucket text,wanted_path text,wanted_photo uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,storage,pg_temp AS $$
 WITH scope AS MATERIALIZED(SELECT edge.original_public_scope() data), eligible AS (
  SELECT f.metadata,f.updated_at,f.version,v.updated_at vault_updated,s.media_hosts
  FROM scope q JOIN edge.site s ON s.org_id::text=q.data->>'orgId'
  JOIN storage.objects f ON f.bucket_id=wanted_bucket AND f.name=wanted_path
  JOIN storage.buckets b ON b.id=f.bucket_id AND b.public
  LEFT JOIN public.vault_items v ON v.org_id=s.org_id AND v.storage_bucket=f.bucket_id AND v.storage_path=f.name
  WHERE q.data->>'eligible'='true' AND wanted_bucket<>'vault-private'
   AND f.archived_at IS NULL AND NOT coalesce(f.is_delete_marker,false)
   AND f.metadata->>'mimetype' IN('image/png','image/jpeg','image/webp','image/avif','image/gif')
   AND coalesce((f.metadata->>'size')::bigint,0) BETWEEN 1 AND 10485760
   AND (v.id IS NULL OR(v.visibility='public' AND v.moderation_status='approved'
     AND NOT EXISTS(SELECT FROM public.vault_item_property_exclusions e
       WHERE e.vault_item_id=v.id AND e.property_id=(q.data->>'propertyId')::uuid)))
   AND (
    (wanted_photo IS NOT NULL AND wanted_bucket='vault-public' AND q.data->>'canViewDetails'='true'
      AND EXISTS(SELECT FROM public.photos ph WHERE ph.id=wanted_photo AND ph.org_id=s.org_id
       AND ph.property_id=(q.data->>'propertyId')::uuid AND ph.storage_path=f.name))
    OR (wanted_photo IS NULL AND (
      v.id IS NOT NULL OR EXISTS(SELECT FROM public.org_memberships m
       WHERE m.org_id=s.org_id AND m.user_id=f.owner AND m.status='active')
    ))
   )
 ) SELECT jsonb_build_object('version',encode(sha256(convert_to(wanted_bucket||'/'||wanted_path||'/'||
    updated_at::text||'/'||coalesce(version,'')||'/'||coalesce(vault_updated::text,''),'UTF8')),'hex'),
    'type',metadata->>'mimetype','bytes',(metadata->>'size')::bigint,'hosts',to_jsonb(media_hosts)) FROM eligible LIMIT 1
$$;
ALTER FUNCTION edge.original_public_media(text,text,uuid) OWNER TO edge_publisher;
REVOKE ALL ON FUNCTION edge.original_public_media(text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION edge.original_public_media(text,text,uuid) TO edge_encoder;
REVOKE CREATE ON SCHEMA edge FROM edge_publisher;
COMMIT;
