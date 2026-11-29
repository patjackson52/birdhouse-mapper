# Fairbanks staging on Cloudflare Pages

Deploy the contents of `site/` as a Pages Advanced Mode project. Each request reaches the full Next.js service in Cloud Run, including Server Actions, redirects, API routes and streaming responses. This version serves Next assets from the same revision as the HTML. Every request consumes a Pages Functions invocation.

Use a separate staging Pages project. Register its exact hostname as a Fairbanks domain in the staging database. Configure these bindings for the deployment environment in the Pages dashboard before publishing:

| Binding | Value |
| --- | --- |
| PUBLIC_HOSTS | Exact approved hostname(s), separated by commas, without scheme or wildcard. Start with the staging pages.dev hostname only. |
| CLOUD_RUN_ORIGIN | The HTTPS run.app origin of the staging Cloud Run service. |
| PAGES_ORIGIN_SECRET | Secret binding, at least 32 random characters, shared with the Cloud Run ingress. |

Cloud Run must enforce the same host allowlist and secret on all paths, replace Host with the validated forwarded host, and remove the secret before handing requests to Next. Cloud Run's network endpoint must accept the edge request without an end-user Google IAM identity. Never configure a Cloudflare Cache Everything rule for this staging hostname. Keep production OAuth, storage, privileged keys and domain records separate.

Run `node --test relay.test.mjs` here. With a verified healthy origin and environment bindings in place, upload with `wrangler pages deploy site --project-name fairbanks-eagle-staging --branch main`. Configure main as the Pages project's production branch (its hostname is still staging-only). Verify on that exact hostname, because a random deployment alias will be rejected unless explicitly approved.
