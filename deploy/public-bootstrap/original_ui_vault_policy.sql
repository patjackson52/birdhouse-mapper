-- Dedicated version B clone only. This fixes the imported anonymous vault
-- SELECT policy's self-reference (42P17) without granting private metadata.
-- Apply with scripts/migration/publication_write.py; no row shapes/data change.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $$ BEGIN
 IF coalesce((SELECT host FROM edge.site),'') NOT IN ('fairbanks-eagle-update-cache.patjackson52.workers.dev','www.fairbankseagle.org')
 THEN RAISE EXCEPTION 'Dedicated version B clone required'; END IF;
END $$;
GRANT CREATE ON SCHEMA edge TO edge_publisher;

CREATE OR REPLACE FUNCTION edge.original_public_vault_row(wanted uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,edge,public,storage,pg_temp AS $$
 SELECT EXISTS(
  SELECT FROM edge.site s
  JOIN public.orgs o ON o.id=s.org_id
  JOIN public.custom_domains d ON d.org_id=o.id AND d.domain=s.source_domain AND d.status='active'
  JOIN public.properties p ON p.org_id=o.id AND p.id=coalesce(d.property_id,o.default_property_id)
  JOIN public.property_access_config a ON a.org_id=p.org_id AND a.property_id=p.id
  JOIN public.vault_items v ON v.org_id=s.org_id AND v.id=wanted
  JOIN storage.objects f ON f.bucket_id=v.storage_bucket AND f.name=v.storage_path
  JOIN storage.buckets b ON b.id=f.bucket_id AND b.public
  WHERE o.is_active AND o.allow_public_contributions
   AND p.is_active AND p.is_publicly_listed AND p.deleted_at IS NULL
   AND a.anon_access_enabled AND NOT a.password_protected
   AND v.visibility='public' AND v.storage_bucket='vault-public' AND v.moderation_status='approved'
   AND f.archived_at IS NULL AND NOT coalesce(f.is_delete_marker,false)
   AND NOT EXISTS(SELECT FROM public.vault_item_property_exclusions e WHERE e.vault_item_id=v.id AND e.property_id=p.id)
 )
$$;
ALTER FUNCTION edge.original_public_vault_row(uuid) OWNER TO edge_publisher;
REVOKE ALL ON FUNCTION edge.original_public_vault_row(uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA edge TO anon;
GRANT EXECUTE ON FUNCTION edge.original_public_vault_row(uuid) TO anon;

ALTER POLICY vault_items_public_approved ON public.vault_items
 TO anon USING (edge.original_public_vault_row(id));

REVOKE CREATE ON SCHEMA edge FROM edge_publisher;
COMMIT;
