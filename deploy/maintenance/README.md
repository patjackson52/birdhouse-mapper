# Fairbanks production maintenance

This scheduled Worker replaces the Fairbanks Vercel daily cron. It invokes the
existing temporary-account cleanup route at 00:00 UTC, preserving its schedule
and application logic. No HTTP route or workers.dev hostname is enabled.

Set a fresh production `CRON_SECRET` in Google Secret Manager for the Next web
service and use the same value in this Worker's `CRON_SECRET` binding. Its
`PAGES_ORIGIN_SECRET` must match the production web ingress. Keep both values in
secret-injected operator tooling. They are never build arguments or URL parameters.

Using the Wrangler installation under `deploy/public-edge`, generate bindings
with `wrangler types --config ../maintenance/wrangler.jsonc
../maintenance/bindings.d.ts --include-runtime=false --include-main-module=false`.
Run `node --test deploy/maintenance/maintenance.test.mjs` with Node 24 and
`tsc -p deploy/maintenance/tsconfig.json` before deployment. Validate the
configuration with `wrangler deploy --dry-run --config ../maintenance/wrangler.jsonc`.

Upload the two required secrets and deploy this Worker only after production
auth/publication fencing and the web service are ready. Verify a guarded call
to the existing cleanup route returns 200. After the actual-domain cutover passes,
disable the Fairbanks Vercel cron so it does not continue calling the retired
source. Keep the other Vercel projects' jobs unchanged.
