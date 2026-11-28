# Fairbanks public edge rehearsal

The Worker serves ordinary anonymous document reads at the exact experimental host’s `/` and `/map`. The latter uses Leaflet and the approved marker projection. The full map, item links, preview, login, account, offline and Server Action requests use the Next relay. For a plain anonymous printed QR request the Worker checks the current publication and performs a parameterized boolean lookup with `edge.public_redirect(slug)`. A positive lookup with the same still-valid D1 epoch returns an uncached 302 to the exact site's root. Other destinations use the existing Next redirect flow. Only a positive GET queues a single scan RPC to the configured isolated API with `PUBLIC_ANON_KEY`. The non-idempotent mutation has no retry; a failed analytics request can lose a scan. HEAD does not generate the edge scan. Hashed JS/CSS contain code-owned assets only. Dynamic documents and tenant image responses use browser and CDN `no-store`.

An explicit Full site or Full map request preserves that choice for 30 minutes with a secure, host-only cookie. Snapshot-authored links allow only Home, Map, About and List. Other published links remain available through Full site. The Worker can share content-hashed Next JavaScript/CSS only when the origin returns HTTP 200, a matching MIME type, an explicit public immutable cache policy and no cookie or private variation. It fetches those files without visitor credentials.

The experimental host's service worker forces fresh network checks for public landing/map/media, authentication, administration and protected API reads. Activation removes matching older cached responses while preserving editor IndexedDB, pending mutations and map tiles.

## Local verification

Use Node 22.18+ and run these from this directory.

```sh
npm ci
npm test
npm run type-check
npx playwright install chromium
npm run test:runtime
```

The runtime smoke test drives the built Worker using local workerd, D1, R2 and Chromium. The fixture intercepts tile requests and disables all outbound calls. Unit tests exercise lost refresh/write races, overlapping pending writes, hard expiry, closed routing and serialization, and post-lookup media revocation. The D1 cache holds only the validated public projection.

## Configuration

Use `wrangler.jsonc` with the dedicated D1 ID, private R2 bucket, exact experiment hostname and isolated Cloud Run origin. Apply `schema.sql` to that D1 database before the first request. Inject `EDGE_DATABASE_URL`, `EDGE_FENCE_SECRET` `PAGES_ORIGIN_SECRET` and `PUBLIC_ANON_KEY` as Worker secrets from the staging secret store. The database role can execute the scoped snapshot and QR lookup functions. Set `COMPAT_API_URL` to the exact isolated compatibility API origin. A source timeout, failed validation, pending write, expired lease without successful refresh, or D1 failure produces an unavailable response. A withdrawn publication produces 404.

An authorized gateway first sends a bodyless POST to `/_edge/fence` with a Bearer credential, `X-Fence-Action: begin` and a new lowercase UUID in `X-Fence-Nonce`. After the write outcome is known, it sends `end` with the same nonce. Ambiguous outcomes remain pending until the operator reconciles them. D1 clears the snapshot and increments its epoch for each fence operation. Conditional installation requires that the epoch is unchanged and no write remains pending. The 45-second lease starts before the source query.

A trusted encoder can upload a stripped WebP of up to 1 MiB to `POST /_edge/media/<id>` with the fence Bearer credential. The opaque identifier and declared WebP type must occur in the current approved manifest. The Worker checks the WebP container, strips nothing itself, and rejects metadata-bearing chunks. Readers can use `GET` or `HEAD /_edge/asset/<id>`. The Worker checks manifest eligibility before opening R2 and again before returning bytes. Missing media leaves the hero’s designed fallback visible.

Sign-in and full-application navigation intent claim an atomic D1 warming lease. The browser omits credentials and the Worker calls only the trusted application’s `/api/public-readiness` route. Warming is limited to once per minute across all clients.
