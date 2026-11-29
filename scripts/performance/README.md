# Public entry and retained-session measurements

Run the same pinned Playwright Chromium build on the same host against each target. `measure.ts` writes one aggregate JSON line per attempt. It keeps the service worker, IndexedDB and normal HTTP caching enabled. It does not route requests through Playwright interception. No HAR, tracing, screenshots, page text, URLs, request headers, query strings, payloads, cookie values or filenames go in the results.

## Inputs

Place the operator configuration on the encrypted volume, with permissions 0600 for protected measurements. Set `PERF_CONFIG_FILE` to its path. For hosted runs also point `TMPDIR` at an existing private directory on the encrypted volume, so ephemeral Chromium profiles are removed there when the browser closes. Keep Playwright debugging disabled.

| Field | Meaning |
|---|---|
| `target`, `origin`, `expectedMarkers` | Target label (`production`, `migration`, `experiment`, or loopback `fixture`), exact origin with no trailing slash, independently verified published marker count. |
| `minCU`, `maxCU` | For the experiment, identify the active Neon capacity profile (0.25–2 or 1–2 CU). Cold evidence must report the same limits. Compare profiles in separate groups. |
| `projectionVersion` | For the experiment, specify `original` or `deduplicated` SQL projection. Untagged historical rows predate the deduplicated implementation. |
| `headlineSelector`, `visualSelector`, `mapNavSelector` | Select the actual visible hero headline, primary visual and actionable Map link. Calibrate these once against each design's equivalent content. Do not use a spinner, an unrelated below-fold picture, or a navigation logo as a surrogate for the primary visual. The default selectors support explicit `data-perf-*` annotations and ordinary hero assets. |
| `signinSelector` | Optional visible Sign In link for isolated staging. |
| `qrPath` | Existing kiosk path, isolated staging only. Some existing QR destinations are landing pages. QR timing includes following the redirect and clicking their Map navigation. |
| `cookies`, `memberText` | Playwright cookie array for the synthetic scoped admin and an exact expected membership label for the protected route. Keep separate configs for public and authenticated runs. Never send a human browser profile or credentials to the harness. |

Only anonymous landing, Map and navigation measurements are available on the production hostname. Staging Chromium blocks DNS resolution and page-target network access to the production and original provider hostnames. There are no sign-in submissions, business mutations or SQL calls. QR analytics and retained-session refreshes occur only in isolated staging. `smoke.ts` runs a loopback server with synthetic identifiers.

## Profiles and journeys

**Desktop** uses 1150 × 850 CSS pixels, DPR 1, unthrottled connection and CPU. **Mobile 4G** uses Chromium's Pixel 7 device parameters and a 393 × 851 CSS viewport, DPR 2.625, touch input, 150 ms emulated network latency, 1.6 Mbps down, 750 kbps up, and 4× CPU slowdown on the page target. These are explicitly emulated profiles. Service-worker-originated transfers are reported separately because they can use an independent target. Record the host, Chromium version, UTC window, site and API revisions, edge cache state where available, and active provider region in the report.

| Scenario | Start and stop |
|---|---|
| `landing` | Navigate to the public origin. Stop after visible headline, Map navigation and rendered primary visual are all available. |
| `direct-map` | Navigate directly to Map. Stop after map, expected markers, interaction target and usable tiles are present. |
| `immediate-map` | Start at landing and click the first visible Map link as soon as it is actionable. Report both original navigation and click-relative clocks. |
| `hover-map`, `focus-map`, `touch-map` | Wait for useful landing, then hover/focus and dwell two seconds, or dwell two seconds before a real 120-ms touchscreen press. Focus navigation uses Enter. Touch requires mobile. |
| `pan-map` | Isolated staging only. Immediately after initial map readiness, drag the map by 35 CSS pixels and require the pan layer to move within three seconds. This records responsiveness while deferred work can still be active. |
| `qr` | Follow the existing staging kiosk path. Verify the redirect stays on staging and reaches the published map or its actual landing link. |
| `protected` | Navigate straight to scoped members with a retained fixture cookie. Require the exact protected route and the expected visible member label on the first navigation. |
| `sign-in`, `hover-sign-in`, `focus-sign-in`, `touch-sign-in` | Follow the public Sign In link on isolated staging and wait for a visible email input. A visible wake-status message after the click is timed independently of the email form. The browser submits no credentials. |

The November 28, 2026 baseline ran serially on macOS arm64 (Darwin 25.2.0), an Apple M4 Pro with 14 logical CPUs, Node 24.13.0 and Chromium 145.0.7632.6. Both targets rendered a real headline and a 300-CSS-pixel-high background-image hero. The common measured landing selectors were `main h1`, `main section[style*="background-image"]`, and `a[href="/map"],a[href^="/map?"]`. Both targets exposed a visible Map navigation at both viewport sizes.

## Readiness and traffic

The page samples visible DOM at animation frames from document creation. The primary visual must be a loaded image with natural dimensions, a visibly styled gradient/SVG, or a CSS background whose resource completed. A real Map link must be visible. The harness selects that link in the navigation scenarios.

The map container must intersect the viewport. All published markers must have rendered. Record the expected count from the independent publication/scope review before each dataset changes. The map must expose an interactive marker. At least six of nine evenly spaced points in the visible map rectangle must be covered by visible, loaded tile images with nonzero natural size. A single tile or an empty tile canvas cannot pass. Per-marker identity and deep-link correctness are checked separately, outside the timing loop.

Timings in milliseconds include first headline/navigation/visual, full useful landing, first map container, all markers, usable tiles and complete usable map. For direct entry, `documentTtfbMs` runs from the visit start to the document's first byte (Navigation Timing responseStart when available). In a journey that loads another document, that clock includes navigation up to the destination document's first byte. Experiment rows also give CDP request-relative first and last document TTFB and click-relative traffic. Redirect completion time estimates a redirect's first byte. A click-only SPA transition has a null click-document TTFB. Report landing and direct-map entry separately from click-relative results.

CDP collects request starts, initiator-to-resource category counts, response compression, memory/disk-cache and worker responses, and encoded page-target response bytes. Pending requests contribute the encoded body bytes already received. Counts and bytes include requests started within the window, through the readiness timestamp and again two seconds later. Fixed categories distinguish public bootstrap, REST map tables, other database work, SSR documents, scripts, CSS, images/fonts, tiles, auth, readiness and Server Actions. Service-worker-originated requests and their available completed response sizes are separate, to avoid counting a forwarded response twice. These are browser-observed transfer measurements. Browser-internal traffic and server-to-database/backend subrequests require provider corroboration.

## Protocol

1. Release the test host and browser workload with the migration coordinator. Inspect the aggregate-only local fixture before visiting a hosted target. Keep production, migration and experiment results separate.
2. Establish a warm backend deliberately on isolated staging before measuring a warm series. Confirm provider activity independently. Do not classify production infrastructure as provider-verified warm without provider evidence. Record the repeated anonymous-visit condition. Keep edge cache state distinct from browser cache.
3. Run five fresh/cached pairs for each compared profile and core journey. Each pair starts with a new empty browser context. A same-context revisit after an about:blank navigation preserves assets, service worker, cookies and map IndexedDB. Browser process and host DNS/connection caches may remain warm across pairs. Alternate targets across batches to reduce external tile/CDN drift. Report all attempts, including failures.
4. For each cold trial, record independent provider evidence of zero active and zero idle instances for both current revisions, plus the successful suspension and idle state of the correct database endpoint. Use the successful `provider.ts` output as `PERF_COLD_PROOF_FILE` within two minutes of observation. Run exactly one fresh measurement per proof. Record `firstRequestUtc` and later backfill complete request buckets, instance-start reasons, current traffic assignments and endpoint operations. A pure edge visit can succeed without waking compute. Corroborate the continued zero state and distinguish a carried-forward literal zero from a fresh sample. A restarted or already-warm service invalidates its cold classification.
5. For the selected design, collect at least three independent natural-idle trials. For independent three-sample cold comparisons on both devices, use six separate sleep windows. Back-to-back loads sharing one wake are one infrastructure trial. Keep direct-map cold entry and landing/intent cold entry distinct. Verify static landing load while backends are unavailable and exercise protected session recovery and marker interaction while background synchronization is in progress.
6. Report sample size, median, min–max, cold individual timings, and failures per profile/journey/cache state. Give cold starts and edge cache misses their own rows. Separate target pass/fail values and actual cold/warm provider evidence.

```sh
node --import tsx scripts/performance/smoke.ts
node --import tsx scripts/performance/measure.ts scenario=direct-map profile=desktop infra=warm runs=5 pair=yes >> "$PERF_AGGREGATES"
node --import tsx scripts/performance/measure.ts scenario=landing profile=mobile4g infra=warm runs=5 pair=yes >> "$PERF_AGGREGATES"
node --import tsx scripts/performance/measure.ts scenario=direct-map profile=desktop infra=cold runs=1 pair=no trial=1 >> "$PERF_AGGREGATES"
node --import tsx scripts/performance/measure.ts scenario=sign-in profile=desktop infra=app-cold-db-active runs=1 pair=no trial=2 >> "$PERF_AGGREGATES"
node --import tsx scripts/performance/summarize.ts < "$PERF_AGGREGATES"
```

The `app-cold-db-active` variant is limited to anonymous experimental Sign In. It requires separate evidence that both Cloud Run revisions remain at zero after a public landing resumed the database and that Neon reports active. Its wake feedback and click-to-form results have a separate comparison group.

For the reserved naturally expired protected-session first navigation, add `verifyExpiredRefresh=yes` to the single cold `protected` run. In addition to the actual server-verified protected route/member readiness, the harness requires an incoming expired access cookie, a resulting unexpired cookie for the same subject, and both access/refresh rotation. Only fixed booleans are recorded; decoded claims and cookie/token values stay in process memory. This diagnostic does not itself validate a JWT signature or replace the application's session verification.

### Explicit primary-visual paint measurements

Historical landing rows use a visible CSS background with a completed resource response; only image elements and map tiles explicitly await `decode()`. Do not call the historical CSS background milestone a decoded or painted visual.

For stronger landing evidence, add `visualCriterion=lcp-paint-v1`. A buffered LargestContentfulPaint observer requires the configured primary visual **element and its current image URL** to match an entry with a finite, positive `renderTime`. All URL/element matching stays in browser memory. Text LCP, other images, gradients, `loadTime` and missing candidates cannot substitute. The visual clock uses the browser-reported render time; useful landing is the maximum of this paint clock and the visible headline/navigation clocks, not delayed observer delivery. The observer initiates no fetches. LCP candidate heuristics mean a visual can exist without a usable candidate; such a run fails closed rather than claiming paint. See the [W3C draft](https://www.w3.org/TR/largest-contentful-paint/) and [Chrome eligibility guidance](https://web.dev/articles/lcp).

These rows explicitly contain `visualCriterion` and fixed `visualPaint` booleans. The summarizer separates their method keys from old resource-completion rows. Use `infra=primer runs=1 pair=no sampleRole=primer` for an excluded anonymous primer and keep it in its own evidence file; role keys also remain separate. November28 paint comparisons repeat5 fresh/cached landing pairs for production, migration and experiment on both profiles. No authenticated or QR requests are made in this series. Selected desktop/mobile cold paint landings each require a fresh provider gate and delayed corroboration, followed by final natural zero/suspension after all cleanup and measurement traffic.

`node --import tsx scripts/performance/paint-smoke.ts` checks local same-origin and cross-origin-without-TAO CSS heroes, rejects text/another element/zero-renderTime fallbacks, confirms no extra image fetch and retains the old criterion. Its PNG fixture is synthetic and contains no source media or metadata.

## Provider evidence

`provider.ts` runs one read-only Cloud Run, Cloud Logging, Cloud Monitoring and Neon management observation. It sends no application or database workload requests. Set `PERF_PROVIDER_FILE` to private JSON containing `target` (migration or experiment), the GCP `project`, `region`, `web` and `api` objects (each with `service`, `revision` and optional expected `ingress` enum), `neonProject`, `neonBranch`, `sinceUtc` and integer `trial`. Use an authenticated gcloud binary on PATH or set `PERF_GCLOUD_BIN`. The observer reads an existing Neon CLI session or a read-only Neon API token supplied in the environment.

Choose a window beginning before the last workload and extending through the full idle transition. Set the optional `expectedMinCU` and `expectedMaxCU` when comparing active capacity settings. Inspect the four common literal gauge samples, successful suspension operation, unchanged traffic assignments, request completion intervals, latest system starts and administrative events. The pre-visit output can serve directly as `PERF_COLD_PROOF_FILE` when `coldReady` is true. Keep the original and run the observer again after the visit and metric ingestion, with the same window and optional `firstRequestUtc` from the measured row. Assess whether the recognized services remained asleep or autostarted after the actual browser boundary.

```sh
node --import tsx scripts/performance/provider.ts > "$PERF_COLD_PROOF_FILE"
```
