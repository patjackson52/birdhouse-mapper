/** Run the existing cleanup route once daily, using server-only credentials. */
export async function runCleanup(env: Env, fetcher: typeof fetch = fetch): Promise<void> {
  if (env.PUBLIC_HOST !== 'www.fairbankseagle.org' ||
      env.CLOUD_RUN_ORIGIN !== 'https://fairbanks-production-89400879355.us-east1.run.app' ||
      typeof env.PAGES_ORIGIN_SECRET !== 'string' || env.PAGES_ORIGIN_SECRET.length < 32 ||
      typeof env.CRON_SECRET !== 'string' || env.CRON_SECRET.length < 32) {
    throw new Error('Production maintenance is not configured');
  }

  const response = await fetcher(env.CLOUD_RUN_ORIGIN + '/api/cron/cleanup-temp-accounts', {
    method: 'GET',
    redirect: 'error',
    headers: {
      authorization: 'Bearer ' + env.CRON_SECRET,
      'x-fieldmapper-origin-secret': env.PAGES_ORIGIN_SECRET,
      'x-forwarded-host': env.PUBLIC_HOST,
      'x-forwarded-proto': 'https',
    },
    signal: AbortSignal.timeout(120_000),
  });
  // The route finishes its database work before responding. No account data
  // or credentials from its response belong in Worker logs or HTTP responses.
  await response.body?.cancel();
  if (response.status !== 200) throw new Error(`Production cleanup failed (HTTP ${response.status})`);
}

export default {
  async scheduled(_controller, env) {
    await runCleanup(env);
  },
  fetch() {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
