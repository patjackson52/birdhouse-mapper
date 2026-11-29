'use client';

import type { Data } from '@puckeditor/core';
import { usePublicCache } from '@/lib/public-cache/client';
import { HomeMapView } from '@/components/map/HomeMapView';
import { PuckPageRenderer } from './PuckPageRenderer';
import { PerfOverlay } from '@/components/perf/PerfOverlay';
import { AboutContent } from '@/components/layout/AboutContent';

/** Select the same original components from the current published config,
 * including switching between the site's landing page and map fallback. */
export function PublicHomeSurface() {
  const { view } = usePublicCache();
  if (!view) return null;
  const landing = view.config.puckPages?.['/'];
  return landing ? <main className="pb-20 md:pb-0"><PuckPageRenderer data={landing as Data} path="/" /></main> :
    <><HomeMapView /><PerfOverlay /></>;
}

export function PublicAboutSurface() {
  const { view } = usePublicCache();
  if (!view?.config.aboutPageEnabled) return <div className="p-6" role="status">This page is no longer publicly available.</div>;
  return <AboutContent content={view.config.aboutContent} />;
}
