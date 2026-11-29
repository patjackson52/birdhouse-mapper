# Fairbanks Eagle update-driven public cache

The isolated implementation is stable and deployed. Implementation, hosted
acceptance with the explicit measurement limits below, independent reviews,
fixture/resource cleanup, final natural-idle verification and archive closure
are complete. Work is finished with the measured limitations below; further
performance iterations are deferred.
This is the November 28, 2026 iteration requested in attachment
`45ac879a-ad38-4ebf-9a78-0eec6d77be7c`; no production cutover was performed.

## Selected deployment and isolation

- URL: https://fairbanks-eagle-update-cache.patjackson52.workers.dev
- Worktree `fairbanks-update-cache`, branch `perf/update-cache-20261128`, based on
  completed performance commit `dd1acbbe`.
- Worker `bf5ffc00-1526-4c58-9eeb-5d3960a11063`; DO runtime
  `publication-20261128-manual-v2`. Hosted fault controls disabled
  (`PUBLICATION_TESTS_ENABLED=false`, control endpoint404).
- Google Cloud `birdhouse-mapper` / `us-east1`: web `fairbanks-cache-00001-z4k`,
  API `fairbanks-compat-cache-00002-clz`. Request billing, min0/max2, startup CPU
  boost; web one1CPU/1GiB container, API four1CPU/512MiB containers.
- Dedicated Neon `fairbanks-cache-20261128` in `cool-butterfly-16015424`,
  0.25–2CU/default300s autosuspend. Distinct runtime roles and secrets.
- Separate private GCS `birdhouse-mapper-fairbanks-cache-files`, private R2
  `fairbanks-edge-update-cache-media` and `fairbanks-cache-{api,web,files}`
  identities. Only approved public WebPs were copied.

Original migration/performance checkouts remain clean at `d1bd9b07`/`dd1acbbe`.
Their deployments, production DNS, source Supabase data and Supabase Pro remain
intact. Production requests were limited to the frozen anonymous read-only
baseline. Raw diagnostics/source exports/operator credentials remain0600 under
`/Volumes/FairbanksMigration/update-cache` on encrypted APFS. Committed evidence
contains aggregate counts/timings and closed schemas. New-service request/stdout/
stderr Logging exclusions are enabled; provider lifecycle telemetry remains.
Worker workload observability is disabled. No private values belong in this report.

## Public loading

Final matrix:40 valid rows,20 fresh/revisit pairs, n5 per cell, selected Worker.
All actual fields/version/binding, scope, paint and map criteria passed. One
pre-DOM observer exception is separately retained (41 attempts), without a slow
load exclusion. No additional production visits were made for this final matrix.

Equivalent Chromium145/M4Pro profiles: desktop1150×850/DPR1/unthrottled;
emulated Pixel7 at393×851/DPR2.625,150ms latency,1.6Mbps down/750kbps up and4×CPU.
Map ready requires all7 actual markers, interaction and decoded tiles covering
at least6/9 viewport samples. The new client also verifies authoritative current
version/binding and matching fields. Landing LCP uses the actual hero's positive
paint renderTime; complete landing readiness separately includes authority.

Seconds, medians, n5 per cell:

| Journey | Source desktop fresh / revisit | New desktop fresh / revisit | Source mobile fresh / revisit | New mobile fresh / revisit |
|---|---:|---:|---:|---:|
| Landing hero LCP |1.181 /0.405|0.525 /0.381|10.785 /0.573|1.150 /0.437|
| Interactive map, markers and tiles |6.230 /0.836|0.982 /0.557|10.035 /0.991|1.719 /0.635|

Source means the live Vercel/Supabase site, measured earlier with the same
profiles; its provider state was not inspected. The new site's services were
proven asleep throughout ONE shared natural-idle episode. These are browser
journeys, not isolated SQL times, independent wake trials or population p95s.

New-site median [min,max], seconds:

| Criterion | Desktop fresh | Desktop revisit | Mobile fresh | Mobile revisit |
|---|---:|---:|---:|---:|
| Landing fully current/ready |0.962 [0.881,1.022]|0.392 [0.348,0.765]|1.173 [1.125,1.516]|0.445 [0.393,0.753]|
| Hero LCP |0.525 [0.469,0.553]|0.381 [0.342,0.418]|1.150 [1.113,1.501]|0.437 [0.380,0.741]|
| Map fully current/ready |0.982 [0.829,1.020]|0.557 [0.515,0.577]|1.719 [1.682,1.839]|0.635 [0.444,0.719]|

Map container/markers/usable-tiles medians, fresh then revisit: desktop
0.259/0.322/0.492s then0.086/0.097/0.125s; mobile0.539/0.791/1.714s then
0.198/0.214/0.227s. Tile coverage: desktop9/9, mobile fresh6–7/9/revisit9/9.
Landing headline/navigation medians fresh/revisit: desktop0.351/0.137s,
mobile0.522/0.193s. Every desktop map met3s and every revisit met1.5s.
Every desktop hero paint met1s. One fully authoritative landing reached1.022s,
slightly above the1s guideline; no further tuning was undertaken. Cached
page-target encoded0bytes does not mean zero origin traffic: SW response sizes
are recorded separately.

Before activating publication, the clone's unchanged read-through Worker was
also measured: landing fresh/revisit0.489/0.373s desktop,1.125/1.264s mobile;
map0.494/0.148s and1.671/0.207s. It lacked the final current-authority criterion.
The final protocol adds work, especially on cached maps, while meeting targets
and removing Node/database dependency. The baseline retains80 clean rows,
all106 attempts,26 fixed CPU-contention exclusions/replacements and2 separate
primers. Whole-pair exclusion was independent of timing outcomes.

Evidence: [final review](update-cache-load-review.jsonl),
[final rows](update-cache-load-final.jsonl),
[attempts](update-cache-load-attempts.jsonl),
[frozen baseline](update-cache-baseline.jsonl) and associated attempt/exclusion/
primer files; reproduce with `scripts/performance/summarize.ts`.

## Publication and client behavior

[ADR0015](../../docs/adr/0015-update-driven-public-publication-with-durable-property-versions.md)
and the [operator runbook](../../deploy/public-edge/README.md) specify the
protocol. PostgreSQL is authoritative. Durable SiteDirectory stores the host
binding and acknowledged writer jobs. SQLite PropertyPublication per property
stores complete bodies/chunks and an atomic monotonic current pointer. Public
HTML, current reads, immutable bodies and notifications do not start Node or
query PostgreSQL, including a local Cache API MISS.

`/public/{map,site}/current.json` precedes private-cookie routing and bypasses
browser/CDN/SW caches (`no-store`, client `cache:no-store`, SW NetworkOnly).
Prepared public HTML is no-store. Clients verify binding/revision/hashes and
matching rendered fields. Markers/types/property/settings/branding/geometry/
media/QR components have independent immutable hashes. Geometry strips source
filenames/authors/arbitrary properties and validates coordinates. Compact
snapshots cap at500,000bytes; larger bodies use bounded SQLite chunks.

Relevant gateway/SQL/import/admin writers first acknowledge a durable intent.
PostgreSQL AFTER ROW triggers capture normalized final OLD/NEW scope, require
that intent, serialize revisions and append the transactional outbox. Unwrapped
relevant DML/TRUNCATE rejects55000. Coverage includes site/org/property/access/
domain data, markers/types/layers/assignments, media ownership/membership/vault/
exclusions, public Storage and QR eligibility. Counter analytics/read-only RPCs
avoid unnecessary fencing. The metadata publisher cannot write business tables
or bypass RLS. Expiry closure compares leases under the PostgreSQL guard lock;
renewal is limited to an actually active upstream command.

Editors receive canonical authorized rows and opaque publication tickets;
newer pending local fields retain precedence. Complete consistent bodies/media
precede pointer advancement. Durable recovery/cleanup alarms run only while
work remains; no healthy-idle database poll. Duplicate/older work cannot regress
the pointer. Missing phase witnesses are repaired/labeled on equal-version
recovery. `publication_write.py` executes a business command ONCE and waits for
its receipt separately; an unknown response does not establish rollback.

Hibernating sockets close read/subscribe races and recheck reconnect/foreground.
Public clients replace affected components and preserve viewport/applicable
popup. Authenticated full-map invalidation re-reads through account/RLS sync,
retaining pending edits; its latency is a separate cohort. Old JavaScript gains
the protocol at a supported navigation/upgrade boundary, not retroactively.

Future body/media requests check durable eligibility before/after Cache API.
Withdrawn origin bodies/R2 objects are removed. Local deletion is not a global
purge proof; downloaded/offline copies cannot be remotely erased. Public offline
reopening has its own visibly stale document namespace. Private account-bound
workspaces/queues/blobs remain separate; anonymous public use opens no private
Dexie. HTTP/schema/hash errors do not grant offline authority.

## Update propagation

101 distinct business commits:100 planned cases (50 name/30 status/20 position)
and one explicitly unmeasured observer-validation edit. No replay. All300
observations matched actual fields/version/binding, all publication phases
completed,100 connected notifications and no receipt mismatch. Authority proof
passed297/300; three unknowns remain explicit.

Seconds, nearest-rank empirical p50/p95/maximum:

| Method / cohort | Verified / intended | Primary clock | p50 | p95 | Maximum |
|---|---:|---|---:|---:|---:|
| Timestamp / connected |46/47|Canonical ACK→visible|0.964|1.128|1.284 verified; overall unknown|
| Timestamp / fresh |47/47|Arrival→visible|0.865|1.054|2.936|
| Timestamp / reconnect |45/47|Network restored→visible|0.304|0.427|0.437 verified; overall unknown|
| Nonce / connected |53/53|Canonical ACK→visible|0.941|1.018|1.055|
| Nonce / fresh |53/53|Arrival→visible|0.805|1.000|1.171|
| Nonce / reconnect |53/53|Network restored→visible|0.303|0.395|0.407|

Both observers join the SAME native no-store request to its page response;
the method change added no fetch/business edit or application/deployment change.
Fresh arrival follows connected publication; its clock is not commit delay.
Reconnect excludes intentional offline time. The fresh2.936s outlier remains.
Mixed100 missing-rank p95 bounds are1.054–1.063s connected and0.394–0.408s
reconnect; overall maxima remain unbounded due to unknown observations.

Canonical ACK confirms commit but is not the actual commit instant. The retained
pre-dispatch mark precedes fsync/fetch and supplies a conservative upper bound,
not exact send time. Nonce pre-dispatch→ACK p50/p95/max:0.615/0.740/0.932s;
pre-dispatch→verified-visible:1.540/1.712/1.776s. Actual commit→visible lies between
ACK→visible and that upper bound. Empirical p95 causal interval:1.017–1.712s
nonce,1.127–1.890s timestamp including unknown,1.054–1.733s explicit mixed100.
Overall maximum is unknown. Results support normal1–2s, without a guarantee.

Across100 receipts ACK→snapshot-ready p95 midpoint0.492s (bounded clock interval
0.433–0.571), ACK→pointer-published0.527s (0.467–0.605); same-receipt ready→
published p9535ms (33–37), where shared clock offset cancels. Standing-client
observations200 transferred0bytes for previously cached unchanged components;
fresh clients have no reuse baseline. Normal measurements use one desktop
vantage (SEA); faults/cold recovery are separate.

[Freshness review](update-cache-freshness-review.jsonl), plans, attempts,
observer exclusions and [final rows](update-cache-freshness-final.jsonl) retain
all outcomes. `scripts/performance/review-freshness.py` reproduces bounds and
supersedes generic raw timeout lower bounds for unknown authority.

## Independent cache/auth/privacy/offline acceptance

Hosted before/during/after publication, direct/deep links, stale HTML/body/current/
legacy-IDB poisoning, installed SW authority, real older-SW upgrade, viewport/
popup and unchanged≥32KiB geometry no-refetch/same-DOM checks passed. A pending
shell deep-link popup gap was fixed (`4ee7009`) and rechecked, including no
reopening after dismissal.

Four single-use hosted faults (after commit, body storage, pointer update,
pointer acknowledgement) each committed once and recovered automatically with
complete hashes/no business replay. Duplicate end was safe; completed begin
rejected. Actual SQL wrapper/default normalization passed; its first child TLS
failure committed no write. Reverse completion used two distinct once-only
commits/intents: newer end first, older intent held pending, then both receipts
at highest revision/newest canonical value. Late older duplicate did not regress.
Arbitrary old prepared-state CAS is separately real-workerd-local proof.

Password/refresh, genuinely expired signed denial then same-session refresh,
admin edit/viewer denial, drafts, tenant scopes, public/private checksums and
signed private access passed. A/B offline scopes, denied/FIFO queues, expired
grants, pending blobs and unknown legacy queues had no cross-user replay.
Actual old SW→new upgrade preserved work and swept forbidden caches. Actual
Google login reached the platform; its OAuth AMR session retained original
subject/provider IDs. UI logout and removal of only that session passed.
Existing OAuth destinations remain alongside the explicitly approved additions.

Withdrawal denied future requests and physically removed2 approved R2 objects;
automatic same-ID reapproval restored exact pre-withdraw/baseline bytes with no
manual encoder/business retry. The earlier encoder failure/manual repair remains
a failure, not passing automatic evidence. Workers `redirect:error` caused it;
encoder now uses manual and rejects redirects/non-2xx. Deployments use immediate
DO code updates and verify runtime identity.

The rejected320ac matrix retains two genuine90s cached-tile failures and one
interrupted unknown. The [Fetch Standard](https://fetch.spec.whatwg.org/#main-fetch)
requires follow for cross-origin no-cors. `5c7bcf2` changed only allowlisted public
tiles, retaining credentials:omit; `763c45b` explicitly permits opaque0 in Serwist
CacheFirst. Final hosted review:24 eligible opaque entries,24 native no-cors/
follow/omit requests/no rejections,24 SW tile responses,9/9 revisit coverage and
ordinary offline image decoding. No tile credentials, unexpected hosts, page
errors, forbidden/current/body CacheStorage or anonymous private DB opens.
Fourteen offline ERR_ABORTED cancellations remain separate from genuine failures0.

A hermetic TLS/SW regression additionally uses offline no-store fetch to exclude
HTTP-cache fallback, then document replacement/image decode and provider Cookie0.
Hosted CSP allows tile images but excludes JS connect probes; it was not relaxed.
Scanner/CSP/shutdown attempts remain separately retained; all reviewer profiles/
processes are removed. See [privacy review](update-cache-privacy-review.jsonl),
`scripts/review-update-cache/`, `daef685` and `0ad26db`.

## Sleeping compute and recovery limits

Provider telemetry: both Node services literal active0/idle0 at20:57:00UTC;
Neon naturally suspended20:55:16UTC. Each final batch used fresh provider evidence.
After40 public visits closed21:19:40.415UTC,21:19:42.790 still showed four0 gauges
and Neon idle. ONE shared sleep episode, not40 independent wakes; no forced scale.

The SAME native directory/property sockets stayed open without pings/messages/
reconnects. After355.236s quiet both object incarnation markers changed while
binding/pointer/sockets survived. Closed21:32:01.277;21:32:16.960 provider check
still showed four0 gauges/Neon idle. Actual hosted durable reconstruction is
observed, not inferred from elapsed time. Workerd tests separately prove local
Cache API purge/MISS and complete reconstruction.

A role-free/secret-free one-shot temporary Cloud Run Job observed IAD; local
browsers observed SEA. IAD current/HTML were no-store, manifest/marker bodies
both actual MISS with correct hashes/revision. No backend/private request or
warm-up. Collector correction recovered the SAME execution's structured log,
without rerunning requests. Exact Job/identity are deleted, confirmed by successful
scoped inventories. Two real HTTP vantages are not global proof or two-browser
performance coverage.

Protected cold trial702 began from fresh all-zero/Neon-idle telemetry. Its observer
failed after26.664s and discarded phases: cold first-visible latency and failure
stage UNKNOWN; no replay. Naturally expired input rotated both tokens retaining
subject/session. A separate warm follow-up verified the EXACT saved output access
token via actual getUser200, one correct org-admin RLS row, protected UI200/
no-store and actual read-only Next Server Action200 with same subject/session.
This corroborates cold refresh/core dynamic behavior without inventing cold timing.
Warm strict overall flag stays false: one unexpected-origin request was blocked/
counted but its origin was not retained, so classification is unknown. DNS/old-host
guards remained active. No additional private visits/tuning.

Server-returned session cookies had Secure:false; attributes were preserved and
this inherited behavior was not changed here. Guarded targets are HTTPS; `.dev`
has browser HSTS preload ([Google](https://developers.googleblog.com/build-security-into-your-next-website/)).
That mitigation does not make Secure:true. Broad auth/privacy acceptance above
is separate from this constrained cold/warm performance attempt. Evidence:
[protected recovery](update-cache-protected-recovery.jsonl) and warm/attempt
files, [hibernation](update-cache-hibernation.jsonl),
[provider](update-cache-provider-final.jsonl) and
[final independent performance review](update-cache-independent-review.jsonl).

Final provider-only703 passed at21:59:23.349UTC after exact fixture cleanup.
The first subsequent literal four-zero sample was21:56:00UTC; final simultaneous
zero sample21:59:00UTC and natural Neon suspension completed21:59:15UTC. Branch,
selected routes/revisions and0.25–2CU settings were verified. The bounded driver
exited normally on observation21, without forced scaling or app/SQL requests.

## Cost and closure

No added paid subscription, always-on service, Redis, replication subscriber,
keep-alive or continuous DB poll. Request-billed min0 Cloud Run has zero idle
compute at zero; starts/requests/encoding still bill. Existing Neon Free limits
are shared. Hibernating sockets avoid idle DO duration; activity/SQL/storage count.
Workers Free DO allowances:100k requests/day,13kGB-s/day,50M rows read/day,
100k rows written/day,5GB aggregate storage, shared/finite.

Retained added inventory:12 active secret versions,73 private GCS objects/
40,072,772bytes,6 selected OCI manifests/186,168,434compressed bytes before layer
deduplication,2 approved R2 WebPs about178KiB. November28 list prices imply
$0.72/month secrets, about$0.017 registry upper bound and$0.001 GCS before shared
free allocations: approximately$0.74/month fixed plus usage/accesses/operations/
egress/rounding. The one-shot1CPU/0.5GiB Job's one-minute minimum is about$0.00114
before free allocation. Across all3 retained staging iterations42 active secret
versions imply$2.16–$2.52/month depending on shared free-version use. These are
estimates, not invoices/plan minima. Supabase Pro is unchanged/excluded.
Cloudflare subscription API403 prevented an independent account-statement audit;
no upgrade was selected.

Pricing checked November28,2026: [Cloud Run](https://cloud.google.com/run/pricing),
[request billing](https://docs.cloud.google.com/run/docs/configuring/billing-settings),
[DO](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[Secret Manager](https://cloud.google.com/secret-manager/pricing),
[GCS](https://cloud.google.com/storage/pricing),
[registry](https://cloud.google.com/artifact-registry/pricing),
[R2](https://developers.cloudflare.com/r2/pricing/),
[Neon Free guidance](https://neon.com/blog/how-to-make-the-most-of-neons-free-plan).

Exact cleanup removed baseline D1/binding (all other D1 retained), one zero-traffic
obsolete API revision and10 unreachable dedicated-cache manifests (all6 selected
transitive manifests retained). Remote Job/SA absent. Reviewer rows/binding/layers,
normal marker and both attributed auth principals/sessions removed. Original IDs/
marker fingerprints match. Final counts: users3 identities4 profiles5 markers7
updates10 memberships4 property-memberships0 objects73 buckets7 storage policies26.
Conservative final quietSince21:41:53UTC; no further root app/SQL/browser traffic.

Final checks:1,601 tests/223files, application TypeScript and separate Worker/client
TypeScript passed. Legacy edge21, real-workerd publication, hermetic account-offline/
TLS tile browser tests and production edge/SW builds passed. Selected Node22
Linux/amd64 Next production image built/pushed; subsequent client-only fixes need
no Node revision. No destructive dev:e2e was used. Independent deployed reviews
are separately committed. Known private-value scans passed113 changed files and178 new committed history
blobs, including retained runtime credentials/DSNs/cookies; earlier fixture and
source-marker scans also passed. The final report/evidence scan and archive
closure are recorded in the closeout aggregates. The operator volume was
detached normally at2026-11-28T22:02:24+00:00; encrypted archive retained, no force detach.

Representative commits: `41d3aab` protocol/ADR, `6464b5ac` encoder recovery,
`adf51a95` diagnostics/immediate DO updates, `4ee7009` item links,
`5c7bcf2`/`763c45b` tiles, `cd4c45b` normal propagation, `9231e63` causal bounds,
`daef685` hosted faults/races, `0ad26db` offline privacy, `c6eef33e` final40,
`f1f1124` hibernation, `2146ec2` warm verification/limits and `6ade6e0` final
independent review/provider idle. Root aggregates:
[closeout](update-cache-closeout.jsonl). Local commits only; no push or production
promotion requested.
