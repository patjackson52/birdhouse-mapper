import { createClient } from '@/lib/supabase/client';
import { preparedPhotoUrl } from '@/lib/public-cache/client';

export type LogoVariant =
  | 'original.png'
  | 'icon-192.png'
  | 'icon-512.png'
  | 'icon-512-maskable.png'
  | 'favicon-32.png'
  | 'apple-touch-icon-180.png';

const DEFAULT_LOGO_PATH = '/defaults/logos/fieldmapper.png';

/**
 * Build the full public URL for a logo variant stored in the branding bucket.
 * If basePath is null, returns the default logo path.
 */
export function getLogoUrl(basePath: string | null, variant: LogoVariant): string {
  const prepared = preparedPhotoUrl(basePath ? `${basePath}/${variant}` : DEFAULT_LOGO_PATH);
  if (prepared) return prepared;
  if (!basePath) return DEFAULT_LOGO_PATH;

  const supabase = createClient();
  return supabase.storage.from('vault-public').getPublicUrl(`${basePath}/${variant}`).data.publicUrl;
}
