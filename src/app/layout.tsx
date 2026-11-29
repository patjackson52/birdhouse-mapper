import '@/styles/globals.css';
import Navigation from '@/components/layout/Navigation';
import { PuckRootRenderer } from '@/components/puck/PuckRootRenderer';
import { ConfigProvider } from '@/lib/config/client';
import { getConfig } from '@/lib/config/server';
import { getPuckPreview } from '@/lib/config/puck-preview';
import { getLogoUrlServer } from '@/lib/config/logo-server';
import { resolveTheme, themeToCssVars } from '@/lib/config/themes';
import { UserLocationProvider } from '@/lib/location/provider';
import QueryProvider from '@/components/QueryProvider';
import { OfflineProvider } from '@/lib/offline/provider';
import { createClient } from '@/lib/supabase/server';
import type { Data } from '@puckeditor/core';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { getPublicRenderContext } from '@/lib/public-cache/render-context';
import { PublicCacheProvider } from '@/lib/public-cache/client';
import { originalUiLiveAccess } from '@/lib/public-cache/live-access';

export async function generateMetadata(): Promise<Metadata> {
  const headersList = await headers();
  if (headersList.get('x-tenant-source') === 'platform') {
    return {
      title: 'FieldMapper — Field mapping for conservation teams',
      description: 'Track nest boxes, wildlife stations, and field assets. Interactive maps, team collaboration, and public dashboards.',
    };
  }
  const config = await getConfig();
  return {
    title: config.siteName,
    description: config.tagline,
  };
}

export default async function RootLayout({
  children,
  modal,
}: {
  children: React.ReactNode;
  modal: React.ReactNode;
}) {
  const headersList = await headers();
  const isPlatform = headersList.get('x-tenant-source') === 'platform';

  if (isPlatform) {
    return (
      <html lang="en">
        <body className="antialiased">
          {children}
          {modal}
          <SpeedInsights />
        </body>
      </html>
    );
  }

  const publicRender = getPublicRenderContext();
  const liveAccess = publicRender ? null : await originalUiLiveAccess();
  if (liveAccess?.restricted && headersList.get('x-fieldmapper-public-auth') !== 'true') {
    return <html lang="en"><body><main><p>This public page is unavailable.</p><a href="/login">Sign in</a></main></body></html>;
  }
  const config = await getConfig();
  const theme = resolveTheme(config.theme, config.mapStyle);
  const cssVars = themeToCssVars(theme);

  const user = publicRender ? null : liveAccess ? liveAccess.user : (await createClient().auth.getUser()).data.user;

  const preview = publicRender ? null : await getPuckPreview(headersList.get('x-preview') === 'true', config.propertyId);
  const puckRoot = (preview?.puck_root_draft ?? config.puckRoot) as Data | null;
  const isAdminRoute = headersList.get('x-is-admin-route') === 'true';

  return (
    <html lang="en" data-native-public={publicRender?.view ? publicRender.build : undefined}>
      <head>
        <style dangerouslySetInnerHTML={{ __html: `:root { ${cssVars} }` }} />
        <link rel="manifest" href="/api/manifest.json" />
        <link rel="preconnect" href="https://basemaps.cartocdn.com" crossOrigin="anonymous" />
        <meta name="theme-color" content="#2563eb" />
        <link
          rel="icon"
          type="image/png"
          sizes="32x32"
          href={getLogoUrlServer(config.logoUrl, 'favicon-32.png')}
        />
        <link
          rel="apple-touch-icon"
          sizes="180x180"
          href={getLogoUrlServer(config.logoUrl, 'apple-touch-icon-180.png')}
        />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
      </head>
      <body className="min-h-screen flex flex-col">
        <PublicCacheProvider initial={publicRender?.view ?? null}>
        <ConfigProvider config={config} theme={theme}>
          <UserLocationProvider>
            <OfflineProvider initialUserId={user?.id??null}>
              <QueryProvider>
                {puckRoot && !isAdminRoute ? (
                  <PuckRootRenderer data={puckRoot}>
                    <main className="flex-1">{children}</main>
                  </PuckRootRenderer>
                ) : (
                  <>
                    <Navigation isAuthenticated={!!user} />
                    <main className="flex-1">{children}</main>
                  </>
                )}
                {modal}
              </QueryProvider>
            </OfflineProvider>
          </UserLocationProvider>
        </ConfigProvider>
        </PublicCacheProvider>
        {!publicRender?.view && <SpeedInsights />}
        <script
          dangerouslySetInnerHTML={{
            __html: `
      if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
          navigator.serviceWorker.register('/sw.js');
        });
      }
    `,
          }}
        />
      </body>
    </html>
  );
}
