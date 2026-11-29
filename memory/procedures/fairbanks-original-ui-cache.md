# Version B original-interface cache

Status: active hosted acceptance/review, November28,2026. Version B serves
prepared original Next documents on the isolated experimental URL:
https://fairbanks-eagle-update-cache.patjackson52.workers.dev . Production DNS,
Supabase data and Supabase Pro remain unchanged. No merge/cutover is accepted
from the earlier reduced-interface timings.

Worktree `fairbanks-ui-cache`, branch `perf/full-ui-cache-20261128`, base
`82a75175`. Raw captures, records, browser screenshots and operator diagnostics
remain encrypted under `/Volumes/FairbanksMigration/ui-cache`.

## Current checkpoint: installed original interface, corrections awaiting deployment

Web `fairbanks-cache-00005-m6s` uses source `1bd5da1`; Worker
`b41dca4a-53b6-4d24-a561-0c4deecf94fb` enables native publication/serving from
`0cd7eada`. Native revision164 is installed: five genuine Next documents,
250 browser assets,35 raster objects,7 items,17 photos,0 updates,3 knowledge
articles,0 layers. All10 manifest/component body hashes, all document hashes,
current-view equality and sampled asset/media bytes pass independent reads.
The installed publisher recorded capture1537ms, artifacts4998ms, render643ms,
total7220ms. Provider warmth was uncontrolled and artifacts were already staged.
This is an internal preparation duration, not commit-to-client or map-load time.

Original and cached desktop/mobile interaction checks pass six route visits,
original details/photos, mobile bottom sheet, desktop panel, fullscreen/Escape,
live login form and absence of the former reduced-interface links. Native visits
made zero direct API-host requests versus76/78 for original-origin visits.
That first harness did not count same-origin RSC prefetch: it is not a no-wake
proof. The updated harness counts RSC/actions/prefetch and exercises list-to-map
links. It waits for seven list cards before comparing layout metrics.

Independent source reviews found correctness gaps. Corrections now include:

- Hide/reload after a missed property/build change; reject delayed pre-pending
  current responses using local request generations and an origin-wide persisted
  barrier. Honor shared higher revision floors before applying/reloading.
- Public list/footer/map links use original document navigation, preserving map
  deep links without live Next prefetch. Removed public pages return an
  authoritative revision-stamped404; cookie/RSC live B config reads are fresh.
- Public offline HTML and rasters share a revision floor and Web Lock. Restrictive
  views prune older bytes; pending/withdrawn views block reopening. Document,
  background-document and witnessed media503 denials advance that guard before
  late responses can write. Failure cleanup preserves the authority record.
  Withdrawal recovery remains tied to its own revision.
- B anonymous live variants check current eligibility and use neutral config
  after whole-view withdrawal, including the shared login layout. Authentication
  remains live; captured renders use their already-witnessed revision.
- Nested build/media tasks join outstanding work before returning a failure.

The corrected source is not yet the hosted generation. Targeted held-response,
shared-tab, negative-document and offline browser regressions pass. The public
native React offline fixture and separate account-bound workspace browser fixture
pass, as do publication-runtime and application/edge type checks. The full suite passes1663 tests in244 files, with application and edge TypeScript
checks passing.

Remaining acceptance: deploy this correction, install its new build once, rerun
hosted navigation/visual checks and positive layer/update/file/auth workflows;
measure native load and commit-to-client propagation separately; verify asleep
providers/no backend wake; obtain closing deployed reviews. Keep the goal active.
Avoid further speculative performance tuning; report measured target misses.

## Earlier checkpoints (historical; superseded by the status above)

## Implementation checkpoint: original components and live writer coverage

First COMPLETE hosted preparation now passes on web revision
`fairbanks-cache-00005-m6s` (source `1bd5da1`): revision163, five genuine Next
documents,250 browser assets and35 raster objects, with7 items/17 photos/
0 public updates/3 knowledge articles/0 layers. It passed the final scope witness
and all document markers. Measured inside the publisher: capture1103ms,
artifacts23213ms, render755ms, total25229ms; outside request26241ms. This was
with previously staged artifacts and uncontrolled provider warmth. It is NOT a
from-scratch upload, commit-to-client or map-load benchmark. No native pointer or
native serving is accepted on this result alone.

Fresh original-origin desktop1440×1000/mobile393×851 baseline acceptance passes
six public route visits, original details/photos, mobile bottom sheet, desktop
panel, fullscreen/Escape, absence of reduced-interface links, and live password
login-page rendering with zero page exceptions. The source baseline made76/78
API requests before login. An initial overlapping-marker click and an unwaited
login-form selector were corrected in the private harness; no UI source change
was needed. Browser artifacts/raw data are encrypted. About is currently disabled
and its original route redirects home; the native Worker now preserves that307
redirect rather than returning404. Its real runtime regression and edge types
pass. Next: enable publication while retaining origin serving, advance only the
site metadata clock under a durable intent, verify a complete installed native
generation, then test native serving/parity and online update behavior.

Latest publisher checkpoint supersedes the images below: web revision
`fairbanks-cache-00004-jst` is deployed from `1904457`, Worker
`9f8cc322-d38b-4513-b69a-b0339dc41a9b` retains origin mode and native publication
OFF. The deadline correction passed public data and artifact preparation; the
hosted run reached rendering and returned503 after33,992ms (no accepted generation
time). Separate actual
artifact tests passed:35 media objects/17 photos, and all250 browser assets from
that exact Linux image. The configuration has15 public object references,
14 eligible; the sole missing optional apple-touch-icon variant uses the shipped
default. No signed/query-authority references or ineligible content images were
found. Actual media tests exercise the restricted encoder role.

Source review found a client-lifetime15s AbortSignal shared by later SQL calls;
long initial uploads could expire it before another metadata/final witness query.
The Node publisher now allocates a fresh deadline per query; the durable publisher
also creates its final witness request after rendering. A regression expires an
earlier query and proves the final query still works. This is a reproduced
lifetime defect and a plausible explanation of the hosted artifact failure,
not yet sole-cause proof from a corrected hosted generation. Asset and media
tasks are joined before failure returns; static alias registration uses at most
six concurrent R2 operations. Valid AVIF is recognized through Sharp's heif/av1
metadata while retaining its bytes. These deadline/media/registration changes
are deployed. The next rendering defect is reproduced in both Node24 locally
and the exact Node22 base image: `fetch` ignores the supplied Host header.
Tenant middleware therefore rejects the loopback render. Source now uses the
Node HTTP client with a real loopback regression preserving Host, forwarding
headers, streaming bytes and distinct cookies. Rejected document bodies are
cancelled; concurrent renders are joined before retiring their ticket.
1640 tests in239 files and both TypeScript checks pass. Build/deploy the loopback
correction, then run protected preparation.
Native serving remains unaccepted; no full-generation timing, hosted parity,
backend-asleep proof, production merge or DNS change is claimed. Sanitized
checkpoint evidence is in `fairbanks-native-publisher-evidence.json`.

Hosted checkpoint: Worker `47638502-9cb7-419c-b19a-8db730271a3d`
has native artifact administration while serving original origin HTML
(`PUBLIC_DOCUMENT_MODE=origin`, `NATIVE_PUBLICATION_ENABLED=false`). Web revision
`fairbanks-cache-00002-vnx`, source `c52720f`, enables the protected publisher and
attested render path; ordinary visitors retain the original live interface.
Min0/max2, other runtime settings and secrets are preserved. The first real
publisher POST returned404 before capture: the empty POST arrived as a stream
and the endpoint rejected `body !== null`. Configuration/credential identity
checks passed. Source now consumes an empty frame and still rejects nonempty,
stateful or unauthorized requests; its regression passes. A new image is
required. No hosted native generation time or prepared serving is accepted yet.

Native offline source saves only server-attested public HTML and validated
hashed rasters. Current-version reads stay NetworkOnly; explicit online denials
never substitute saved images, and public withdrawal clears both public cache
namespaces. The real React public provider/Serwist browser fixture reopens the
public page AND image with the TLS transport disconnected, labels it offline,
rejects a seeded stale current response, reconnects and denies/forgets withdrawn
images/views. This is not original Next/map hosted acceptance. The existing
account-bound browser fixture also passes its queue/actor/expiry/logout/denial
cases. The new test caught HTML cloning too late in `handlerDidRespond` and the
navigation-preload bypass of `fetchDidSucceed`; document copying now uses
`handlerWillRespond`. Primary references:
[plugin lifecycle](https://serwist.pages.dev/docs/serwist/runtime-caching/plugins),
[navigation preload](https://serwist.pages.dev/docs/serwist/guide/navigation-preloading).
Native durable reads transfer only the requested document/view/manifest/image
reference, retaining one generation's authority. Native runtime tests also prove
stateful/RSC/action reads and response cookies retain the live original route.
Validation after these corrections:1637 tests in237 files pass; application and
edge TypeScript pass; both offline browser fixtures pass. A new production image
build/deploy and real protected preparation are the next acceptance steps.

The native publisher and R2 artifact transport are now implemented in source.
`POST /api/public-cache` is separately credential-gated, B-only, accepts no
business input and uses the restricted encoder witness plus actual anonymous
reads. It applies map/detail/field policy before HTML/Flight serialization,
renders the original Next documents with an ephemeral loopback ticket, retains
original raster bytes and captures browser build files without server bundles
or source maps. Source revision/open writers are checked after preparation.
The Worker can attach native documents/data/geometry to the existing atomic
pointer, verifies blobs AND immutable build aliases before installation, and
has guarded native HTML/current-data/media/manifest routes. Both deployment
switches remain OFF (`PUBLIC_DOCUMENT_MODE=origin`,
`NATIVE_PUBLICATION_ENABLED=false`); this is not hosted cache acceptance.

`original_ui_media.sql` is APPLIED on the isolated clone through an acknowledged
publication intent, once only. Its transactional rollback check approved all17
anonymous-visible photo objects. The encoder receives only fixed-scope public
raster eligibility/version metadata, with no private object path/file authority
returned. No business rows changed. The full suite passed1633 tests in234 files,
followed by two explicit field-policy tests (including removal of old media
aliases). Application/edge TypeScript and the production build pass. All22 edge
routing tests and the existing four durable runtime tests pass. The new native
Miniflare test proves missing R2 artifacts prevent pointer publication, durable
retry recovers after upload, an evicted cache/object serves native data/documents/
code/images without origin/SQL reads, and a fenced withdrawal denies old media.
These fixture tests do not replace the remaining real hosted parity/offline/
freshness/asleep-provider acceptance.

The original map/list/detail, Puck pages/chrome, knowledge and maintenance
components now have a prepared-public-data path in source. It preserves their
components and styling; ordinary/private rendering retains the original account
provider. These adapters are deployed behind the attested publisher path;
ordinary visitors remain origin-backed. Native handlers/publisher/assets are
now in source as described above; no deployed prepared-Next generation has been
accepted. Do not switch the Worker to native serving before hosted verification.

The public adapter never opens an account database, inherits cached permissions,
enqueues a mutation or replays private edits. Public permissions remain read-only.
Tests exercise the actual knowledge/maintenance components with unavailable
backends and a private database containing pending edits. The private database,
queue and selected actor remain unchanged. Current-view checks omit credentials,
reject older/cross-property data and recover on foreground/reconnect/events.
Pending publication hides content while retaining its React state; a failed
check cannot reopen known-pending content. Withdrawal removes it. Initial checking
uses a screen-reader status without changing the production layout. Geometry is
independently content-addressed and unchanged layers are reused. Build changes
use document navigation, and prepared links retain original styles while avoiding
live RSC prefetch/navigation. Live data changes also update published Puck content,
theme, about content and the home/map fallback. Photo deletion cannot crash an
open carousel; replacement images clear an earlier loading error.

The related anonymous read plan now includes property identity, contribution
settings, public knowledge, RLS-visible attachment metadata, maintenance and
published assigned layers. It excludes technical source filenames/authors,
private attachment names and arbitrary extra columns. Real capture, with a stable
source revision, returned7 items,17 photos,3 public knowledge articles, maintenance
for7 items,0 visible attachments/layers/author cards. It took1193ms for the nine
base tables,595ms for related data and1879ms overall including the final witness.
Provider warmth was uncontrolled; this is neither page-generation latency nor a
full publication/map-load benchmark. Strict validation initially rejected three
historical seeded UUIDs; the validator now follows PostgreSQL UUID syntax rather
than requiring RFC4122 version/variant nibbles.

The imported anonymous vault policy recursed into `vault_items` itself and caused
attachment joins to fail with42P17. The staging-only
`deploy/public-bootstrap/original_ui_vault_policy.sql` replaces that recursion
with a fixed-site, public/approved/live-object eligibility helper. A rollback
test and live anonymous API checks passed. Public contributions are currently
disabled, so the anonymous metadata result is correctly0 public and0 private
rows; this is not positive proof for the enabled-contribution case. Public photo
rows remain17. This policy change altered no data rows or private visibility flags.

`original_ui_publication.sql` is now APPLIED on B after deployment of compatible
gateway fencing. It adds19 dependency tables, fixes no-org attachment/profile
capture and adds fixed public-scope/witness function access for the encoder. Its
rollback role check passed; the encoder still lacks public-schema table access.
No synchronized row shapes changed, so no Dexie schema bump is required. The
scope witness confirms public map/detail access and unrestricted public field
keys in the retained configuration. The actual publisher must still APPLY that
policy, including restricted-field and detail-withdrawal cases.

The current API revision is `fairbanks-compat-cache-00004-25r`, gateway source
blob `49423559d7e224c7b731bcadce46a8dd9562b1ab` (commit `8d504db`). Min0/max2,
request billing, other containers and settings are preserved. OAuth callback/
verification GETs, OTP, non-password token grants and administrative auth writes
acquire publication intents; existing password/refresh grants remain independent.

A live test exposed two issues before acceptance: deleting an auth user leaves
an imported public profile behind, and the proxy could complete HTTP before its
durable end acknowledgement. The test profile was removed under an acknowledged
intent. A real HTTP regression reproduces the previous framing bug; the corrected
gateway streams ordinary bodies through a final acknowledged chunk and defers
redirect/bodyless headers until acknowledgement. This matters for request-billed
compute: [Cloud Run's contract](https://docs.cloud.google.com/run/docs/container-contract#cpu)
ties CPU allocation to active requests. Hosted late receipts were consistent with
post-response work stalling; no CPU trace proves that was the sole cause.

Fresh hosted fixtures now pass profile creation, password sign-in, token refresh,
auth deletion and profile deletion, with publication receipts for every relevant
write. Token grants return only the authenticated fixture subject/role and need
no publication. Final SQL checks find0 fixture auth users, profiles, sessions,
refresh tokens and open intents. Fixture identities/tokens/passwords and raw
provider/test output remain encrypted. No business command was retried.

Validation at this checkpoint:1630 tests in232 files, application TypeScript,
29 public-cache tests and9 gateway tests pass. The Next production build also
passes, including the carousel clamp/error-reset change. The deployable
publisher/frontend image still needs its actual publisher and asset integration. Full prepared-interface parity,
end-to-end regeneration timings, safe offline prepared reopening, hosted cache
fault/race/media tests and asleep-provider proof remain UNVERIFIED.

## Verified findings

- The production components are still present: HomeMapView/MapView, DetailPanel
  and MultiSnapBottomSheet, PuckPageRenderer/PuckRootRenderer, the original
  navigation and CSS. The replacement should use these components.
- RootLayout uses config plus auth state; ordinary arbitrary HTML responses are
  unsafe as shared cache inputs. Next documents/RSC/actions are distinct request
  variants. Cookie/draft/action/RSC requests must bypass document reuse.
- HomeMapView fetches data after hydration. HTML caching alone leaves the
  backend-dependent map startup. Geometry and knowledge components also use
  backend read actions.
- The retained clone's actual config has three published Puck pages, including
  KnowledgeEmbed. Legend, quick-add and list controls are
  disabled in org settings. The reduced UI ignored these details.
- Correction: the initial inventory incorrectly classified `custom_map` as
  present because JavaScript reports `typeof null === 'object'`. A subsequent
  read-only query of the pinned organization's actual default property confirms
  `custom_map IS NULL`, and the default property matches the migration inventory.
  The native map correctly uses tiles without an image overlay in this dataset.
- In one read-only REPEATABLE READ inventory, anonymous RLS returned7 items,
  5 item types,17 photos,0 updates,4 update types,3 entities and1 entity type;
  custom/update fields0. Cached owner/private data is not a valid substitute for
  this public view. The initial diagnostic query had an ambiguous config column,
  was corrected without any write, and its failure remains encrypted.
- The old publication-trigger list omits dependencies required for full detail
  and knowledge views. Extend capture before claiming automatic full-UI updates.
- Actual anonymous native Next documents were fetched from the guarded existing
  staging web origin: home200/66,836bytes and map200/47,336bytes, both complete
  hydrated HTML without the alternate full-map link. Diagnostic request times
  were13,408ms then615ms; no provider gating or browser readiness measurement was
  done, so these are not cold/warm performance benchmarks. Both responses set
  x-tenant-source/setup_done cookies. The ordinary capture guard correctly
  rejects them; a deliberate authenticated publisher must produce a cookie-free
  public render rather than strip arbitrary visitors' session responses.

## Proposed route and evidence needed

[ADR0016](../../docs/adr/0016-cache-original-next-interface.md) records the
same-component document/public-data approach and alternatives. Current
[OpenNext](https://opennext.js.org/cloudflare) does not support Next14, so moving
the framework runtime is not a prerequisite for this proof.

## Original interface restored on B

Commit `6fd126b8` adds `PUBLIC_DOCUMENT_MODE=origin`, bypassing the reduced
renderer for ordinary application requests. Worker version
`94ea347b-3cc2-452b-b148-6fa59c8eec96` is deployed at
[version B](https://fairbanks-eagle-update-cache.patjackson52.workers.dev).
The Next/API revisions are unchanged. Private routing, publication protocol,
account-bound offline fallback and immutable asset routing remain present.
This is an origin-backed baseline, not a completed full-interface cache.

Fresh-context Chromium checks at `2026-11-28T23:24:07Z`, on 393×851 mobile and
1440×1000 desktop, verified HTTP200 map/home/login documents, seven markers,
loaded detail photos, working fullscreen/escape and no page exceptions. Clicking
the marker's visible child opens the original mobile bottom sheet and carousel;
desktop uses its original detail layout. A keyboard-only Leaflet popup probe
did not open the sheet, so it was not counted as sheet acceptance. The old
"Full site" and "Full map & layers" document links are absent. Screenshots and
raw browser evidence remain encrypted; sanitized results are alongside this
report. Login-page rendering is not a new authenticated-flow acceptance run.

An initial diagnostic saw three HTTP errors: absent Vercel speed-insights404,
an anonymous REST single-row406 and anonymous auth/user403. There were no page
exceptions. These do not establish backend-independent loading or full cache
parity. The maintenance block in native item details also proves that the public
dependency inventory must include maintenance projects and assignments; the
nine-table reader below is not yet a complete original-UI dataset.

## Cache foundations and limits

The new document boundary admits only ordinary anonymous HTML requests and
known public routes, preserving map item links. It rejects cookies/auth,
actions, RSC/prefetch variants, drafts, ranges and unknown query variants.
Capture bounds the stream, requires complete hydrated Next HTML, rejects
cookie-setting/error/redirect responses and preserves original bytes plus hash.
The bounded Node render handoff isolates concurrent generations with random,
short-lived tokens, removes failed/completed entries and limits in-flight work.
Only an explicit feature flag activates captured config and anonymous root
rendering; ordinary requests retain existing behavior. The flag is disabled in
the deployed Next service. Fourteen document, render-lifetime and anonymous-reader
regressions pass, and the repository suite passed1615 tests in226 files.
Application and edge TypeScript,22 edge routing tests and8 gateway tests pass.
The Next production build also passes using the isolated B backend configuration;
its complete log is retained only on the encrypted volume.
These are foundation checks, not full prepared-interface publication acceptance.

The bounded anonymous reader uses explicit field projections, fixed tenant
scope, exact pagination counts and a maximum of four concurrent reads. Each
response is bounded before parsing and the combined dataset is bounded. It
rejects stateful responses and removes custom values whose definitions are not
anonymous-readable. Three real read-only captures took1272,1198 and1272ms, each
with unchanged source revision and the counts above. Provider warmth was not
controlled; these are capture diagnostics, not page or propagation benchmarks.

The dependency-trigger/grant SQL passed a transactional DDL rollback
on the isolated clone: trigger count and capture-function definition were
unchanged afterward, with zero business mutations. The expanded19-table version
was subsequently applied after gateway deployment, as recorded above. Complete
the public media/policy projection and publisher integration before enabling it
as a full-interface cache.

Remaining required work:

1. Capture a coherent public configuration/read dataset using actual anonymous
   RLS and explicit columns; include all published dependencies, eligible public
   media and separately versioned geometry. Never include private updates,
   grants, sessions, drafts or signed-file authority in shared artifacts.
2. Feed that data to the original React components, including configured custom
   map, mobile bottom sheet, controls, knowledge, navigation and file viewers.
   Preserve private/account-bound offline workflows and live authorized writes.
3. Generate original Next documents and build assets through an authenticated
   publisher; publish complete data/documents/assets atomically with the current
   version. Prevent stale builds, mixed revisions and older completion rollback.
4. Capture every supported dependency write, retain once-only business commands,
   durable retry and explicit commit-vs-publication status. Verify withdrawal and
   visibility changes fail closed. Do not rely on ordinary TTL expiry.
5. Deploy only to isolated version B staging, verify original-vs-cached visual
   and functional parity on desktop/mobile, and test stale HTML/RSC/build state,
   new/reconnecting clients, failures, races, login/roles/edits/files/offline.
6. Measure generation from scratch, warm/cold update rebuild, upload/pointer
   publication, client-visible freshness and complete-map readiness separately.
   Reassess cost and first-write-after-idle behavior from actual measurements.

Feasibility is plausible for this infrequently edited site, but full original
interface parity, full-cache consistency and regeneration latency remain
unverified. Keep the goal active until the real version B proves these gates.
