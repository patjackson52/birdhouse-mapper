const endpoint = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const fail = () => { throw new Error('Provide the isolated Cloud Run staging gateway and its public anonymous JWT'); };
if (!/^fairbanks-compat-(?:staging|perf|cache|production)-[a-z0-9.-]+\.run\.app$/.test(endpoint.hostname) ||
    endpoint.protocol !== 'https:' || endpoint.port || endpoint.pathname !== '/' ||
    endpoint.username || endpoint.password || endpoint.search || endpoint.hash) fail();
if (endpoint.hostname.startsWith('fairbanks-compat-production-') &&
    (endpoint.origin !== 'https://fairbanks-compat-production-89400879355.us-east1.run.app' ||
     process.env.NEXT_PUBLIC_APP_URL !== 'https://www.fairbankseagle.org' ||
     process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE !== 'true')) fail();

// Next embeds this value in browser bundles. Only the compatibility gateway's
// staging anon JWT may be used; signature verification runs in gateway preflight.
const parts = key.split('.');
if (parts.length !== 3 || !parts.every(Boolean)) fail();
const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
if (claims.role !== 'anon' || claims.ref !== (endpoint.hostname.startsWith('fairbanks-compat-production-') ? 'fairbanks-production' : 'fairbanks-staging')) fail();
