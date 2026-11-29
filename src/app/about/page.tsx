import { redirect } from 'next/navigation';
import { getConfig } from '@/lib/config/server';
import { AboutContent } from '@/components/layout/AboutContent';
import { getPublicRenderContext } from '@/lib/public-cache/render-context';
import { PublicAboutSurface } from '@/components/puck/PublicSurfaces';

export default async function AboutPage() {
  const config = await getConfig();

  if (!config.aboutPageEnabled) {
    redirect('/');
  }
  if (getPublicRenderContext()?.view) return <PublicAboutSurface />;
  return <AboutContent content={config.aboutContent} />;
}
