# Fairbanks original-interface cache results

Status: stable isolated staging checkpoint; original-interface loading,
update consistency, hosted offline and natural-idle/no-wake verification pass. This is a staging experiment, not a production cutover
or acceptance of the1–2second propagation target. Further caching/performance
redesign is deferred at the user's request.

URL: https://fairbanks-eagle-update-cache.patjackson52.workers.dev

The original Next interface replaces the reduced renderer: original typography,
layout, navigation, mobile bottom sheet, desktop detail panel, photos and map
controls. The “Full site”/“Full map & layers” escape links are gone. Original
public Next documents and their public read data are installed atomically;
authenticated/private operations continue through live authorization.

## Deployment and correctness

- Web `fairbanks-cache-00006-x5t`, image source `06fd1d8`; Worker
  `661268b4-bce5-461c-96b5-b1c34197d898`, source `d5858a9`.
- Native mode/publication enabled only on isolated B. Native unqualified variants
  forward to the original live app; they cannot reach the retired renderer.
- Five genuine Next documents,250 browser assets,35 raster objects. Current
  original dataset:7 items,17 public photos,0 public updates,3 knowledge articles,
  0 geometry layers. No inference of positive layer/update/attachment coverage
  from these zero counts.
- Ten manifest/component hashes, all document hashes and markers, current/view
  equality, sampled image bytes and representative compiled assets pass.
- Mobile/desktop six-route checks, details/photos, fullscreen/Escape and
  list-to-map deep links pass, with zero browser exceptions or public API/RSC
  requests. This is client-network evidence, separate from provider observations.
- A real password-protection withdrawal denies prepared documents and returns
  neutral content for anonymous cookie/RSC variants and the shared login layout.
  Restoration republishes correctly. Sign-in remains available.
- Hosted offline proof cuts all HTTPS CONNECT tunnels owned by the test browser,
  not just Chromium's offline emulation (which left navigation preload online).
  The current endpoint fails, response provenance matches guarded cached HTML,
  the original mobile sheet/photo reopen and decode offline, and reconnect
  returns to current data. Public offline reopening requires Cache Storage/Web Locks;
  unsupported storage cannot use an unsafe saved-page fallback. Already-downloaded
  copies cannot be remotely erased; storage access still follows its live bucket
  and authorization policy. Local browser tests also cover restrictive updates,
  explicit denials, account-bound pending edits and cross-account isolation.
- Password sign-in/token refresh, profile create/delete publication receipts and
  exact cleanup pass. Prior migration/update-cache role, private-file and edit
  evidence remains evidence of unchanged live paths; this is not a claim that
  every previous private-flow matrix was rerun after native mode.
- Independent source and bounded deployed public reviews found no remaining
  material privacy/authentication/cache blocker. They do not certify latency or
  replace the separately described owner-run functional checks.
- Full repository suite:1663 tests/244 files. App/edge types, real publication
  runtime, native offline and account-bound offline browser fixtures pass.
  Production Linux image build passes. GitHub e495d0c also passes lint,1663 tests,
  TypeScript/build, local migration dry run/reset, staging package checks and
  browser E2E after pinning Ubuntu24.04 and Supabase CLI2.84.2. PR340 tracks
  subsequent commit checks; promotion requires them to pass. No credentials, raw records, filenames,
  sessions, DSNs or private captures are included here.

## Browser loading

Three fresh/browser-revisit pairs per cell, one Mac/network location, same
Chromium and fixed profiles. Desktop1150×850 has no network/CPU throttle;
mobile393×851 uses150ms latency,1.6Mb/s down,0.75Mb/s up and4× CPU throttle.
These are empirical medians, not SLA/p95 estimates. Backend warmth was not
controlled. The production comparison was repeated after the Docker build ended.

Map readiness means seven rendered markers, an interactive map, and decoded
visible tiles covering at least six of nine viewport sample points. Landing
readiness requires headline/navigation plus actual primary-image LCP paint.
Native additionally matches the successful no-store current response to the
actual React public state/build and allows two animation frames for paint.
Production uses the same physical readiness criterion; it does not expose the
native publication protocol. This compares complete browser experiences, not
isolated database/server response latency.

| Profile / page | Supabase-backed fresh | Native fresh | Supabase browser revisit | Native browser revisit |
|---|---:|---:|---:|---:|
| Desktop home |1.08s|1.30s|0.41s|0.81s|
| Desktop map |6.43s|1.44s|0.94s|0.59s|
| Mobile4G home |10.62s|11.02s|0.45s|7.00s|
| Mobile4G map |9.66s|4.71s|0.88s|0.87s|

Including the native current/state/paint check, fresh maps are1.46s desktop and
4.73s mobile; revisits0.60s and0.89s. Native direct Cloud Run and RSC request
counts are zero in all24 measured visits. Nine of12 native revisits were already
service-worker-controlled at the capture point; this is a browser-revisit series,
not a uniformly installed-PWA series. Production control was not recorded.

Desktop map performance improves substantially. Mobile first-map load improves,
but the landing page does not. The mobile landing revisit is a material
regression. Current public-media reads deliberately recheck eligibility and
fetch bytes online (`no-store`); Cache Storage is an offline transport fallback.
That is a plausible source of the repeated-image cost, not a measured attribution
of the entire delay. It is deferred work, not an accepted performance win.
See the closed numerical evidence in `fairbanks-native-load-evidence.json`.

## Regeneration and edit visibility

The first installed corrected build (revision165) recorded capture14.419s,
artifacts35.707s, render1.439s, total51.699s. A later restoration generation
(revision167), with assets already staged, recorded0.920s capture,5.331s
artifacts,0.667s rendering, total6.963s. Latest clean generation179 records6.391s total (0.851s capture,4.884s artifacts,
0.612s render) with the same seven original items after fixture removal.
Provider warmth was uncontrolled; none is a complete from-scratch or provider-gated cold benchmark.

Five diagnostic fixture-name updates measured about22.2s median from a local
SQL COMMIT acknowledgement to the standing desktop original detail. That first
observer had generation fencing and matched completion notifications, but did
not assert the final paint recheck/pre-arm socket witness. It remains a limited
diagnostic series, not retroactively validated distribution evidence.

One separately guarded confirmation checks opened/handshaken subscription before
arming, generation-fenced single paint work, final current/name/visibility at the
timestamp, matching completion binding, and publication receipt. It measured
22.613s. One sample is a confirmation, not a latency distribution. The writer is
fenced owner SQL, not an application Save/REST timing. Python/browser clocks share
one host and have no separate exchange bounds; acknowledgement is after COMMIT
returns, not an exact server commit timestamp. Business commands are never
retried. Fixtures are exactly removed and cleanup publication is confirmed.

The1–2second target is missed. While publishing, the public tree is hidden behind
a publication notice to prevent withdrawal/stale-authority races; a slow update
therefore has a visible availability cost. No further performance tuning is
being added in this iteration. Fresh-client/reconnecting propagation cohorts and
per-write upload/pointer/binding phase distributions were not measured by this
standing-client confirmation.

## Idle and cost

One natural idle episode is verified. Before the test, Cloud Run web/API both
reported zero active and idle instances, and Neon completed natural suspension
at03:17:46Z. Four desktop original home/map fresh/revisit reads began03:18:33Z
and completed before the03:19:00Z zero-instance sample. At03:21:10Z both services
remained zero, Neon remained idle with the same suspension, no new instance or
database starts appeared, and no positive request interval overlapped/followed
the controlled reads. No service was forced down and no SQL/application workload
probe was used to establish sleep.

Fresh home/map including current-state/paint checking took1.52s/1.59s; revisit
0.89s/0.45s. This is one shared idle episode with four visits, not four independent
cold trials. Local runtime tests additionally evict caches/hibernate durable
objects without source reads; this hosted episode does not prove global CDN
or every Durable Object eviction. Closed evidence is
`fairbanks-native-idle-evidence.json`. Unavailable/invalid public-media aliases now
return terminal Worker410/404 instead of waking Next for a missing-image page.

 Cloud Run remains request-billed, min0/max2;
Neon remains0.25–2CU with300-second autosuspend. No periodic keepalive, continuous
CDC, Redis or other persistent service was added. B public documents/data/media
resolve through the durable prepared generation/R2, not database/application reads.
A client request count alone is not proof that providers stayed asleep.

Rates checked November28,2026: Cloud Run idle instances above minimum are not
charged under request-based billing; SQLite Durable Objects are available on the
Workers Free plan and hibernation-eligible objects incur no duration billing.
R2 Standard includes10GB-month,1million Class A and10million Class B requests per
month, with free egress. Above included usage the listed R2 rates are$0.015/GB-month,
$4.50/million Class A and$0.36/million Class B. These account-shared allowances
are not a promise of a$0 invoice. Build-image storage, database/storage, request
usage and account plan charges still apply; no paid-plan upgrade was introduced.

Primary pricing sources: [Cloud Run](https://cloud.google.com/run/pricing),
[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[R2](https://developers.cloudflare.com/r2/pricing/),
[Neon](https://neon.com/pricing). Neon Free currently lists100CU-hours/project/month
and1GB/project; current account usage/plan, not that allowance alone, determines
charges. The observed topology took about20minutes from its final dynamic request
interval until Neon suspension; idle grace/connection retention is not equivalent
to immediate zero compute after a request. Supabase Pro was retained.

## Reproduction and boundaries

Run the committed `scripts/performance/native-load.mjs` from repository root.
It admits only anonymous home/map visits to the explicit native or production
host. `NATIVE_LOAD_TARGET=native|production`, `NATIVE_LOAD_TRIALS=3`; fixed raw
outputs are0600 on the mounted encrypted operator volume. Optional asleep reads
require a fresh provider proof and save separately from the warm/uncontrolled
series. `native-freshness.py` uses the independently verified isolated clone,
holds an exclusive operator lease, creates only its own item, never retries a
business write and cleans that item in finally. A failed cleanup retains the lease
for explicit recovery rather than silently starting another run. `NATIVE_TIMING_TRIALS=1` selects one guarded confirmation.

Production benchmarking was anonymous/read-only. Production DNS, original
Supabase data and Supabase Pro remain unchanged; PR340 and production deployment
are not promoted on this experiment's evidence. Positive real layer/update/file
matrices, provider-gated cold-write timing and additional network locations are
explicit limits. The next caching approach should address landing media and
publication latency; it is outside this completion checkpoint.
