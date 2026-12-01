# Fairbanks public browsing and account startup acceptance

Rollout November 30–December 1, 2026 Pacific; production browser measurements
on December 1 UTC/Pacific.
Site: <https://www.fairbankseagle.org/>.
Implementation: [ADR0018](../../docs/adr/0018-render-public-pages-before-account-startup.md).
Cause: [regular-browser load diagnosis](fairbanks-production-load-diagnosis.md).

## Release

PRs [345](https://github.com/patjackson52/birdhouse-mapper/pull/345) and
[346](https://github.com/patjackson52/birdhouse-mapper/pull/346) are merged.
Final runtime source is `c969562f1fb083049f63d8734a5251c2d8f77c48`, included
in main merge `cfe98017c14e3e72b151c91c486976e26aba8f4f`.

| Target | Web revision | Native build | Public revision after deployment |
| --- | --- | --- | --- |
| Isolated B | `fairbanks-cache-00009-cg8` | `_yT7sYog2X8GSK2f0U3RS` | 200, subsequently advanced by owned fixture writes and cleanup |
| Production | `fairbanks-production-00004-lp2` | `c_tlfiwTJJ9RXi2z2FWxP` | 4 |

Production Worker version: `852ffd36-dad1-401f-9be7-ca9bd8f0518e`.
Production web image digest:
`sha256:ffbf41df3b5fee953ee9217978751a92230eaefcd9a409e5e8d85fff564a0a4c`.
The API remains `fairbanks-compat-production-00003-ctc`. The image-only web
deployment preserved runtime settings and secret references. Both services retain
minimum zero / maximum two instances. Neon retains its existing Free plan and
0.25–2 CU range. This fix adds no warm-instance or subscription commitment.

The coordinated Worker/web deployment used a registered, renewed publication
intent and a guarded metadata no-op. The public clock advanced from 3 to 4;
site metadata was unchanged. Current pointer, document/build/revision/hash,
active 100% Worker version and healthy publication diagnostics were verified.
Anonymous, setup, harmless-cookie, member and expired-cookie responses on both
public routes were byte-identical, private/no-store and set no session cookie.

## What changed

Public home/map HTML and media no longer wait for account initialization merely
because a browser has cookies. The original interface stays mounted. Fresh live
identity, profile and scoped permissions independently enable account controls;
selected-item history/media use a separate credential-bound RLS overlay. Protected
edit/admin navigation still enters the authorized live application.

Prepared inline delete/Undo use bounded same-origin JSON wrappers around the
existing server authorization. This avoids a Next action Flight patch promoting
the public document into an account/offline workspace. An incompatible document
trust-mode patch fails closed. Actor changes, expiry, offline transitions and late
responses cannot revive an old actor's controls, details or pending presentation.

## Functional and privacy verification

- Final app suite: **259 files / 1,792 tests passed**. Exact-source CI passed lint,
  TypeScript, build, migration dry run, staging checks and Playwright E2E
  (**74 passed / 7 skipped**). Independent implementation/privacy reviews passed.
- Real SDK browser regressions cover delayed authentication, genuinely private
  history/photo overlays, actor/selection/expiry/offline changes, late responses,
  blob revocation, public-cache isolation and rejection of patched live children.
- Hosted B exercised active authored-update capture and one real delete plus one
  Undo. Both commands returned JSON/private-no-store. The same document, Leaflet
  root and public wrapper survived the actual publication fence. Undo stayed
  visible during that fence, and the update was restored. There was no Next action,
  RSC reload, account IndexedDB, private workspace bootstrap or command retry.
- Hosted history fixtures were also public under the existing database policy;
  that test proves selected authenticated reads and command continuity, not a
  private-only visibility differential. Hosted photos reused public aliases;
  authenticated blob behavior is covered by controlled browser regressions.
- B viewer denial, role-based controls, filled edit-form document navigation,
  Google callback configuration, public/private file checksums and safe public
  offline reopening passed. All owned fixtures were removed. Original subject and
  marker fingerprints/counts were restored. The original ten updates remain
  byte-identical and soft-deleted; none was resurrected. Original storage remains
  73 objects / 7 buckets / 26 policies.
- Production regular Chrome, using its existing signed-in session, showed the
  current native build, original seven-marker map, selected photo, account menu,
  Edit and Add Update. No form was submitted. The verification tab was closed.
- A separate production browser check confirmed completed credential-pinned
  selected-item RLS reads, original decoded photos and mobile bottom sheet, no
  prepared account database/private bootstrap/extra document, and a filled live
  edit form reached through its real full-document link without Save. All
  verification contexts closed at 08:06:31.317 UTC; the last intentional warm
  request was 08:06:31.008 UTC.
- Production read-only file verification passed public-byte hashes, private-path
  and anonymous/nonmember denial, member-byte hashes, signed-download hashes and
  private no-store responses. Invalid command bodies returned 400 JSON/no-store;
  foreign Origin returned 403. Production business rows were unchanged.

## Warm browser measurements

Each row is a fresh isolated Chromium 145 context on the same Mac/network, with
browser caches initially empty. No authentication request was artificially held.
Readiness requires actual hero paint for home, or seven markers plus decoded base
tiles for map, and a matching current public build/revision. It is stricter than
HTML first byte. Account times are observed-by upper bounds: the runner waits for
public readiness, then waits for the verified user menu and samples the clock.
It does not continuously measure that menu's first paint. Identity-response times
come from response events in the privately instrumented copy of the committed
browser runner.

| Case | Home ready | Map ready | Account controls observed by, home / map |
| --- | --- | --- | --- |
| Anonymous desktop | 1.312s | 1.787s | None |
| Setup cookie desktop | 1.764s | 1.621s | None |
| Harmless cookie desktop | 1.820s | 1.423s | None |
| Valid member desktop | 1.232s | 1.312s | 7.089s / 6.139s |
| Expired session desktop | 2.340s | 1.787s | Denied; no account controls |
| Anonymous mobile emulation | 10.364s | 4.954s | None |
| Valid member mobile emulation | 11.196s | 4.768s | 11.449s / 9.159s |

Desktop first byte ranged 0.371–1.191s. Every visit used one document and opened
zero account databases. Anonymous/setup/harmless cases made zero API requests.
Expired-session requests completed with an auth denial while public content
remained usable. Valid-member identity completed around 2.3s on desktop, with
scoped permission controls later. The member fixture was a short-lived operator
token for an existing actor/session, verified by a fresh GoTrue user request;
it was not a new Google OAuth grant or an extraction of the user's browser session.

Mobile emulation: Pixel 7 viewport, 150ms added latency, 1.6Mbps down / 750Kbps up,
4× CPU throttling. The unchanged 567,927-byte hero and application JavaScript
remain significant mobile costs. These numbers do not establish a sub-two-second
mobile target or a distribution across devices, networks or edge locations.

## Natural idle acceptance

This was one natural production idle window, with no forced shutdown, warmer or
minimum-instance change. Control-plane observations sent no application or SQL
requests. Both Cloud Run services first had all four active/idle counts at zero
at 08:23 UTC. Neon finished suspension at 08:27:01. At 08:27:42.916 the observer
confirmed current Neon idle, literal Run zeros, drained older revisions and no
later database start. The last positive pre-test request bucket remained 08:07.

Fresh isolated browsers then visited both public routes with anonymous, setup and
harmless cookies. Each used one document, opened zero account databases, made zero
API requests, and matched the current public build/revision.

| Case with providers asleep | Home ready | Map ready |
| --- | --- | --- |
| Anonymous | 2.199s | 1.821s |
| Setup cookie | 1.512s | 2.009s |
| Harmless cookie | 1.824s | 2.199s |

The six visits began at 08:27:59.875; all contexts were closed by 08:28:19.278.
The 08:30:21.720 control-plane backfill still reported Neon idle with the same
completed suspension, no new instance starts and no positive request interval
overlapping or following those visits. Latest literal zero gauges were web 08:28
and API 08:29; the web zero series stopped emitting rather than producing a new
sample after the final visit. The no-wake conclusion uses those retained zero
samples together with the subsequent request/start-log and database observations;
it does not assert fresh web gauge samples at 08:30.

That exact pre-member proof was saved before the valid-member browser began at
08:30:55.465. No request was delayed by the harness. Home first byte was **0.528s**,
and current-matched visible home readiness was **1.632s**. The first API request
began at 1.048s, fresh identity returned at **15.475s**, and verified account
controls were observed by **20.026s**. Thus the slow authenticated backend path
remains measurable, while eligible public content no longer waits for it.

The following member map visit, after that API wake, was ready in **1.826s**, with
account controls observed by 11.195s. It is not a second independent cold trial.
Both member visits retained one document, zero account database opens and the
current public build/revision. All contexts closed by 08:31:26.735.

The 08:33:28.923 post-member backfill records the expected API instance start at
08:30:56.698 and Neon resume at 08:30:59–08:31:02, after the member's first
request. No new Next/web instance started. Its retained latest gauges remained
zero; API and Neon were active after authenticated recovery. Startup/resume and
request durations overlap and must not be added as independent delays. An
additional 08:31:18 control snapshot overlapped the member test and is retained
under that phase; it is not evidence of an anonymous wake.

**Natural-idle acceptance passed.** These are samples on one Mac/network and one
natural idle window, not percentiles or universal latency promises. Final
publication checks on B and production also showed no pending publication,
no queued jobs and zero recovery failures. Functional/privacy review and the
provider evidence review passed; runtime source remained unchanged throughout.

## Operational limits

Account controls, authorized details, private pages and the first protected edit
can still wait for the compatibility API and Neon to wake. The fix removes that
dependency from eligible public content; it does not shorten every backend call,
mutation publication or mobile hero download. Future cache/media improvements are
separate work, following the user's request to stop at stable behavior.

Supabase remains Free and frozen after the earlier cutover; Neon remains the
authoritative writer. Do not restore deleted source updates or roll DNS back to
the frozen source without reconciling target writes. OAuth, SMTP, DNS and other
provider billing settings were not changed by this fix.

Raw browser/provider reports, screenshots, signed-in fixtures and checksums stay
on the encrypted operator volume. This document contains no cookies, credentials,
private rows, object names or connection strings.
Sanitized measurements and provider summaries are in
[the verification evidence](fairbanks-public-account-evidence.json).
