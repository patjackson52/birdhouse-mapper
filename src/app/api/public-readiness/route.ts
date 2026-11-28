import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

/** A demand-only, anonymous, read-only operation across Next -> REST -> PostgreSQL. */
export async function GET() {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (process.env.FAIRBANKS_PUBLIC_EDGE_ENABLED !== 'true' ||
      !process.env.PUBLIC_READINESS_PROPERTY_ID) return new Response(null, { status:404, headers });
  try {
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth:{ persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } });
    const { data, error } = await client.from('properties').select('id')
      .eq('id',process.env.PUBLIC_READINESS_PROPERTY_ID).limit(1)
      .abortSignal(AbortSignal.timeout(45000));
    return new Response(null, { status:!error && data?.length === 1 ? 204 : 503, headers });
  } catch { return new Response(null, { status:503, headers }); }
}
