const sourceProject = 'uptovdyutcpngeeluhwx';
const endpoint = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const fail = () => { throw new Error('Provide an isolated HTTPS staging API and its public anonymous key'); };

if (endpoint.hostname === sourceProject + '.supabase.co' || endpoint.protocol !== 'https:' ||
    endpoint.username || endpoint.password || endpoint.search || endpoint.hash) fail();

// Next inlines this key in browser bundles. Accept only a publishable key or
// an explicitly anonymous JWT, and catch accidentally selected source-project JWTs.
if (!key.startsWith('sb_publishable_')) {
  const payload = key.split('.')[1];
  if (!payload) fail();
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (claims.role !== 'anon' || claims.ref === sourceProject) fail();
}
