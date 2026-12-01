import { isNativeServerHost } from '@/lib/public-cache/site';
import { unstable_cache, revalidateTag } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { DEFAULT_CONFIG } from './defaults';
import { buildSiteConfig, type SiteConfig } from './types';
import { getPublicRenderContext } from '@/lib/public-cache/render-context';
import { originalUiLiveAccess } from '@/lib/public-cache/live-access';

const CACHE_TAG = 'site-config';

/**
 * Creates a Supabase client with service role for config reads.
 * Uses service role because orgs/properties have RLS requiring authentication,
 * but config needs to be readable for public pages (landing, about, map).
 */
function createConfigClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * Fetches site config by reading from orgs + properties.
 * Cached for 60 seconds, busted immediately via revalidateTag on admin save.
 */
async function readSiteConfig(scope?: { orgId: string; propertyId: string }): Promise<SiteConfig> {
    const supabase = createConfigClient();

    // Get the first org and its default property
    const orgQuery = supabase
      .from('orgs')
      .select('name, pwa_name, tagline, logo_url, favicon_url, theme, setup_complete, default_property_id, map_display_config, communications_enabled')
      .limit(1);
    // The clone can contain other tenants. Pin the public site configuration
    // to Springbrook's organization from migration 012.
    if (scope) orgQuery.eq('id', scope.orgId).abortSignal(AbortSignal.timeout(20_000));
    else if (process.env.FAIRBANKS_STAGING_HOST) orgQuery.eq('id', 'ddfc4974-49e1-4c13-b535-c39364560709');
    const { data: org, error: orgError } = await orgQuery.single();

    if (orgError || !org) {
      if (scope) throw Error('Public organization config unavailable');
      console.error('Failed to fetch org config:', orgError?.message);
      return { ...DEFAULT_CONFIG };
    }

    const propertyId = org.default_property_id;
    if (scope && propertyId !== scope.propertyId) throw Error('Public default property changed');
    if (!propertyId) {
      console.error('No default property configured');
      return { ...DEFAULT_CONFIG };
    }

    const propertyQuery = supabase
      .from('properties')
      .select('id, name, pwa_name, description, map_default_lat, map_default_lng, map_default_zoom, map_style, custom_map, about_content, about_page_enabled, footer_text, footer_links, custom_nav_items, logo_url, puck_pages, puck_root, puck_template, map_display_config')
      .eq('id', propertyId);
    if (scope) propertyQuery.eq('org_id', scope.orgId).eq('is_active', true).is('deleted_at', null).abortSignal(AbortSignal.timeout(20_000));
    const { data: property, error: propError } = await propertyQuery.single();

    if (propError || !property) {
      if (scope) throw Error('Public property config unavailable');
      console.error('Failed to fetch property config:', propError?.message);
      return { ...DEFAULT_CONFIG };
    }

    return buildSiteConfig(org, property);
}

const getCachedConfig = unstable_cache(
  () => readSiteConfig(),
  [CACHE_TAG],
  { revalidate: 60, tags: [CACHE_TAG] }
);

/** An explicit publisher reads fresh published columns, never the 60s visitor
 * config cache or fallback content. The enclosing revision witness detects a
 * concurrent config change. No draft/private column enters this read. */
export async function readConfigForPublicCapture(scope: { orgId: string; propertyId: string }): Promise<SiteConfig> {
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE !== 'true' ||
      !isNativeServerHost(process.env.FAIRBANKS_STAGING_HOST) ||
      !/^[a-f0-9-]{36}$/.test(scope.orgId) || !/^[a-f0-9-]{36}$/.test(scope.propertyId)) throw Error('Isolated public publisher required');
  return readSiteConfig(scope);
}

/** A publisher render uses its captured revision's public config. Ordinary
 * visitors retain the existing cache and tenant/auth behavior. */
export async function getConfig(): Promise<SiteConfig> {
  const prepared = getPublicRenderContext();
  if (prepared) return prepared.config;
  // SQL/import writers cannot call Next's tag invalidation. Cookie/RSC/private
  // variants deliberately use the live origin; they must not resurrect a
  // withdrawn published page from its ordinary 60-second config cache.
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE === 'true' &&
      isNativeServerHost(process.env.FAIRBANKS_STAGING_HOST)) {
    if ((await originalUiLiveAccess())?.restricted) return { ...DEFAULT_CONFIG };
    const propertyId = process.env.PUBLIC_READINESS_PROPERTY_ID;
    if (!propertyId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(propertyId)) return { ...DEFAULT_CONFIG };
    // The access check above authorizes this property, not an arbitrary future
    // org default. Bind the service read to the same scope as public capture.
    return readSiteConfig({ orgId: 'ddfc4974-49e1-4c13-b535-c39364560709', propertyId });
  }
  return getCachedConfig();
}

/**
 * Call this after saving config in admin to immediately bust the cache.
 */
export function invalidateConfig() {
  revalidateTag(CACHE_TAG);
}
