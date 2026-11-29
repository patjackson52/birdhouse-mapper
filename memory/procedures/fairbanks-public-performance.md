# Fairbanks public-entry performance experiment

Selected deployment: [experimental site](https://fairbanks-eagle-performance.patjackson52.workers.dev). Branch `perf/edge-public-20261127`, based on `migration/cloudflare-neon` at `d1bd9b07`. The original checkout, production DNS, source Supabase and Supabase Pro are unchanged.

The public path now serves a small published-only Worker landing/map rather than waiting for the complete Next application, authentication and offline initialization. Five fresh desktop map visits had median **0.475s**, versus **7.158s** on current Supabase-backed production. The final evidence includes60 actual-hero warm landing comparisons,3 independent cold desktop maps, cold mobile map and painted landings, and the genuinely expired protected session. Desktop cold landing and one cold map miss their targets; the stable implementation is retained for this iteration. Final natural-idle evidence is recorded below.

## Selected configuration and isolation

| Component | Selected deployment |
|---|---|
| Worker | `99b10772-89b8-4220-8cb1-e96d407afa36` |
| Cloud Run web | `fairbanks-perf-00004-hw7`, 100% traffic |
| Cloud Run API | `fairbanks-compat-perf-00002-jvx`, 100% traffic |
| Api image | `sha256:fb05158f47be99d055d99ef8edf12652fdaa1b25ee52764aae3bcdce14b5803d` |
| Web image | `sha256:3ed66fffadf94c429a8713698d9dde71f1d81e47c64b35623cd9ec29f5618e35` |
| Region/project | `us-east1` / `birdhouse-mapper` |
| Dedicated Neon branch | `fairbanks-perf-20261127`, min active0.25/max2CU, default300s autosuspend, Free |
| D1 / private R2 | `fairbanks-edge-performance` / `fairbanks-edge-performance-media` |
| Private GCS | `birdhouse-mapper-fairbanks-perf-files` |
| Publication SQL | `dcb8c255`, live source MD5 `d97f0f8be02285334dcfd5aa0090730a` |

Both Cloud Run services use request billing, minimum0/maximum2 and startup CPU boost. Web has1CPU/1GiB; API has four1CPU/512MiB containers. Dedicated runtime identities and separate JWT, database, HMAC, origin and fence secrets keep the experiment isolated. No new subscription, keep-alive, scheduler or always-on compute was added. Observed pure-public inactivity after a cold trial led to Neon suspension in about5m26s from its first request (about5m21s after rendering/measurement wait), consistent with the configured five-minute inactivity policy. Earlier roughly15-minute browser→database tails occurred while Node lifecycles also settled; their cause is not proven. The original web already had startup CPU boost; this is not a measured boost A/B improvement.

Operator credentials, sessions, original object metadata and diagnostic details stay on the encrypted migration volume,0600 files/0700 directories. Workload request/stdout/stderr logs were excluded before service deployment; lifecycle/system telemetry remains available. Worker observability and preview URLs are disabled. Tracked evidence contains fixed labels, timings and counts, without records, page text, raw URLs, HARs, screenshots, cookies or tokens.

## Measurement protocol

Host: macOS arm64 Darwin25.2.0, Apple M4 Pro14 logical CPUs, Node24.13.0, Chromium145.0.7632.6. Desktop:1150×850 CSS pixels, DPR1, unthrottled CPU/network. Mobile4G: Pixel7 emulation393×851, DPR2.625, touch,150ms latency,1.6Mbps down/750kbps up and4× page CPU throttling. This is controlled emulation, not a handset measurement. Service-worker target transfers are separately counted.

Every fresh/cached pair starts with empty asset/IndexedDB caches in a new browser context; protected cases intentionally start with synthetic session cookies. A same-context revisit follows `about:blank`. Browser process, DNS, connection and provider CDN caches can remain warm across contexts. Production provider state was not visible, so its repeated visits are not provider-proven warm or cold. Production received anonymous read-only landing/map visits only, never authentication, QR, writes or SQL.

- Final useful-landing rows require the actual published headline, visible Map navigation and the configured primary hero's own LargestContentfulPaint entry with a positive renderTime. Both the exact element and current image URL must match in browser memory. Text/another image, gradients, loadTime fallback and resource completion cannot pass. The observer adds no image fetch. All60 warm comparisons matched the real hero. This is Chromium145's reported paint time, not a physical-display photograph.
- Earlier landing rows used visible computed CSS plus completed ResourceTiming at an animation frame; `<img>` resources awaited decode but CSS backgrounds did not. Those original rows remain in their original files as **loaded-CSS** evidence and are not final paint claims. All map and private/intent criteria are unchanged.
- Map readiness requires a visible container, all7 expected markers, a rendered interactive marker target and decoded tiles covering at least6/9 viewport points. Container/spinner paint alone does not pass.
- Immediate landing→map clocks start at the original navigation; click-relative clocks are retained separately. Intent tests cover immediate clicks,2s dwell after pointer/focus intent, and a2s pre-touch wait followed by a120ms real press. Separate real pans test map interaction.
- Provider cold gates require actual web/API active+idle counts all zero, dedicated Neon suspended after the preceding clients closed, and subsequent lifecycle/resume corroboration. Resize-related suspension is excluded. Whole-second database operation clocks only support bounded attribution.
- Tables give median seconds (observed minimum–maximum), n=5 per fresh/cached cell. All attempts are retained. No tiny sample is labeled p95.

See [browser/provider protocol](../../scripts/performance/README.md), [aggregate summarizer](../../scripts/performance/summarize.ts), [W3C LCP definition](https://www.w3.org/TR/largest-contentful-paint/) and [LCP candidate eligibility](https://web.dev/articles/lcp). The sampler requires the actual hero, not whichever text/image happens to be largest.

## Before and after

### Current baselines

Landing rows use the final `lcp-paint-v1` comparison in `performance-paint.jsonl`; map rows use the original baseline protocol/file. Each displayed cell is n=5.

| Site/profile/journey | Fresh | Cached |
|---|---:|---:|
|Supabase production, desktop, landing|1.221 (1.141–1.401)|0.561 (0.390–0.597)|
|Supabase production, desktop, direct map|7.158 (6.139–9.526)|0.940 (0.781–1.184)|
|Supabase production, desktop, immediate landing→map|7.496 (7.006–8.325)|1.713 (1.355–1.919)|
|Supabase production, mobile4g, landing|10.849 (10.648–12.269)|0.641 (0.412–0.921)|
|Supabase production, mobile4g, direct map|10.296 (10.062–11.529)|1.187 (1.065–1.255)|
|Supabase production, mobile4g, immediate landing→map|11.763 (11.571–13.106)|1.618 (1.509–1.710)|
|Original migration, desktop, landing|1.597 (1.569–2.361)|1.241 (1.141–1.382)|
|Original migration, desktop, direct map|6.378 (5.327–7.070)|1.374 (1.039–1.475)|
|Original migration, desktop, immediate landing→map|6.289 (5.611–7.366)|1.784 (1.585–1.967)|
|Original migration, mobile4g, landing|10.837 (10.741–14.486)|10.121 (10.089–10.164)|
|Original migration, mobile4g, direct map|16.055 (15.913–17.374)|0.936 (0.901–0.998)|
|Original migration, mobile4g, immediate landing→map|18.570 (18.380–21.347)|1.316 (1.248–1.385)|

The original migration also had one provider-confirmed all-asleep desktop direct-map visit:16.270s document TTFB and21.921s map readiness. A single earlier9.8s observation is not a fixed warm-instance requirement.

Production fresh direct-map median TTFB was0.178s while ready-map time was7.158s. Most waiting was after the first HTML byte, in application initialization/hydration/data/tile work. Fresh desktop map transfers were1,185,884 encoded bytes/106 browser requests on production, versus2,577,732 bytes/114 on original migration. Cached medians were824 bytes/75 requests and622,198 bytes/78 respectively. Counts include cache-served browser requests and are not billable origin transaction counts.

Both original and fast maps use OpenStreetMap Standard without a configured custom overlay in the imported configuration. The full renderer uses tile subdomains, the Worker the canonical host. Layout, CDN state and tile caching affect bytes/timings; this measures complete deployed entry paths rather than an isolated runtime/language A/B.

### Selected public path, warm

| Site/profile/journey | Fresh | Cached |
|---|---:|---:|
|Selected, desktop, landing|0.481 (0.377–0.545)|0.346 (0.326–0.422)|
|Selected, desktop, direct map|0.475 (0.440–0.669)|0.135 (0.107–0.294)|
|Selected, desktop, immediate landing→map|0.692 (0.585–0.801)|0.251 (0.228–0.435)|
|Selected, desktop, synthetic QR|0.966 (0.875–1.172)|0.518 (0.362–0.673)|
|Selected, mobile4g, landing|1.073 (0.981–1.346)|1.192 (1.157–1.237)|
|Selected, mobile4g, direct map|1.695 (1.660–1.716)|0.211 (0.200–0.212)|
|Selected, mobile4g, immediate landing→map|2.166 (2.112–2.240)|0.429 (0.419–0.436)|
|Selected, mobile4g, synthetic QR|2.502 (2.347–2.594)|0.636 (0.610–0.727)|

The original147-case selected warm matrix passed its recorded readiness/scope checks with no HTTP5xx;127 nonlanding cases remain the selected map/QR/intent evidence. Final landing cells above come from the separately labeled60-row paint comparison (20 per site, n=5 per profile/cache cell). Source migration warm gauges and Neon activity were confirmed before its timed batch; its excluded preparation visit is not a comparison sample.

The earlier loaded-CSS experiment desktop landing median was0.896s (0.367–1.041), including a real1.041s target miss under that weaker criterion. That history is retained. The new paint series ran later on the unchanged deployment; differences between windows/methods do not establish a new product/SQL improvement. Earlier aggregate variation could not separate D1, source refresh, R2 and network time.

Cached mobile landing regressed from production0.641s to selected1.192s. Revocable images remain no-store and transfer again, an explicit consistency/transfer tradeoff. Cached maps improved and remain below1.5s.

Fresh direct-map median milestones:

| Profile | Document TTFB | Container | All markers | Usable tiles/map | Bytes / requests at ready |
|---|---:|---:|---:|---:|---:|
|Desktop|0.170s|0.279s|0.309s|0.475s|324,012 /24|
|Mobile4G|0.179s|0.517s|0.746s|1.695s|92,806 /16|

Cached direct maps transferred median2,768 bytes desktop/2,764 mobile; median readiness0.135s/0.211s. Five real immediate map pans responded in39–44ms. Bulk offline synchronization does not run on this initial public path.

### Full application and visible intent

The20 retained protected members-page samples were collected on web004/API002 after the offline changes and before the SQL-only public-query optimization. Their private code paths/images are identical to the selected deployment, at the same restored0.25CU capacity. They do not execute the changed public snapshot and are separately labeled: desktop fresh5.617s (5.542–5.775), cached5.249s (5.229–5.279); mobile fresh7.926s (7.917–8.176), cached5.252s (5.196–5.301), n=5 each. These are private administration timings, not public map timings.

Selected immediate Sign In totals from original landing navigation: desktop fresh1.458s (1.008–2.392), cached0.477s (0.458–0.649); mobile fresh4.246s (4.207–4.410), cached0.671s (0.663–0.692), n=5 each. All41 immediate/hover/focus/touch variants showed a visible notice over paint opportunities; first feedback marks12–170ms. These are visible-DOM/nested-RAF opportunities, not a guaranteed physical paint duration. A CSP-hashed inline handler preserves that feedback when external intent JavaScript is withheld. Warming is read-only, verifies an actual database path, and is deduplicated/bounded per local/global minute. Ordinary public visits do not start the Node services merely to keep them warm.

Each of41 Sign In cases observed one noncritical404 for the optional Vercel Speed Insights script. Forms remained interactive. This pre-existing Vercel-only integration is a known limitation on Cloud Run; it is not a failed application chunk or silently excluded readiness failure.

The fully cold direct protected navigation recorded23.884s members readiness and21.232s document TTFB. Its originally expired credential refreshed to a new unexpired token for the same subject; both access and refresh values rotated. It was used exactly once. Unlike a Sign In click, direct protected entry has no early Worker wake notice before the document; this remains a visible-delay limitation. Provider backfill is recorded in the cold evidence section.

A separate earlier app-cold/Neon-already-active Sign In visit on identical after-click code took12.417s after click/13.253s total. The first visible-DOM feedback mark was52ms after click and the second nested-RAF paint opportunity54ms; provider web/API starts followed the click. This demonstrates the remaining application wake delay and is not mixed with fully cold protected-session results.

## Final natural cold trials

The three final desktop direct-map trials had median1.955s, range1.924–3.178s (n=3). Two met3s and the first missed it. The first followed more than8hours already suspended; subsequent trials followed new natural idle cycles. All six public visits resumed only Neon and had no Cloud Run starts/requests. The protected first-navigation legitimately started the complete application and verified all five expired-session/rotation assertions. No failed cold attempt was rerun or suppressed.

Each row is one independently suspended first visit, fresh browser, selected0.25–2CU/database query and pinned deployment. Times are seconds from the controlled first request. Original landing rows below use the **loaded-CSS** criterion, not proven hero paint; stronger landing measurements are separate.

| Trial / profile / route | First request UTC | TTFB | Headline / nav | Container | Markers | Visual / tiles | Ready | Bytes / requests |
|---|---|---:|---:|---:|---:|---:|---:|---:|
|1 / desktop / direct-map|16:01:04.692|2.831|—|2.968|3.001|3.178|3.178|264,743 / 24|
|2 / desktop / direct-map|16:06:34.161|1.520|—|1.663|1.699|1.955|1.955|266,071 / 24|
|3 / desktop / direct-map|16:12:01.330|1.562|—|1.695|1.728|1.924|1.924|340,455 / 24|
|4 / desktop / landing|16:17:28.479|1.900|2.043 / 2.043|—|—|2.212|2.212|99,054 / 5|
|5 / mobile4g / direct-map|16:22:55.006|1.939|—|2.285|2.520|3.431|3.431|81,973 / 16|
|6 / mobile4g / landing|16:28:22.518|1.432|1.746 / 1.747|—|—|2.279|2.279|124,589 / 5|
|7 / desktop / protected|16:34:34.960|21.232|—|—|—|—|23.884|487,645 / 36|

| Trial | New successful Neon suspension UTC | Provider gate UTC | Matching resume finish UTC | Delayed corroboration UTC |
|---|---|---|---|---|
|1|07:27:16|16:00:49.502|16:01:05|16:04:57.901|
|2|16:06:31|16:06:32.844|16:06:35|16:09:38.048|
|3|16:11:46|16:12:00.142|16:12:02|16:15:05.059|
|4|16:17:16|16:17:27.232|16:17:29|16:20:32.587|
|5|16:22:46|16:22:53.825|16:22:56|16:26:00.159|
|6|16:28:15|16:28:21.362|16:28:23|16:31:26.353|
|7|16:33:46|16:34:33.902|16:34:40|16:38:00.511|

Provider dates are2026-11-28 UTC. The first gate carried the literal07:29 Cloud Run zero samples forward through16:00:49 with no later starts/completed requests or service changes; the current Neon state was independently idle. Each later public gate required a new successful suspension after the preceding visit. Database operation clocks have1s precision, so they bound resume time rather than explain all latency. The first public trial resumed in the16:01:05 second; its remaining pre-TTFB interval contains network/provider/projection/Worker work, not SQL alone.

For the protected16:34:34.960 request, the web lifecycle start was16:34:35.388 and API lifecycle entries16:34:37.002; two API log entries do not prove two instances. Neon resume finished in16:34:40, and the first completed-request bucket was16:35. The resulting23.884s readiness includes21.232s document TTFB. The same-subject incoming-expired→unexpired/access+refresh rotation booleans all passed. Direct protected entry has no early Worker notice; the separate Sign In click test does.

### Final cold landing paint verification

The opt-in `lcp-paint-v1` cold series confirmed the actual primary hero element/image URL with positive LCP renderTime, without another image fetch. Each profile has one independent cold sample (n=1), not a percentile. Both started after a new successful Neon suspension and zero Node services; delayed provider records corroborated the matching resumes and no Node starts/requests. These strengthen the earlier loaded-CSS bounds without changing the deployment.

| Profile | Suspension UTC | First request UTC | TTFB | Headline / nav | Hero paint / useful landing | Bytes / requests |
|---|---|---|---:|---:|---:|---:|
|desktop|17:02:31|17:02:35.117|1.490|1.547 / 1.547|1.750|99,036 / 5|
|mobile4g|17:08:01|17:08:48.004|1.356|1.689 / 1.689|2.310|139,562 / 5|

Desktop1.750s misses the1s target; mobile2.310s meets2.5s in this single cold sample. The independent reviewer accepted both after delayed provider corroboration. All browser clients closed by17:08:52 UTC. Only provider-control observations followed.

### Acceptance and closure

| Target | Measured selected result | Outcome |
|---|---|---|
|Desktop useful landing≤1s|Warm0.481s (0.377–0.545), n5; actual-paint cold1.750s, n1|Cold target missed|
|Desktop direct map≤3s including asleep|Warm0.475s; cold median1.955s (1.924–3.178), n3|One of3 cold trials missed|
|Cached map≤1.5s|Desktop0.135s (0.107–0.294), mobile0.211s (0.200–0.212), n5 each|Met in measured samples; faster than baseline|
|Mobile4G landing≤2.5s|Warm1.073s (0.981–1.346), n5; actual-paint cold2.310s, n1|Met in measured samples|
|Mobile4G map≤5s|Warm1.695s, n5; cold3.431s, n1|Met in measured samples|
|Publication changes≤60s|Final direct edit45.24s; restrictive gateway changes/fences and withdrawal passed|Met in tested paths|
|Zero idle / added fixed≤$1 per month|Min0/request billing; estimated$0.72–$0.74, final provider proof below|Within configured/estimated budget|

The45s publication lease still depends on Neon after expiry; backend-outage-independent landing is not established. Direct protected entry still takes23.884s cold and has no early Worker notice. Per user direction on2026-11-28, retain this stable implementation, document these limits and defer a new caching approach to a separate iteration. No production cutover is included.

## Why the public path is faster and its consistency limits

[ADR0013](../../docs/adr/0013-demand-driven-public-entry.md) records the narrow Worker design. It renders the current published landing components and a small Leaflet map from one scoped snapshot, immutable hashed code and two approved re-encoded WebPs. Full Next14 middleware, Server Actions, authentication, session refresh and private files remain on the existing Node/API path. An exact sole setup cookie can use the public path; auth/unknown/full-app cookies, actions, RSC and protected navigation retain private no-store behavior.

The database publisher is a non-login, non-owner, NOBYPASSRLS role with scoped column/policy grants. The Worker reader can execute only the fixed projection/boolean QR lookup; a separate encoder role resolves eligible originals. The active domain→organization/property binding, listed/active/undeleted publication, anonymous access, password protection, independent map/item gates and current RLS are enforced. Markers contain only approved minimal fields. Draft/meta/private fields never enter the snapshot.

D1 reads use the primary. Every read enforces a45s lease anchored before SQL fetch and pending write fences. Relevant gateway REST/RPC/storage writes acquire per-request nonces before forwarding and settle only after upstream completion; both transitions increment the epoch. Overlapping writes or unknown outcomes fail closed, without stale fallback/304. Direct SQL edits age out by the lease. Independent final review observed a direct edit at45.24s, beneath60s; initial51.79s observation used6s polling. The exact audited `log_scan` counter RPC alone is exempt from fencing. Only a real eligible QR GET submits one non-retried scan; HEAD does not.

Public HTML, JSON and media are no-store. Images require approved source hosts, canonical public-bucket references, live object version, ownership/moderation/publication eligibility and current manifest membership. Sharp rotates/re-encodes without metadata to≤96KiB; only opaque IDs appear publicly. The two retained WebPs are86,252 and91,670 bytes. Conversion failures fail safely and may require an explicit retry. An old URL stops serving when its eligibility disappears, even with conditional headers. Once the45s lease expires, unavailable Neon yields503 instead of stale publication; backend-outage-independent landing has not been established. Immutable typed hashed code alone receives long cache lifetime. A static favicon avoids accidental Node wakes.

A clone-only audit found4 presentation columns retaining old staging public-image URLs; those clone references were remapped and the all-string audit found0 remaining references. Final browser checks observed0 previous-origin requests. Original data was never rewritten. An earlier original-staging04:02 wake is unattributed; the old image references were a plausible cause, not proven telemetry attribution.

## Query and platform comparisons

Static review found repeated media-eligibility evaluation across hero/logo/gallery/nested images and the final manifest. The selected SQL materializes eligibility once and uses a statement-private canonical-reference lookup, without changing RLS, public shape, current manifest membership, cache key, fence or lease. Exact JSON equality held on the imported7-marker/2-media projection; hostile/foreign/private/missing references stayed denied. The lookup never leaves SQL. A parallel candidate was removed after adoption under an exact write fence.

Eight alternating warm server-side EXPLAIN pairs at0.25CU measured original execution median61.3025ms (56.181–71.052) versus9.0505ms (8.771–13.280), planning medians0.016ms each. This6.8× SQL result is not an end-to-end or cold-page claim. Independent deployed review repeated publication/media withdrawal and nested component checks after adoption.

A separate1CU minimum-active-capacity probe kept Free/max2/default autosuspend and all images unchanged. Its natural cold desktop landing1.872s was only61ms below the earlier0.25CU1.933s single trial. Forty warm public samples were similar. This did not justify quadrupling minimum active consumption; the exact0.25CU setting was restored before selected measurements. Management resize/prewarm/promote suspends were never accepted as natural-idle proof. All capacity/query groups remain separate.

The measured limits do not prove every architecture impossible. The smallest immediate tradeoff is to accept the reported cold landing/map tail while retaining zero idle and timely withdrawal. A hard backend-independent landing would instead need an authoritative edge publication workflow that fences *every* public-affecting writer, including direct SQL/storage/visibility changes, before commit; treating an old snapshot as permanently valid cannot preserve the current withdrawal guarantee. This is an architectural inference, not a tested replacement. A continuously connected CDC subscriber is not a zero-idle shortcut: [Neon documents that it keeps the publisher compute active](https://neon.com/docs/guides/logical-replication-neon). A continuously active0.25CU would consume about182.5CUh per730-hour month, beyond the shared100CUh Free allowance, and would violate the no-always-on constraint. No such service or replication configuration was enabled.

The narrow public Worker avoids a broad framework migration. Current [Cloudflare Next guidance](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) and [OpenNext support](https://opennext.js.org/cloudflare) require a broader framework/adapter decision for this pinned Next14 app. [Fly stopped-machine filesystems/volumes remain billable](https://docs.fly.io/about/pricing); no Fly resource or full-Next Workers prototype was provisioned. GoTrue is already Go and PostgREST Haskell; no authentication/language rewrite was warranted. The [Neon HTTP driver](https://neon.com/docs/serverless/serverless-driver) avoids a process-owned pool for this focused reader.

## Safe offline reopening and independent correctness review

The user explicitly approved this addition. [ADR0014](../../docs/adr/0014-account-bound-offline-reopening.md) records the account-bound replacement for unsafe shared cached HTML.

The service worker atomically installs only validated immutable code and a tenant-neutral code-owned shell. Explicit field-document navigation can use it on a network exception, never an HTTP denial/redirect. The legacy `/manage/edit/<uuid>` field editor is eligible when its saved grant permits it. The `/manage` admin index and auth/account/admin/API/RSC/prefetch/QR/file routes, plus revocable media, cannot fall back to it. Public visits do not populate canonical private data. Per-user private IndexedDB holds saved authorized data and attributable queues; anonymous data has a separate namespace. Legacy shared data/unknown queues/blobs remain intact and quarantined rather than being guessed onto an account.

Server-verified capabilities bind subject, site and access-token fingerprint, with at most7days offline lifetime and any earlier known profile/grant expiry. Ordinary session RLS supplies item data. Caller-bound non-owner/NOBYPASSRLS helpers return only effective property actions/deadlines and7 approved metadata columns; draft-bearing base-table policies remain restricted. Logout and capability HTTP401/403 clear/tombstone authority; changed token fingerprints make the old grant unusable without necessarily erasing its rows. Transient5xx alone does not clear it. Persistent epochs reject stale successful responses. A disconnected client cannot discover remote revocation until reconnecting.

Replay captures a verified credential, checks actor/scopes/lifetime, retains denied zero-row edits, stops FIFO after failed work, and serializes claims with Web Locks. Pending/in-flight work survives inbound sync. Forms commit parent/associations/photo deletes/blobs atomically with monotonic ordering. Photo replay checks attachment permission/parent write before bytes and verifies identical row/object values on a lost acknowledgement. Unknown work is preserved for manual ownership recovery.

Fresh reopening supports saved map/list/property switching and existing item name/status/coordinate edits. New-item, custom-field, file/admin/account flows still require the full application or an already-open form. Browser storage eviction remains a limitation. This bounded workspace is not a complete offline administration replacement.

Independent actual deployed review passed:

- Real password login/refresh, administrator scoped mutations, viewer denial, anonymous draft denial, and public/private/signed file checksum comparison with anonymous private-file denial.
- Two real accounts with own+overlap scopes: no other-account private scope or queue disclosure/replay; viewer/temp grant expiry enforced. A role downgrade retained a failed first edit and unattempted follower; restoration replayed both in order. Logout401 opened0 private databases; profile expiry403 cleared authority. Two unattributed mutation/blob pairs survived: one in the legacy shared database and one in A’s account database.
- Selected web004 with an activated controlling service worker and fresh document navigations:206 verified immutable entries,0 forbidden entries,6 poisoned legacy entries removed,0 previous-origin requests. A real open-form offline edit survived anonymous-map navigation and reconciled under its own actor. Sensitive/secondary routes and revocable media stayed unavailable offline. The first run timed out without a verdict; exact cleanup and a bounded rerun on the unchanged deployment passed. It is not counted as a pass. A separate local workerd browser test stopped and relaunched the same browser profile to verify true process reopening.
- Final SQL/Worker publication checks:10 reader-privilege,6 rollback-publication and5 rollback-media checks; overlapping fences; direct edit45.24s; real Section→Columns with3 authorized image occurrences in order; no raw path/lookup/external image/draft in SQL or HTML. WebP200→404 after unpublish; password/unlisted404. Original binding/7markers restored,0 test publication sites/markers/fences and no extra R2 objects.

The actual Google browser round trip passed at04:02 UTC on the earlier web deployment, before the04:10 QR-only gateway revision. It reused the existing staging OAuth client with user-approved experimental origin/callback additions, and returned the scoped application/admin navigation; task tabs closed. The GoTrue/client/callback configuration remained the same. No second Google round trip on web004 or exact API00002 roundtrip is claimed.

Root TypeScript and1,550 tests across212 files passed after selected SQL adoption. Relevant gateway7 tests, edge21 tests, local workerd/D1/R2/Chromium/service-worker tests and Node22 Linux/amd64 production Next build passed. The protected-cold harness also passed6 focused expired-cookie/rotation tests. The optional paint harness passed7 focused browser/CLI/privacy checks,8 general navigation journeys and TypeScript (`cf6657e`). Two local smoke attempts failed an overly strict integer-rounded timestamp ordering assertion; nested callbacks were present. The temporary timer change was reverted, and the assertion now requires both finite nested callbacks with nondecreasing rounded times. Neither failed attempt is counted as a pass; no product code changed. Independent account/privacy/offline and performance reviewers assessed the deployed outcome. Do not run `npm run dev:e2e` against imported data.

## Costs and resource cleanup

Additional fixed idle estimate **$0.72–$0.74/month**, before taxes and shared allowances. No reserved idle compute charge:

| Item | Retained amount | Incremental fixed estimate/assumption |
|---|---:|---|
| Secret Manager |12 new active versions;18 pre-existing|$0.72/month before shared6-version free allowance; existing staging already consumes it|
| Private GCS Standard copy |73 objects /40,072,772 bytes|Below$0.001/month, operations/egress extra|
| Artifact Registry |477,479,020 unique retained bytes total|26,399,502 bytes above baseline, about$0.0025/month if shared free exhausted|
| Private R2 sanitized images |2 /177,922 bytes|Within shared10GB free; at most about$0.015 for rounded storage GB if exhausted|
| D1 / static assets |Small snapshot/fences/code|Within current shared free storage; requests/rows have limits|
| Cloud Run |min0/request billing|No idle instance reservation; requested runtime/startup/egress billable|
| Dedicated Neon branch |Free project,0.25–2CU, default5min suspend|100CUh/project/month and1GB shared across branches; no new subscription|

Original staging plus retained experiment fixed infrastructure is approximately$1.44–$1.87/month under these shared-allowance cases, excluding unchanged Supabase Pro, other existing account subscriptions and traffic. Provider billing endpoints inaccessible to this operator are not assumed to provide unlimited allowance.

One busy web/API pair has5 requested vCPUs/3GiB, approximately$0.459/hour at listed base request rates before free allowances, temporary startup boost, egress and operations; maximum2instances can increase this. Neon0.25CU allows at most400 baseline active hours from100CUh before other branches/autoscaling, versus100 at1CU. Frequent genuine traffic can exhaust Free even with autosuspend. Zero idle is not unlimited free traffic.

Pricing/model references checked during the experiment: [Cloud Run](https://cloud.google.com/run/pricing), [startup CPU boost](https://cloud.google.com/run/docs/configuring/services/cpu), [Secret Manager](https://cloud.google.com/secret-manager/pricing), [Artifact Registry](https://cloud.google.com/artifact-registry/pricing), [GCS](https://cloud.google.com/storage/pricing), [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1](https://developers.cloudflare.com/d1/platform/pricing/), [R2](https://developers.cloudflare.com/r2/pricing/), [Neon pricing](https://neon.com/pricing), [current Free-plan allowance](https://neon.com/blog/neon-free-plan-1-gb-per-project), [endpoint update/default autosuspend semantics](https://neon.com/docs/reference/api/endpoints/update-project-endpoint), [scale to zero](https://neon.com/docs/introduction/scale-to-zero) and [scale-to-zero guide](https://neon.com/docs/guides/scale-to-zero-guide). OSM usage follows its [tile policy](https://operations.osmfoundation.org/policies/tiles/), with required attribution/referrer and ordinary viewport loading.

Removed only4 obsolete experiment Cloud Run revisions and21 unused image manifests after proving zero traffic/tag dependencies. Kept6 current index/architecture/attestation manifests. Post-cleanup audit found0 unused experimental manifests. Original migration resources/images were protected. Read-only revalidation at2026-11-28 16:32 UTC confirmed0 obsolete experimental revisions/manifests,6 protected manifests,477,479,020 retained unique bytes,12+18 secret versions and the unchanged73-object/40,072,772-byte private bucket.

Exact fixture cleanup completed2026-11-28 16:39:00 UTC through the guarded reviewer manifest: synthetic administrator/memberships/sessions, QR/scans and the recorded human OAuth session removed. Original subject/provider-ID/item fingerprints and all baseline counts matched. Original3 auth users,4 identities,7 markers,73 stored objects and all source human identities remain. Main/A-B/publication manifests and admin/warm browser-state fixtures were absent afterward. A final public map returned200/no-store with7markers, proving the read fence was open. See `performance-cleanup.jsonl` for aggregate assertions. No root SQL/workload followed that timestamp; subsequent anonymous paint visits were measured solely by the independent reviewer and are now complete.

Final provider-only natural-idle proof after all measurement traffic:

| Environment | Observed UTC | Latest literal common Cloud Run zero UTC | Neon suspension finished UTC |
|---|---|---|---|
|experiment|17:14:13.666|16:57:00.000|17:14:01|
|migration|17:18:08.065|17:17:00.000|17:17:31|

Both web/API active and idle counts were exactly0; both databases were independently idle following new natural suspensions. No forced scale-down, keep-alive or policy change was used. Selected Node services had no activity after the protected trial; subsequent landing paints resumed only Neon. The independent reviewer committed these final records in`2720d64`, observed both drivers exit0 and confirmed0 task-owned private-profile browser processes. All browser clients had closed by17:08:52 UTC, and all provider observers stopped after these proofs.

## Reproduction, evidence and recovery

Use [protected publication/service installation](../../deploy/public-bootstrap/README.md), [Worker deployment](../../deploy/public-edge/README.md) and [measurement protocol](../../scripts/performance/README.md). `render_services.py` reconstructs experiment-only manifests from protected original exports, pinned image digests and exact scoped metadata; rendered objects matched both selected live configurations. It performs no provider action. The SQL installer independently validates the dedicated Neon branch/endpoint and role ACLs before apply. Keep credentials/private manifests on the mounted encrypted volume and out of arguments/output. Preserve workload-log exclusions before any new deployment.

Recompute timing/milestone/transfer/count summaries without workload traffic:

```sh
node --experimental-strip-types scripts/performance/summarize.ts \
  < memory/procedures/performance-final.jsonl
node --experimental-strip-types scripts/performance/summarize.ts \
  < memory/procedures/performance-paint.jsonl
```

| Evidence | Meaning |
|---|---|
| `performance-baseline.jsonl` |121 baseline rows, including1 corroborated original-migration cold map|
| `performance-prototype.jsonl` |104 superseded attempts, including2 real setup-cookie Sign In failures subsequently fixed|
| `performance-experiment.jsonl` / `performance-provider.jsonl` |167 pre-dedup warm samples and separately corroborated0.25CU early cold results|
| `performance-sizing-1cu.jsonl` / `performance-sizing-provider-1cu.jsonl` |Separate40 warm+1 natural cold1CU probe, rejected/restored|
| `performance-final.jsonl` / `performance-final-provider.jsonl` |Original147 affected warm cases and7 independently gated cold visits; original landing criterion was loaded-CSS|
| `performance-paint.jsonl` / `performance-paint-provider.jsonl` |60 final primary-hero LCP warm comparisons plus2 separately gated cold painted landings|
| `performance-paint-primer.jsonl` |3 excluded anonymous preparation visits, including17.849s original-migration primer; never warm/cold comparison samples|
| `performance-cleanup.jsonl` |Guarded exact-fixture cleanup and original-record preservation assertions|
| `scripts/review-publication/` |Independent exact-fixture account/publication/offline regression and cleanup tools|

Do not merge capacity/SQL version keys, infer SQL-only latency from end-to-end aggregates, or suppress failed/inconclusive attempts. Warm protected20 and app-cold/DB-active Sign In reuse is explicitly separated because only the public SQL changed.

For uncertain writes, leave their exact nonce pending until completion and current state are proven, then settle only that nonce through the authenticated fence endpoint. Missing encoding can be retried only against current eligible media. Legacy unidentified offline work requires explicit ownership recovery; do not delete or replay it under whoever signs in next. The encrypted archive can be reopened using the [existing migration archive procedure](fairbanks-staging-rehearsal.md) and its separately stored operator passphrase; private runtime credentials remain Secret Manager references.

At closeout, the in-memory comparison against available private credential values checked106 changed/new branch files and found0 matches. No values/matching strings were printed. Committed branch whitespace checks passed. The original migration checkout was verified clean at`d1bd9b07ee7ad0e29ca770c512d40e6836915a82` on`migration/cloudflare-neon`; no branch switch or source edit occurred. At16:48 UTC, public DNS still returned`cname.vercel-dns.com` for`www.fairbankseagle.org`. Runtime deployments remain isolated and no production cutover or remote Git push was performed.

The encrypted operator archive detached successfully at2026-11-28 17:20:09.838 UTC after all observers/browser clients stopped. Runtime services remain available independently of that local volume. The stable implementation and aggregate evidence are committed locally; a new caching approach is deferred to the next iteration as instructed.
