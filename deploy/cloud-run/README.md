# Cloud Run staging origin

This image runs the existing Next.js application, including middleware, Server Actions,
image optimization and generated service worker. It expects a Supabase-compatible
HTTP API providing Auth, REST, Storage and any RPCs the application calls. A Neon
Postgres connection string alone cannot supply that API.

Build from the repository root for Cloud Run's Linux amd64 runtime. Use the
isolated staging API URL and its publicly distributable anonymous key. Point the
public application URL at the Pages staging hostname. Supply any optional public
Google client/platform settings required for that deployment. Next embeds these
public values during the build.

```sh
docker buildx build --platform linux/amd64 --push \
  --build-arg NEXT_PUBLIC_SUPABASE_URL \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY \
  --build-arg NEXT_PUBLIC_GOOGLE_CLIENT_ID \
  --build-arg NEXT_PUBLIC_PLATFORM_DOMAIN \
  --build-arg NEXT_PUBLIC_APP_URL \
  -t "$STAGING_IMAGE" .
```

Configure a shared random secret of at least 32 bytes as a Pages secret and a
Secret Manager version named by `$ORIGIN_SECRET_VERSION` (example format
`pages-origin-secret:1`). The matching Cloud Run setting is
`PAGES_ORIGIN_SECRET`. `PUBLIC_HOSTS` contains the exact allowed Pages
hostnames, separated by commas. The imported active www.fairbankseagle.org tenant mapping is required. Set `FAIRBANKS_STAGING_HOST` to the same staging hostname used in `PUBLIC_HOSTS` so the app can select the Fairbanks tenant and keep callbacks on staging. Give the runtime service account access to the
specific secret versions it needs. Provide the isolated backend's service role
key and feature-specific runtime secrets by Secret Manager reference. Keep these
values outside the image and source tree.

```sh
gcloud run deploy fairbanks-stage \
  --project="$STAGING_GCP_PROJECT" --region="$STAGING_REGION" \
  --image="$STAGING_IMAGE" --service-account="$STAGING_RUNTIME_IDENTITY" \
  --port=8080 --min=0 --max=2 --memory=1Gi --allow-unauthenticated \
  --set-env-vars="PUBLIC_HOSTS=$STAGING_PAGES_HOST,FAIRBANKS_STAGING_HOST=$STAGING_PAGES_HOST,PLATFORM_DOMAIN=$STAGING_PLATFORM_DOMAIN" \
  --set-secrets="PAGES_ORIGIN_SECRET=$ORIGIN_SECRET_VERSION,SUPABASE_SERVICE_ROLE_KEY=$STAGING_ROLE_SECRET_VERSION"
```

Cloud Run accepts network requests from Pages. The ingress process checks the
shared secret, forwarded scheme and hostname before forwarding requests to Next
on loopback. The external service URL should return 403 on a direct request
without the Pages credential. Through Pages, verify tenant redirects, OAuth
callbacks, all session cookies and authenticated Server Actions. Configure
any scheduled jobs separately on staging and ensure their external side effects
use staging destinations before enabling them.
