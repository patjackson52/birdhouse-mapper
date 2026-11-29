import { createClient } from '@/lib/supabase/client';
import { preparedPhotoUrl } from '@/lib/public-cache/client';

export function getPhotoUrl(storagePath: string): string {
  const prepared = preparedPhotoUrl(storagePath);
  if (prepared) return prepared;
  const supabase = createClient();
  return supabase.storage.from('vault-public').getPublicUrl(storagePath).data.publicUrl;
}
