import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getPuckPreview } from '@/lib/config/puck-preview';
import { getConfig } from '@/lib/config/server';
import { HomeMapView } from '@/components/map/HomeMapView';
import { PerfOverlay } from '@/components/perf/PerfOverlay';
import { PlatformLanding } from '@/components/platform/PlatformLanding';
import { PuckPageRenderer } from '@/components/puck/PuckPageRenderer';
import { PreviewReloadListener } from '@/components/puck/PreviewReloadListener';
import type { Data } from '@puckeditor/core';
import { getPublicRenderContext } from '@/lib/public-cache/render-context';
import { PublicHomeSurface } from '@/components/puck/PublicSurfaces';

interface HomePageProps {
  searchParams: Record<string, string | string[] | undefined>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const headersList = await headers();
  const isPlatform = headersList.get('x-tenant-source') === 'platform';

  // Platform context — render platform home page
  if (isPlatform) {
    return <PlatformLanding />;
  }

  const config = await getConfig();
  if (getPublicRenderContext()?.view) return <PublicHomeSurface />;

  const previewRequested = searchParams?.preview === 'true';

  // Forward non-preview query params to /map (preserves deep links like ?item=123)
  if (!previewRequested && Object.keys(searchParams).length > 0) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams)) {
      if (typeof value === 'string') {
        query.set(key, value);
      } else if (Array.isArray(value)) {
        value.forEach((v) => query.append(key, v));
      }
    }
    redirect(`/map?${query.toString()}`);
  }

  // Puck home page — in preview mode use draft data if available
  const preview = await getPuckPreview(previewRequested, config.propertyId);
  const puckLandingData = preview?.puck_pages_draft?.['/'] ?? config.puckPages?.['/'];
  if (puckLandingData) {
    return (
      <main className="pb-20 md:pb-0">
        {preview && (
          <>
            <PreviewReloadListener />
            <div className="bg-yellow-100 px-4 py-2 text-center text-sm text-yellow-800">
              Preview Mode — This is a draft and not yet published.
            </div>
          </>
        )}
        <PuckPageRenderer data={puckLandingData as Data} path="/" />
      </main>
    );
  }

  // Fallback — render map
  return (
    <>
      <HomeMapView />
      <PerfOverlay />
    </>
  );
}
