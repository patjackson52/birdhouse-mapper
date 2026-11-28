# Fairbanks Eagle update-driven public cache

Status: implementation deployed to isolated staging; hosted acceptance IN PROGRESS. This report is a checkpoint, not completion evidence. The active user goal is attachment45ac879a-ad38-4ebf-9a78-0eec6d77be7c (November28,2026).

## Isolation and selected candidate

All work is in `fairbanks-update-cache`, branch `perf/update-cache-20261128`, based on completed performance commit `dd1acbbe`. Original `fairbanks-migration` and completed `fairbanks-performance` checkouts/environments remain intact. No production DNS, source Supabase data, Pro plan or production cutover is authorized.

- Public experiment: https://fairbanks-eagle-update-cache.patjackson52.workers.dev
- Worker candidate: `ab243f04-2566-4005-a51b-a63b1f6c94c3`.
- Cloud Run project `birdhouse-mapper`, region `us-east1`: API `fairbanks-compat-cache-00002-clz`, web `fairbanks-cache-00001-z4k`. Request billing, min0/max2, startup CPU boost. These revisions may be superseded during remaining verification; update this report before acceptance.
- Dedicated Neon branch `fairbanks-cache-20261128`, project `cool-butterfly-16015424`,0.25–2CU/default autosuspend. Runtime role passwords and JWT/origin/fence/HMAC secrets are distinct from retained deployments. Managed Neon role rotation avoids password literals in SQL/statistics.
- Separate private GCS bucket `birdhouse-mapper-fairbanks-cache-files`, private R2 `fairbanks-edge-update-cache-media`, service identities `fairbanks-cache-{api,web,files}`. Only already-approved public WebPs were copied between R2 buckets.
- The temporary baseline D1 is still bound but unused by the new publisher. Remove that exact resource/binding after acceptance tests; do not delete either retained deployment's database.

Operator state and all raw diagnostics/fixtures remain0600 files under `/Volumes/FairbanksMigration/update-cache` on the encrypted APFS volume. No business records, private paths, tokens, DSNs or secret values belong in this report or committed evidence. The exact new-service request/stdout/stderr Logging exclusion was independently rechecked enabled; lifecycle/system telemetry remains. Worker workload observability is disabled.

## Baseline before the publication change

The new clone's unchanged read-through Worker `1b9f2627-67d0-4dda-a303-0735896ada02` was measured before activating transactional capture or deploying Durable Objects. Node services were not deployed during this baseline; provider warmth was not independently asserted. The source website received anonymous read-only visits.

Same Chromium145/macOS/M4Pro protocol as the completed experiment: desktop1150×850/DPR1/unthrottled; mobile Pixel7/393×851/DPR2.625,150ms latency,1.6Mbps down/750kbps up/4×CPU. Landing requires the actual primary visual's positive LCP renderTime; map requires all7 published markers, interaction and decoded tiles covering at least6/9 viewport samples.

Seconds, medians; each cell n5:

| Target/journey | Desktop fresh | Desktop revisit | Mobile fresh | Mobile revisit |
|---|---:|---:|---:|---:|
| New read-through landing |0.489|0.373|1.125|1.264|
| New read-through map |0.494|0.148|1.671|0.207|
| Vercel/Supabase landing |1.181|0.405|10.785|0.573|
| Vercel/Supabase map |6.230|0.836|10.035|0.991|

The clean matrix has80 rows/all readiness and scope checks passed. All106 attempts are retained:26 rows excluded as whole fresh/cached pairs against a fixed CPU-contention boundary, then replaced;2 preparation visits remain separate. Exclusion was independent of timing outcomes. All browsers closed18:32:04.195610UTC. Reproduce ranges with `scripts/performance/summarize.ts`; see `update-cache-baseline*.jsonl`. Baseline evidence commit `bd8c1a4`; target isolation `0a1d2b28`.

## Implemented protocol

[ADR0015](../../docs/adr/0015-update-driven-public-publication-with-durable-property-versions.md) records the architecture. A durable SiteDirectory stores the host/property binding and writer jobs; a SQLite PropertyPublication owns complete bodies and its atomic monotonic content pointer. Reads, directory checks, public HTML, immutable bodies and notifications do not call PostgreSQL or Node.

`/public/map/current.json` and `/public/site/current.json` precede private-cookie routing and bypass browser/CDN/SW caching. Public bootstrap HTML carries a closed compact snapshot; clients hash-check reusable components, check the durable pointer and render the matching data before setting their verified/version/binding attributes. Marker/type/property/settings/branding/geometry/media/QR components have independent immutable hashes. Geometry strips source filenames, authors and arbitrary feature properties, and validates coordinate structure/bounds. Large bodies use bounded SQLite chunks; compact snapshots are capped at500,000bytes.

A durable pre-write intent is acknowledged before supported gateway or administrative writes. PostgreSQL AFTER ROW triggers inspect final normalized OLD/NEW scopes, take a transactional guard lock, require an active acknowledged intent, advance a transactionally serialized revision and append its outbox. Scope covers site binding, organization/property/access/domain data, markers/types/layers/assignments, media ownership/membership/vault/exclusions, public Storage objects/buckets and QR eligibility. Counter-only QR analytics and known read-only RPCs avoid unnecessary fencing. Unwrapped public-affecting DML rejects. The metadata publisher has no business-table write grants or RLS bypass.

The gateway renews only while a real upstream request is active. It returns canonical rows plus an opaque publication ticket after durable completion acknowledgement; encoding/rebuilding is outside the editor's response path. `publication_write.py` supplies the same acknowledged intent for SQL/import commands, executes a business command once and waits separately for its publication receipt. Expiry closure compares the observed lease under the PostgreSQL guard lock, so acknowledged renewal defeats an older closure. Unknown completion never implies rollback. Alarms exist only for pending/recovery/cleanup work.

Complete bodies and media precede pointer advancement. Body hashes/manifest completeness are validated, older jobs cannot replace newer versions, and duplicate delivery is idempotent. A missing post-commit timing witness is repaired on equal-version recovery and explicitly labeled recovered; complete durable data remains usable. Private status/ticket reads are observational and never trigger reconciliation. Future body/media network requests pass current durable withdrawal checks before Cache API lookup; retired origin bodies/R2 media are removed. Cache API deletion is local to a POP. Already downloaded browser/offline copies cannot be remotely erased.

Hibernating property/version and site-binding sockets recheck current state at subscription, reconnect and foreground return. The public cache never populates private Dexie. Authenticated full-map clients receive invalidation only and re-read through their verified account/RLS sync, retaining pending local overlays. Their latency is a separate cohort. Canonical row responses are installed immediately after successful account-bound writes; newer pending field edits retain precedence. Ordinary private editors are not forcibly reloaded.

Public offline reopening uses a separate last-known prepared-document namespace with a visible stale notice. The current endpoint is always NetworkOnly/no-store; immutable bodies can reuse HTTP cache. HTTP denials/schema/hash failures are unavailable/retry conditions, not offline grants. The account-bound neutral workspace, authority epochs/fingerprints, pending claims/blobs and unknown legacy queues remain separate. Older active JavaScript acquires the new live protocol at a supported navigation/upgrade boundary; do not claim retroactive push behavior for code that never implemented it.

## Evidence so far

- TypeScript: Next and separate Worker/client projects passed.
- Full repository Vitest:1,580 tests/218 files passed. Relevant canonical/SW tests20 passed; gateway7 and legacy edge routing/projection tests21 passed.
- New Vitest closed-projection/component tests plus actual workerd SQLite/Cache API/WebSocket runtime tests passed. Runtime coverage includes cache purge/MISS without source reads, real DO eviction with the SAME hibernating socket, durable timing preservation, post-commit/source/body/pointer/ack failure retry, duplicate completion, completed-begin rejection, missing-ack equal-version recovery, complete advertised body sets and withdrawal of retired URLs. Synthetic source adapter; this is not hosted SQL/fault acceptance.
- Node22 Linux/amd64 production Next image built/pushed successfully. Docker Hub metadata stalled; build used the already-installed Node22 runtime layers from the retained experiment as its local base, with explicit build dev dependencies. Runtime secrets remained Secret Manager references.
- New hosted anonymous landing/map smoke: both reached authoritative-current verification, map rendered7 markers, actual SW controller present,0 page errors and0 unexpected hosts. This was functional smoke, not a timed final performance series.
- Independent source review found and resolved trigger ordering, analytics fencing, expiry/renewal, equal-version crash recovery, subscription invalidation, geometry structure, canonical composite identity and public/private offline-fallback issues. Independent deployed account/auth/file/offline review is currently running with an exclusive disposable-fixture window.

## Remaining release gates

1. Finish independent deployed auth/roles/tenant/files/account-offline/real older-SW upgrade checks, exact fixture cleanup and original-record equality. Coordinate the reviewer's exclusive fixture window before starting propagation fixtures.
2. Google OAuth additions were approved by the user and saved in the existing separate staging client (provider confirmed OAuth client saved). Existing destinations remain. Actual new callback sign-in remains pending; issuer-signed expired-token denial plus same-real-session refresh has passed the independent hosted review.
3. Run hosted A–F cache/race/withdrawal/fault cases and normal100 isolated edits, using actual visible fields/removal/media and the opaque write ticket. Report commit-confirmed ACK vs exact database commit distinctly, durable phase clocks/uncertainty, empirical p50/p95/max, connected/fresh/reconnecting cohorts, failures and per-operation mix. Observe the connected client before observer reads/fresh arrivals can affect that trial. Separate idle-first and fault/race strata.
4. Final same-profile desktop/mobile fresh/revisit matrix, unchanged-large-body transfer checks, real older-controller PWA, stale HTML/body/IDB poisoning and public offline reconnect. Use two real network origins/observed colos if available; explicitly limit evidence if only one is available.
5. Provider-proven natural Cloud Run zero/Neon suspension; public content after CDN miss/DO reconstruction while compute stays asleep; correct subsequent dynamic/admin recovery. No keep-alive, replication subscriber, paid-plan minimum or forced scale-down.
6. Recheck actual billing/storage/plan assumptions, exact unused-resource cleanup, disable the temporary authenticated single-use hosted fault controls (deployed override is currently TRUE; config defaults FALSE), remove baseline D1, rerun checks warranted by final fixes, focused commits and final clean worktree/report. Finish independent deployed performance/privacy reviews, secret scan, fixture cleanup and final provider idle proof before closing the encrypted archive/marking the goal complete.

## Cost assumptions to verify at close

No new subscription or always-on compute was selected. Cloud Run min0/request billing has no idle compute charge at zero; requests/start/stop/encoding still consume billed time. Neon uses the existing Free project allowance with autosuspend. SQLite Durable Objects are available on Workers Free (100,000 requests/day,13,000GB-s/day,100,000 rows written/day,5GB aggregate storage); hibernating sockets avoid idle duration, while activity and SQL rows still count. Allowances are shared, not dedicated guarantees.

Twelve additional active Secret Manager versions imply at most about$0.72/month marginal full-month version cost before the billing account's shared free allocation. GCS/R2/registry storage, object operations/egress, Worker/DO/publication/message activity, secrets accesses and compute require final observed sizing. Existing Supabase Pro remains untouched and outside this estimate. Do not present this provisional estimate as a final bill or promise unlimited free traffic.

Pricing checked November28,2026: [Cloudflare DO](https://developers.cloudflare.com/durable-objects/platform/pricing/), [Cloud Run](https://cloud.google.com/run/pricing), [request billing](https://docs.cloud.google.com/run/docs/configuring/billing-settings), [Secret Manager](https://cloud.google.com/secret-manager/pricing), [Neon Free guidance](https://neon.com/blog/how-to-make-the-most-of-neons-free-plan). Final cost calculations must use the deployed account/plan and current provider inventory.

## Corrective media-restoration checkpoint

The independent frozen deployment review passed password/auth refresh, roles, tenant isolation, draft protection, public/private object checksums, account-bound offline queues, an actual baseline service worker→new worker upgrade, stale public offline reopening and exact fixture cleanup (`e39a929`). Original counts remained users3/identities4/profiles5/markers7/updates10/memberships4/objects73/buckets7/storage policies26. No original record/identity/binding changed after cleanup.

The initial withdrawal→restore gate FAILED: withdrawn R2 bytes were correctly deleted but automatic restoration could not reach the encoder. One authorized manual encoder operation restored approved bytes, allowing exact cleanup; this was remediation, not a passing automatic recovery test. A second focused candidate (`415ef00f`, API002) retained the failure and exposed a controlled phase=encode/last_http=null diagnostic. Primary Cloudflare Request documentation identified the exact incompatibility: Workers throws before sending fetch with redirect:error. The Worker encoder call now uses manual and rejects non-2xx/redirect responses. Browser/Node redirect:error calls remain valid.

Candidate `c493f15a` also uses an awaited100ms durable alarm (no request-background publication), bounded durable failure backoff and controlled phase counters, and orders an in-flight R2 withdrawal delete before a newly acknowledged database writer. A real workerd regression now exercises missing-media preparation through an actual outbound fetch, authenticated Worker upload, physical R2 withdrawal and same-ID automatic restoration; it also checks redirect rejection without external secret forwarding. Focused hosted corrected-candidate restoration is still pending; do not claim acceptance until that run and immutable-byte comparisons pass without manual repair or business-write retry.

The corrected focused hosted recheck passed on `ab243f04` with asserted runtime `publication-20261128-manual-v2`: both approved images denied on future network requests and physically absent from R2 after withdrawal; automatic reapproval restored2 objects without manual encoding or business retry. Bytes matched both durably saved per-ID pre-withdraw hashes and the retained original baseline artifacts. Exact source/binding/record equality,7markers/2images and jobs0 were re-established. The6.671s SQL-submit→receipt functional clock includes preintent and connection setup; it is NOT a commit-confirmed propagation benchmark. See review/evidence commit `1a3d86f0`. Earlier failures remain retained. Future deployments explicitly use immediate Durable Object code updates and verify the controlled runtime identity; the uninstrumented prior object's actual code version cannot be proved retrospectively.
