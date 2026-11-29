# 0015 — Update-driven public publication with durable property versions

## Status
Accepted for isolated staging implementation, 2026-11-28. Deployed acceptance and independent review are still in progress; see the update-driven cache procedure report.

## Context
The stable performance deployment serves public content quickly but its45-second read-through publication lease resumes Neon after inactivity. The new workload has infrequent writes and many reads between them. PostgreSQL remains authoritative; ordinary reads must use prepared durable edge data, including after a CDN miss or Durable Object process reconstruction. Normal committed changes target1–2seconds to other connected online clients; that target needs measured evidence.

The original migration checkout and completed performance environment remain intact. New work starts from stable`dd1acbbe` in`perf/update-cache-20261128`, with separate service names, credentials, storage and a dedicated Neon branch. ADR0013/0014 privacy, account isolation and offline reconciliation remain requirements.

## Publication authority and storage
A SQLite-backed PropertyPublication Durable Object per property owns complete immutable component bodies and its durable current-version pointer. A thin SiteDirectory Durable Object per public host stores only the durable host→organization/property binding and a monotonic binding revision. Prepare a destination property's version before advancing a changed directory binding. Do not independently maintain two copies of a content pointer.

Map markers, types, property display data, public settings, branding/landing content, approved geometry and images have independent content hashes. The versioned manifest references those immutable hashes. Unchanged components are reused, so marker edits do not redownload unchanged geometry or images. All referenced components/assets must be durable before the current pointer advances atomically. Older delayed jobs cannot replace a newer committed revision.

Published geometry must be assigned to the selected public property, have published status, and contain only approved display fields and geometry coordinates. Private source filenames, authors and arbitrary feature properties are excluded. Internal boundary-filtering grants do not by themselves authorize public serialization. Missing or unapproved assets fail safely rather than advertising incomplete content.

## Durable write capture and recovery
Use both a transactional PostgreSQL revision/outbox and an acknowledged durable pre-write intent. The intent must be stored in Durable Object storage before a supported gateway, administrative or import write begins. AFTER ROW triggers observe final normalized OLD/NEW scope, including inserts whose existing BEFORE triggers fill organization/property defaults. Register that intent with PostgreSQL through narrow metadata-only functions. Relevant database triggers take a site-scoped guard lock held through the transaction, require an intent covering that publication unit, advance a transactionally locked revision counter and append the outbox record. This establishes commit ordering; a standalone sequence does not.

Derive affected publication scopes from database OLD/NEW rows and relationships, including deletions, cascades and selected-property/domain switches. Scope publication metadata to the same site/property that its durable publisher drains. The current isolated public site is one scope; no A-scope intent may authorize an unobserved B-scope publication.

Capture organization/property/access/domain settings, markers/types, published boundary/layer assignments, membership inputs to public media ownership, vault moderation/visibility/exclusions, Storage objects/buckets and the source binding. QR eligibility is separate. Unrelated public.users/profile writes are not guarded; their signup trigger swallows exceptions and their data is not part of this public projection. Private bucket work must not unnecessarily block public reads or rebuild unrelated public data.

Known read-only permission/attribution RPCs avoid unnecessary fencing; a changed function still cannot commit public-affecting DML without the database guard. QR analytics-only counter updates do not advance the public revision. Gateway completion confirms the database operation, durably marks the publication job ready and starts a fast path backed by an alarm. It returns canonical business results without waiting for slow media processing. A renewable lease is held only while the real upstream operation is in flight, allowing long uploads. Recovery after a lost completion waits for lease expiry, takes the same PostgreSQL guard lock, and closes the expired intent before rebuilding. A late unstarted write then fails unless another acknowledged durable intent covers it. Client disconnect alone never proves rollback. Retrying publication never retries the business mutation.

Administrative SQL/import tools must use the provided pre-register/commit/publication wrapper. Unwrapped public-affecting DML rejects rather than silently escaping capture. Initial database/bootstrap restoration happens before activation; destructive schema maintenance needs the explicit publication maintenance protocol. Arbitrary privileged disabling of triggers is not a supported publication path.

Build from one consistent committed source revision under the existing non-owner NOBYPASSRLS public projection. Publisher metadata rights do not grant business-table writes or bypass RLS. Persist bodies before a monotonic atomic pointer advance; duplicate delivery and retries are idempotent. Mark database commit and public publication separately, including when publication fails. Alarms exist only for outstanding jobs and are removed when work settles; no periodic idle database polling or keep-alive is introduced.

## Online and offline readers
The current-version endpoint is NetworkOnly with no-store at the Worker, browser fetch and service worker. It precedes private-cookie routing and never fetches authenticated configuration or the live database. IndexedDB is last-known state, not online authority. Public HTML cannot permanently pin a version.

Each public version-body/media network request checks current durable binding/withdrawal eligibility BEFORE consulting the local Cloudflare Cache API. Cache API deletion is per-location, not a global purge. Retired public origin bodies are removed where required, and future network requests cannot retrieve withdrawn versions from another POP. Already downloaded browser/offline copies cannot be remotely erased. Protected routes/files always use fresh authorization.

Clients use hibernating property-version and site-binding WebSockets. Each handshake reports durable current state against the client's last-seen version. Initial/current reads and subscription handshakes close the read→subscribe race. Foreground/reconnection rechecks use only durable public endpoints. Ignore results from superseded binding epochs/versions, update only affected components, and never replace private canonical Dexie rows or pending/in-flight mutations with a public snapshot.

Transport loss may show clearly labeled last-known public data. HTTP401/403/404/410/503 are denials/unavailability, not permission to use stale offline content. Preserve account-bound capability fingerprints, authority epochs, FIFO replay, unknown legacy queues and blob recovery. Exact new-origin/API-cookie gates must be wired before hosted auth/offline use. Pre-protocol active clients need a supported upgrade/navigation boundary; do not force private editors to reload or promise retroactive push behavior.

## Verification and costs
Before the publication change, record the new clone's unchanged read-through baseline using the existing hero LCP and seven-marker/decoded-tile criteria. Add authoritative-current/version confirmation to final readiness. Preserve historical datasets and their distinct criteria.

Measure100 isolated normal edits with a declared operation mix and one outstanding business write, observing connected, fresh and reconnecting cohorts separately. Record commit confirmation, durable bodies ready, pointer publication and actual expected visible fields/removal/media. Use an explicit monotonic witness clock, RTT-bracketed clock calibration and uncertainty; trigger/transaction timestamps are not exact commit timestamps. Report empirical nearest-rank p50/p95/maximum, failures and operation breakdowns. Separate idle-first writes and fault/race strata.

Hosted verification includes old HTML/snapshots/IndexedDB, genuinely older active service workers, during-publication arrivals, CDN misses, durable object reconstruction with retained sockets, every mutation path, failure stages, duplicate/out-of-order delivery and withdrawal. Use two actual network origins/observed colos if available; no global claim from one browser. Confirm public reads leave Cloud Run/Neon asleep and dynamic/admin recovery remains correct.

SQLite Durable Objects are available on Workers Free. Hibernating sockets avoid idle duration billing; request, message, row/storage and publication activity still count toward shared quotas. Keep Cloud Run request billing/minimum0 and Neon autosuspend; report storage/secrets/images and total/shared allowance assumptions. No Redis, continuous replication, new subscription or always-on compute is selected.

## Consequences
Public read availability no longer depends on a sleeping source database. Consistency moves to the write/publication protocol, which must be enforced for every supported writer. Binding changes add a directory hop and second hibernating subscription. Publication failures can delay public visibility and must be explicit and recoverable. Independent deployed performance and auth/privacy/cache reviews remain release gates.

## Implementation details confirmed locally

Large immutable JSON bodies use bounded SQLite chunks, including UTF-16 boundary handling. Compact snapshots remain bounded at500KiB. Equal-version retries finalize a missing post-durability timing witness without losing the complete pointer. Timing witnesses persist across reconstruction; recovered witnesses are explicitly labeled. Publication tickets correlate canonical write acknowledgements with durable receipts. Single-use isolated fault controls default disabled and must be disabled again after hosted failure verification.

Authenticated full-map clients subscribe only for invalidation and re-read through their existing account-bound RLS path; shared public rows never enter their canonical Dexie cache. Their timing cohort must be reported separately from anonymous prepared-map clients. Ordinary private editors are not forcibly reloaded.
