import type { SiteConfig } from './types';
import { defaultLogos } from '@/lib/public-cache/logo-paths';

/** Same manifest for ordinary rendering and the prepared public interface. */
export function createAppManifest(config: SiteConfig, resolveLogo: (path: string) => string) {
  const name = config.pwaName || config.propertyName || config.siteName || 'FieldMapper';
  const icon = (variant: keyof typeof defaultLogos) => resolveLogo(config.logoUrl ? config.logoUrl + '/' + variant : defaultLogos[variant]);
  return { name, short_name: name.slice(0, 12), description: config.tagline || 'Field mapping for conservation teams',
    start_url: '/map', display: 'standalone', orientation: 'any', theme_color: '#2563eb', background_color: '#ffffff',
    icons: [{ src: icon('icon-192.png'), sizes: '192x192', type: 'image/png' },
      { src: icon('icon-512.png'), sizes: '512x512', type: 'image/png' },
      { src: icon('icon-512-maskable.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' }] };
}
