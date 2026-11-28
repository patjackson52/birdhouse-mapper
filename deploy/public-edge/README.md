# Update-driven Fairbanks public edge

This worktree targets only the separate `fairbanks-eagle-update-cache` Worker,
`fairbanks-cache`/`fairbanks-compat-cache` Cloud Run services and dedicated
`fairbanks-cache-20261128` Neon branch. Keep the completed migration/performance
deployments, production DNS and Supabase Pro intact. See
[ADR0015](../../docs/adr/0015-update-driven-public-publication-with-durable-property-versions.md)
and the [acceptance report](../../memory/procedures/fairbanks-update-driven-cache.md)
for measured results, evidence boundaries and retained limitations.

The Worker serves explicitly published anonymous landing/map documents and
approved direct item links from prepared durable data. The full Next application
remains behind the relay for login, administration, middleware, Server Actions,
private data and explicit Full site/map navigation. It is not a static export.
Private/cookie/RSC/action requests are never shared public HTML.

## Read protocol

`SiteDirectory` holds the durable host binding and publication jobs; one SQLite
`PropertyPublication` per property owns its authoritative pointer, complete
snapshot and immutable bodies. A public request never starts Node or queries
Neon. Initial publication must be requested explicitly by an authorized operator.

- `/public/{map,site}/current.json` precedes private routing and is `no-store` at
  every HTTP/CDN layer. Clients use `cache: no-store`; the service worker uses
  NetworkOnly. Cached IndexedDB versions never supply online authority.
- `/public/map/body/<sha256>.json` serves immutable, hash-checked manifest and
  independent marker/type/property/settings/branding/geometry/media/QR bodies.
  Cache API MISS falls back to durable prepared bodies without source access.
- Public HTML is prepared and `no-store`. Its client rechecks the pointer and
  applies actual matching fields before marking the document verified. During a
  blocked publication, new arrivals receive a neutral retrying shell.
- Hibernating WebSockets signal property versions and binding changes. Handshake,
  reconnect and foreground checks close subscription races. Healthy idle clients
  do not poll. The map preserves its viewport and an applicable open popup.
- Immutable body/media eligibility is checked before and after local Cache API
  use. Withdrawn origin bodies and R2 objects are removed. Local cache deletion
  does not prove global eviction; already downloaded offline copies cannot be
  remotely erased.

The public service-worker fallback is a separate visibly stale prepared document.
Account-bound offline workspaces, pending edits and blobs remain separate. Public
snapshots never populate private Dexie. Protected reads and operations retain
fresh account/RLS checks.

## Write protocol and recovery

The gateway acknowledges a durable intent before a supported mutation. PostgreSQL
AFTER ROW triggers inspect normalized OLD/NEW scope, require an intent, serialize
the commit revision and append the transactional outbox. Unwrapped relevant DML
and TRUNCATE reject. Every SQL/import/admin writer must use
[`publication_write.py`](../../scripts/migration/publication_write.py); do not
disable triggers or introduce privileged unregistered writers.

The editor receives its canonical RLS-authorized row and an opaque publication
ticket. Publication proceeds outside that response path: pending jobs have durable
alarms/retry, complete consistent bodies/media precede the atomic monotonic
pointer, and duplicate/older work cannot replace newer content. A business write
is never automatically retried. Check its saved ticket separately after an
ambiguous outcome; database commit and public publication are distinct phases.

`POST /_edge/fence` accepts the internal Bearer secret, a fresh lowercase UUID in
`X-Fence-Nonce`, and `X-Fence-Action: begin|renew|end`. Renewal is limited to a real
active upstream command. `POST /_edge/publication-status` is observational; supply
`X-Publication-Ticket` for one receipt. Authorized `POST /_edge/publish` creates an
initial durable job. Never clear unknown pending writers indiscriminately.

The Node encoder alone resolves approved opaque IDs through `edge_encoder` and
uploads stripped bounded WebP bytes through protected `/_edge/media/<id>`. The
Worker uses manual redirect handling for outbound encoder fetches and rejects
redirects/non-2xx. Browser/Node fetches may use `redirect: error`. Public assets
remain under `/_edge/asset/<id>`; source paths/credentials never enter snapshots.

Eligible anonymous QR GETs submit one audited, non-retried analytics operation;
HEAD does not record a scan. Counter-only analytics do not fence publication.
Visible sign-in/full-app intent has a bounded durable warming lease, with no
periodic keep-alive.

## Deployment and local verification

Follow the [bootstrap runbook](../public-bootstrap/README.md). Supply the four
Worker secrets from encrypted0600 operator files: `EDGE_DATABASE_URL` (reader),
`EDGE_FENCE_SECRET`, `PAGES_ORIGIN_SECRET`, `PUBLIC_ANON_KEY`. Node encoding uses
its distinct encoder DSN. Keep Wrangler workload logs/metrics disabled and scoped
Cloud Run request/stdout/stderr exclusions in place. Never commit raw manifests,
sessions, private paths or diagnostics.

```sh
npm ci
npm test
npm run type-check
npm run test:runtime
npm run test:offline
npm run deploy
```

Use Node22.18+; install the matching Playwright Chromium if absent. `test:runtime`
runs the selected Vitest/workerd SQLite/Cache API/WebSocket publication tests.
The historical D1 runtime script is not the current architecture. Deployment uses
immediate Durable Object code updates; verify the controlled runtime marker and
selected Worker version before hosted review.

`PUBLICATION_TESTS_ENABLED` defaults to `false`. Temporary authenticated
single-use failure/one-key local-eviction controls are permitted only in an
exclusive isolated hosted test window, then disabled before acceptance. They
cannot accept arbitrary snapshot data or perform business writes. Coordinate
mutations and provider quiet windows with the measurement reviewer. The optional
`probe/remote.py` performs only public HTTP checks from a temporary real second
network origin, then deletes its exact Cloud Run Job and role-free identity.
