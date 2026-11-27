import { isAuthFailure, requireOrgAdmin } from '@/lib/auth/require-org';
import { createServiceClient } from '@/lib/supabase/server';
import type { PageMeta } from '@/lib/puck/page-utils';

interface EditorPuckData {
  puck_pages: Record<string, unknown> | null;
  puck_root: Record<string, unknown> | null;
  puck_template: string | null;
  puck_pages_draft: Record<string, unknown> | null;
  puck_root_draft: Record<string, unknown> | null;
  puck_page_meta: Record<string, PageMeta> | null;
}

export async function getEditorPuckData(expectedPropertyId?: string): Promise<
  { data: EditorPuckData } | { error: string }
> {
  const ctx = await requireOrgAdmin();
  if (isAuthFailure(ctx)) return ctx;

  let propertyId = ctx.tenant.propertyId;
  if (!propertyId) {
    const { data: org } = await ctx.supabase.from('orgs')
      .select('default_property_id').eq('id', ctx.orgId).single();
    propertyId = org?.default_property_id;
  }
  if (!propertyId || (expectedPropertyId && expectedPropertyId !== propertyId)) {
    return { error: 'Property unavailable' };
  }

  // Draft columns are private. Verify both tenant keys before returning them.
  const { data, error } = await createServiceClient().from('properties')
    .select('puck_pages, puck_root, puck_template, puck_pages_draft, puck_root_draft, puck_page_meta')
    .eq('id', propertyId).eq('org_id', ctx.orgId).single();
  if (error || !data) return { error: 'Property unavailable' };
  return { data };
}

export async function getPuckPreview(requested: boolean, propertyId: string | null) {
  if (!requested || !propertyId) return null;
  const result = await getEditorPuckData(propertyId);
  return 'data' in result ? result.data : null;
}
