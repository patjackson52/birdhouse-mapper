import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { getPublicOrigin } from '@/lib/domains/public-origin';
import { resolveTenant } from '@/lib/tenant/resolve';

export async function updateSession(request: NextRequest) {
  const appHeaders = new Headers();
  const responseCookies = new NextResponse().cookies;

  function withCookies(response: NextResponse) {
    for (const cookie of responseCookies.getAll()) response.cookies.set(cookie);
    return response;
  }

  // Build the request-header overrides after Supabase has refreshed the request cookies.
  function continueRequest() {
    return withCookies(NextResponse.next({ request, headers: appHeaders }));
  }

  function redirect(destination: string | URL, status?: number) {
    return withCookies(NextResponse.redirect(destination, status));
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }: { name: string; value: string }) =>
            request.cookies.set(name, value)
          );
          cookiesToSet.forEach(({ name, value, options }: { name: string; value: string; options: CookieOptions }) =>
            responseCookies.set(name, value, options)
          );
        },
      },
    }
  );

  const pathname = request.nextUrl.pathname;
  // Overwrite the route marker; caller headers cannot opt a public page into
  // the neutral authentication layout after anonymous access is withdrawn.
  request.headers.delete('x-fieldmapper-public-auth');
  if (['/login','/signup','/signin','/session-expired'].includes(pathname)) request.headers.set('x-fieldmapper-public-auth','true');
  const publicOrigin = getPublicOrigin(request);
  if (!publicOrigin) return new NextResponse(null, { status: 404 });
  // Explicit experimental infrastructure endpoints implement their own checks.
  // Readiness never refreshes a session or starts tenant/admin initialization.
  if (process.env.FAIRBANKS_PUBLIC_EDGE_ENABLED === 'true' &&
      ['/api/public-readiness','/api/public-media','/api/public-cache'].includes(pathname)) {
    return NextResponse.next();
  }
  // External ingress strips x-fieldmapper-* headers. Only the publisher's
  // loopback render may carry this ephemeral ticket; RootLayout independently
  // verifies its live registry entry before using any prepared data.
  if (process.env.FAIRBANKS_ORIGINAL_UI_CACHE === 'true' &&
      process.env.FAIRBANKS_STAGING_HOST === 'fairbanks-eagle-update-cache.patjackson52.workers.dev' &&
      /^https:\/\/fairbanks-eagle-update-cache\.patjackson52\.workers\.dev$/.test(publicOrigin) &&
      /^[a-f0-9]{64}$/.test(request.headers.get('x-fieldmapper-public-render') ?? '') &&
      !request.headers.has('cookie') && !request.headers.has('authorization')) {
    const forwarded = new Headers(request.headers);
    forwarded.set('x-tenant-source', 'custom_domain');
    return NextResponse.next({ request: { headers: forwarded } });
  }
  // Next standalone may construct request.url using the container's loopback
  // address. Redirects must use the validated browser-facing origin.
  const publicURL = () => {
    const url = new URL(publicOrigin);
    url.pathname = pathname;
    url.search = request.nextUrl.search;
    return url;
  };

  // --- Tenant resolution (Step 0) ---
  // Service-role client for tenant resolution (bypasses RLS on custom_domains)
  const tenantClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const hostname = request.headers.get('host') ?? 'localhost';
  const tenant = await resolveTenant(hostname, pathname, tenantClient);

  if (!tenant) {
    const url = request.nextUrl.clone();
    url.pathname = '/not-found';
    return withCookies(NextResponse.rewrite(url));
  }

  // Platform context — handle entirely here, then return early
  if (tenant?.source === 'platform') {
    // Refresh session
    const { data: { user } } = await supabase.auth.getUser();

    const isPlatformAuthRoute = ['/signup', '/signin'].includes(pathname);
    const isOnboard = pathname === '/onboard' || pathname.startsWith('/onboard');
    const isRoot = pathname === '/';
    const isAuthCallback = pathname.startsWith('/api/auth/');
    const isStaticAsset = pathname.startsWith('/_next/') || pathname.startsWith('/favicon');

    // Always pass through static assets and auth callbacks
    if (isStaticAsset || isAuthCallback) {
      appHeaders.set('x-tenant-source', 'platform');
      return continueRequest();
    }

    // Onboard requires auth
    if (isOnboard && !user) {
      return redirect(new URL('/signup', publicOrigin));
    }

    // Authenticated user on root — route to org or onboard
    if (isRoot && user) {
      // Find user's org and its primary custom domain (if any)
      const { data: membership } = await tenantClient
        .from('org_memberships')
        .select('orgs(slug, custom_domains(domain, is_primary))')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .limit(1)
        .single();

      const org = (membership?.orgs as any);
      if (org?.slug) {
        if (process.env.FAIRBANKS_STAGING_HOST) {
          return redirect(new URL('/manage', publicOrigin));
        }
        // Prefer the org's primary custom domain, fall back to platform subdomain
        const primaryDomain = org.custom_domains?.find((d: any) => d.is_primary)?.domain;
        if (primaryDomain) {
          return redirect(new URL(`https://${primaryDomain}/manage`));
        }
        const platformDomain = process.env.PLATFORM_DOMAIN;
        return redirect(
          new URL(`https://${org.slug}.${platformDomain}/manage`)
        );
      }
      return redirect(new URL('/onboard', publicOrigin));
    }

    // All other platform routes (/, /signup, /signin, /onboard with auth) — pass through
    appHeaders.set('x-tenant-source', 'platform');
    // Set cookie so client components (Navigation) can detect platform context
    responseCookies.set('x-tenant-source', 'platform', {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
    });
    return continueRequest();
  }

  // Inject tenant context as headers for server components
  appHeaders.set('x-org-id', tenant.orgId);
  appHeaders.set('x-org-slug', tenant.orgSlug);
  // Clear platform cookie in org context (in case user navigated from platform domain)
  responseCookies.delete('x-tenant-source');
  appHeaders.set('x-tenant-source', tenant.source);
  if (tenant.propertyId) appHeaders.set('x-property-id', tenant.propertyId);
  if (tenant.propertySlug) appHeaders.set('x-property-slug', tenant.propertySlug);
  if (request.nextUrl.searchParams.get('preview') === 'true') {
    appHeaders.set('x-preview', 'true');
  }

  // Flag admin routes so root layout can skip Puck chrome
  const isAdminContext =
    pathname.startsWith('/admin') ||
    pathname.startsWith('/org') ||
    /^\/p\/[^/]+\/admin/.test(pathname) ||
    pathname.startsWith('/account') ||
    pathname.startsWith('/setup');
  if (isAdminContext) {
    appHeaders.set('x-is-admin-route', 'true');
  }

  // --- QR code redirect handler ---
  if (pathname.startsWith('/go/')) {
    const slug = pathname.slice(4); // strip "/go/"
    if (slug) {
      const { data } = await supabase
        .from('redirects')
        .select('destination_url, property_id')
        .eq('slug', slug)
        .single();

      if (data) {
        // Build destination: if property_id is set, resolve to property landing page
        // Otherwise fall back to destination_url
        let destination = data.destination_url;
        if (data.property_id && tenant?.orgId) {
          // Redirect to the property's landing page on the current host
          const url = publicURL();
          url.pathname = '/';
          url.search = '';
          destination = url.toString();
        }

        // Hash IP for privacy-safe analytics (Web Crypto API for Edge Runtime)
        const forwarded = request.headers.get('x-forwarded-for');
        const ip = forwarded?.split(',')[0]?.trim() || 'unknown';
        const ipBytes = new TextEncoder().encode(ip);
        const hashBuffer = await crypto.subtle.digest('SHA-256', ipBytes);
        const ipHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
        const userAgent = request.headers.get('user-agent') || null;

        // Log scan in the background (fire-and-forget)
        supabase.rpc('log_scan', {
          slug_param: slug,
          user_agent_param: userAgent,
          ip_hash_param: ipHash,
        });

        return redirect(destination, 302);
      }
    }
    // Slug not found — return 404
    const url = request.nextUrl.clone();
    url.pathname = '/not-found';
    return withCookies(NextResponse.rewrite(url));
  }

  // --- IA migration redirects ---
  const iaRedirect = getIaRedirect(pathname);
  if (iaRedirect) {
    const url = publicURL();
    url.pathname = iaRedirect;
    return redirect(url, 308);
  }

  // --- Setup complete check ---
  const isSetupRoute = pathname === '/setup' || pathname.startsWith('/setup/');
  const isAuthCallback = pathname.startsWith('/api/auth/');
  const isStaticAsset = pathname.startsWith('/_next/') || pathname.startsWith('/favicon');
  const isAuthPage = ['/login', '/signup', '/signin'].includes(pathname);

  if (!isSetupRoute && !isAuthCallback && !isStaticAsset && !isAuthPage) {
    const setupDoneCookie = request.cookies.get('setup_done');

    if (!setupDoneCookie) {
      // Check database for setup_complete
      // Use tenantClient (service-role) since this runs for unauthenticated users
      const { data } = await tenantClient
        .from('orgs')
        .select('setup_complete')
        .eq('id', tenant.orgId)
        .single();

      const setupComplete = data?.setup_complete === true;

      if (setupComplete) {
        // Set cookie so we don't check DB on every request
        responseCookies.set('setup_done', 'true', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          maxAge: 60 * 60 * 24 * 365, // 1 year
        });
      } else {
        // Redirect to setup
        const url = publicURL();
        url.pathname = '/setup';
        return redirect(url);
      }
    }
  }

  // --- Session refresh (all routes) ---
  // Always call getUser() to keep Supabase session cookies fresh,
  // per Supabase SSR docs recommendation.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // --- Auth checks (only for protected routes) ---
  // Public maintenance viewer at /p/[slug]/maintenance/[id] is anon-accessible
  // (RLS gates by properties.is_active). Exempt it from the /p/ catch-all below.
  const isPublicMaintenanceViewer = /^\/p\/[^/]+\/maintenance\/[^/]+$/.test(pathname);

  const isProtectedRoute =
    !isPublicMaintenanceViewer && (
      pathname.startsWith('/manage') ||
      pathname.startsWith('/admin') ||
      pathname.startsWith('/org') ||
      pathname.startsWith('/platform') ||
      pathname.startsWith('/p/') ||
      pathname.startsWith('/account')
    );

  if (!isProtectedRoute) {
    return continueRequest();
  }

  if (!user) {
    const url = publicURL();
    url.pathname = '/login';
    url.searchParams.set('redirect', pathname);
    return redirect(url);
  }

  // Single combined profile query for admin + temp status
  const { data: profile } = await supabase
    .from('users')
    .select('is_platform_admin, is_temporary, session_expires_at, invite_id')
    .eq('id', user.id)
    .single();

  // Temp user session expired — sign out and redirect
  if (
    profile?.is_temporary &&
    profile.session_expires_at &&
    new Date(profile.session_expires_at) < new Date()
  ) {
    // Check if invite was convertible (for session-expired page message)
    let convertible = false;
    if (profile.invite_id) {
      const { data: invite } = await supabase
        .from('invites')
        .select('convertible')
        .eq('id', profile.invite_id)
        .single();
      convertible = invite?.convertible ?? false;
    }

    await supabase.auth.signOut();
    const url = publicURL();
    url.pathname = '/session-expired';
    if (convertible) url.searchParams.set('convertible', 'true');
    return redirect(url);
  }

  // Temp users cannot access admin routes
  if (profile?.is_temporary && (pathname.startsWith('/admin') || pathname.startsWith('/org') || /^\/p\/[^/]+\/admin/.test(pathname))) {
    const url = publicURL();
    url.pathname = '/manage';
    return redirect(url);
  }

  // Platform admin routes: only is_platform_admin users
  if (pathname.startsWith('/platform')) {
    if (!profile?.is_platform_admin) {
      const url = publicURL();
      url.pathname = '/';
      return redirect(url);
    }
    // Override tenant source so root layout renders minimal shell (no org theme)
    appHeaders.set('x-tenant-source', 'platform');
  }

  // Non-admin users cannot access admin routes
  const isAdminRoute =
    pathname.startsWith('/admin') ||
    pathname.startsWith('/org') ||
    /^\/p\/[^/]+\/admin/.test(pathname);

  if (isAdminRoute) {
    let isAdmin = profile?.is_platform_admin ?? false;
    if (!isAdmin) {
      const { data } = await supabase
        .from('org_memberships')
        .select('id, roles!inner(base_role)')
        .eq('user_id', user.id)
        .eq('org_id', tenant.orgId)
        .eq('status', 'active')
        .eq('roles.base_role', 'org_admin')
        .limit(1);
      isAdmin = (data?.length ?? 0) > 0;
    }
    if (!isAdmin) {
      const url = publicURL();
      url.pathname = '/manage';
      return redirect(url);
    }
  }

  // --- /manage → /p/[slug] redirect ---
  if (pathname.startsWith('/manage') && tenant.orgId) {
    const { data: org } = await tenantClient
      .from('orgs')
      .select('default_property_id, properties(slug)')
      .eq('id', tenant.orgId)
      .single();

    const defaultPropSlug = tenant.propertySlug || (org?.properties as any)?.[0]?.slug;
    if (defaultPropSlug) {
      const url = publicURL();
      const manageMap: Record<string, string> = {
        '/manage': `/p/${defaultPropSlug}`,
        '/manage/add': `/p/${defaultPropSlug}/add`,
        '/manage/offline': `/p/${defaultPropSlug}`,
      };

      const editMatch = pathname.match(/^\/manage\/edit\/(.+)$/);
      if (editMatch) {
        url.pathname = `/p/${defaultPropSlug}/edit/${editMatch[1]}`;
        return redirect(url, 308);
      }

      // /manage/update?item=X → /p/[slug]/update/X (new type picker).
      // /manage/update (no item) → /p/[slug] home, since we don't support
      // a standalone "pick an item first" flow in the public shell yet.
      if (pathname === '/manage/update') {
        const itemId = request.nextUrl.searchParams.get('item');
        url.search = '';
        url.pathname = itemId
          ? `/p/${defaultPropSlug}/update/${itemId}`
          : `/p/${defaultPropSlug}`;
        return redirect(url, 308);
      }

      if (manageMap[pathname]) {
        url.pathname = manageMap[pathname];
        return redirect(url, 308);
      }
    }
  }

  return continueRequest();
}

/**
 * Map old /admin and /manage routes to new IA routes.
 * Returns the new pathname, or null if no redirect needed.
 */
function getIaRedirect(pathname: string): string | null {
  // /admin/properties/[slug]/* → /p/[slug]/admin/*
  const propertyMatch = pathname.match(/^\/admin\/properties\/([^/]+)(\/.*)?$/);
  if (propertyMatch) {
    const slug = propertyMatch[1];
    const rest = propertyMatch[2] ?? '';
    if (rest === '/types') return '/org/types';
    if (rest === '/entity-types') return '/org/entity-types';
    return `/p/${slug}/admin${rest}`;
  }

  // /admin/* → /org/*
  const adminMap: Record<string, string> = {
    '/admin': '/org',
    '/admin/properties': '/org/properties',
    '/admin/members': '/org/members',
    '/admin/roles': '/org/roles',
    '/admin/vault': '/org/vault',
    '/admin/ai-context': '/org/ai-context',
    '/admin/geo-layers': '/org/geo-layers',
    '/admin/domains': '/org/domains',
    '/admin/access': '/org/access',
    '/admin/settings': '/org/settings',
  };

  const memberMatch = pathname.match(/^\/admin\/members\/(.+)$/);
  if (memberMatch) return `/org/members/${memberMatch[1]}`;

  const roleMatch = pathname.match(/^\/admin\/roles\/(.+)$/);
  if (roleMatch) return `/org/roles/${roleMatch[1]}`;

  if (adminMap[pathname]) return adminMap[pathname];

  return null;
}
