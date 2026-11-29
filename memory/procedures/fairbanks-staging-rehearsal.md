# Fairbanks staging rehearsal · 27 November 2026

**Accepted for isolated staging.** The imported data and files, public/admin workflows, password and Google login, role denials, and current deployment's public cold wake passed. Both independent reviewers accepted their scopes. Final exact-ID fixture cleanup committed and was independently checked. Public ingress is restored on both services. Production `www.fairbankseagle.org` still points to Vercel; Supabase Pro and the read-only Fairbanks source remain intact. ScoutTracker was outside this work. No production cutover is authorized.

## Environment and recovery points

| Resource | Staging configuration |
| --- | --- |
| Browser entry | `https://fairbanks-eagle-staging.pages.dev`, Cloudflare Pages project `fairbanks-eagle-staging`, branch `main`, deployment `0072f509`. The relay validates the host, authenticates the origin hop with a shared secret and forwards to Next. |
| Next | `https://fairbanks-stage-89400879355.us-east1.run.app`, service `fairbanks-stage`, revision `00003-nj8`. One 1-vCPU/1-GiB container, concurrency 40. |
| Database API | `https://fairbanks-compat-staging-89400879355.us-east1.run.app`, service `fairbanks-compat-staging`, revision `00003-rxq`. Four 1-vCPU/512-MiB containers per instance, concurrency 16. Gateway routes REST, Auth and Storage. |
| Compute and database | Both services use request-based Cloud Run in `birdhouse-mapper/us-east1` with 0 minimum and 2 maximum instances. Neon Free, project `cool-butterfly-16015424`, branch `fairbanks-import-20261127`, database `fairbanks_staging`, AWS Ohio. PostgreSQL 17 and PostGIS 3.5.7. |
| Object backend | Private GCS bucket `birdhouse-mapper-fairbanks-staging-files`, `us-east1`, S3 endpoint `https://storage.googleapis.com`. Uniform access and public-access prevention enforced. A dedicated HMAC service account has object access on this bucket. |
| Mail | GoTrue submits via STARTTLS to the existing Mailtrap sandbox on port 587. A synthetic message was captured with zero forwards. The shared Free inbox retains ten messages and the plan allows 50 tests/month. Inbox members can read captured links. Use synthetic `.invalid` recipients. |

All deployed images are in `us-east1-docker.pkg.dev/birdhouse-mapper/fairbanks-staging/`. Append the repository name and digest to that prefix when reproducing a revision.

| Repository | Build or upstream release | Immutable digest |
| --- | --- | --- |
| app | Next standalone, Node 22, tenant-preserving session refresh and bounded offline sync | `sha256:755bc0ad90e5bbfe89c68bc9dd57ebca707253e0da4303d0bf34dd16b824de40` |
| compat | Gateway with verified DELETE body framing | `sha256:e3d81a28b48ba1d87f00e8c5cc902a2594a4693901abf031f2127137eea4b290` |
| rest | PostgREST v14.5 | `sha256:bb289d00570b569525e1e22fb77c49cd17c17ca3f41da9ee2b4351a35027551b` |
| auth | GoTrue v2.199.0 | `sha256:142266ae24accd46cc211d17dae89efa763c0e954f10cb43ca5a31f3c91d30cc` |
| storage | Supabase Storage v1.100.0 | `sha256:76576bf73a7dfeea4150af74215ccf40fb0f688226824d94c294986a8db6d63c` |

## Imported data and files

Canonical row comparisons matched all 51 public tables (151 rows) and all three imported Auth projections. The public baseline includes one organization, five properties, seven items, four GeoJSON layers and five application profiles. Auth preserved three users, four identities and 85 migration versions. Twelve excluded session/action tables contained zero restored rows. All 51 public tables have RLS and the 184 public policy definitions matched. Synthetic staging admin and viewer HTTP checks exercised passwords, refresh, authorized reads/writes and denials.

The 717 initial grant statements matched the source. Anonymous draft-column hardening produced 752 statements, with differences confined to `anon` SELECT on `properties`. Public pages, offline clients and config use explicit projections. Editor previews require current-organization admin authorization and the matching property. Authenticated direct database/API column grants retain the source semantics, so row-authorized members can still read draft columns directly. Existing definer search paths were preserved and all 16 definer functions now have explicit paths.

The archive contains seven buckets, 73 objects and 40,072,772 bytes. The live restore downloaded and checked every staged object by SHA-256, preserved object ownership and bucket visibility, and finalized all 24 source Storage policies. The private challenge bucket and restore ledger were removed. Four presentation fields were remapped to the staging API; a subsequent full public-schema scan found no remaining source project reference. Independent HTTP checks covered imported public samples and a historical private file, scoped private reads, anonymous and cross-organization denial, signed downloads, and a synthetic upload. A bulk DELETE framing defect was fixed and rechecked against the live gateway; both scoped-admin and service-role deletion returned 200. The independent reviewer then downloaded all 73 original objects again: every SHA-256 and byte length matched, and object IDs, ownership, user metadata, creation timestamps, bucket settings and all policy definitions matched.

Final independently verified baseline after fixture cleanup:

| Resource | Source baseline | Final staging |
| --- | ---: | ---: |
| Organizations | 1 | 1 |
| Properties | 5 | 5 |
| Original markers | 7 | 7 |
| Auth accounts | 3 | 3 |
| Provider identities | 4 | 4 |
| Application profiles | 5 | 5 |
| Files | 73 | 73 |
| Logical buckets | 7 | 7 |

The final check also verified 10 item updates, 12 application audit rows, 4 organization memberships, 0 property memberships and 24 Storage policies. Original user UUIDs, provider identity tuples (including provider IDs), and original marker contents matched. The original human Google OAuth session was preserved. All synthetic principals, profiles, sessions, refresh tokens, membership rows, test content and objects were removed. The cleanup transaction was rehearsed with an explicit ROLLBACK before the final commit; PostgreSQL timeout units are `10s` and `60s`.

After the current revision's cold wake, the reviewer repeated archived-byte comparisons on a historical public file and a scoped historical private file. Public GET, scoped-admin private GET and a 60-second signed download without credentials returned 200 and matched the archived SHA-256. Both anonymous private routes were denied (400). No storage writes were needed. All reviewer clients stopped by **02:57:09 UTC, November 28**.

## Browser, authentication and permissions

Fresh anonymous contexts verified the branded landing page, tenant manifest/icon, map tiles, the stored kiosk/QR redirect, and all seven original marker deep links on staging. Synthetic admin and viewer password login, refresh and logout worked. The scoped admin edited/restored its synthetic marker, and independent REST reads confirmed both values. Actual Server Actions deleted/restored a disposable update, with exact content restoration independently checked. The viewer could not access admin membership management and its delete control was disabled. Historical private reads also passed authorized, anonymous-denied and cross-organization-denied tests.

A real Google account chooser, basic profile/email consent and callback completed in Chrome using the separate staging OAuth client. The protected account page showed an existing source profile. The data reviewer verified the original UUID was reused and no extra nonsynthetic account was created. Self-service signup and PKCE email confirmation also passed using a synthetic `.invalid` recipient in the Mailtrap sink, with no forwarding or real-user test mail.

Validation found a session-refresh bug: replacing the middleware response discarded tenant/admin context and setup cookies, so an expired-session first visit could fall back to the homepage. Commit `dca1827` preserves application headers and structured cookies through refresh, forwarding and redirects, without copying internal request overrides across redirects. The regression failed before the fix. The first protected visit subsequently passed both the reviewer's independent hosted warm test and the final cold-wake rehearsal, using genuine expired access paired with a current refresh grant from the same retained session.

## Verified idle and public wake

No keep-alive, Cloud Scheduler job or uptime check was provisioned. An earlier all-public quiet trial observed five common zero-instance samples and Neon suspension, then a successful public map wake. On the final revision, unattributed caller traffic interrupted the quiet window. To establish the no-visitor condition, both staging services temporarily used `internal` ingress at the service network perimeter while their instances expired naturally. Images, revisions and minimum/maximum settings were unchanged. No instance was manually stopped, no maximum-zero setting was used, and Neon was not forcibly suspended.

Before the final request, both services' original public `all` ingress was restored and independently verified reconciled/Ready with current observed generations, unchanged latest-created/latest-ready revisions and 100% traffic. The provider then recorded fresh common literal zeros for all four instance states under that restored public configuration. The same writable Neon endpoint suspended naturally. This controlled setup is distinct from the earlier all-public trial.

| Event | UTC on 28 November 2026 |
| --- | --- |
| Web public-ingress restoration | 02:48:59.325268 |
| API public-ingress restoration | 02:49:03.461334 |
| Common explicit active=0 and idle=0 for both revisions after restoration | 02:50:00 and 02:51:00 |
| Neon natural suspend | 02:50:45–02:50:47 |
| First public `/map` request | 02:51:35.428 |
| Web AUTOSCALING instance start | 02:51:35.755457 |
| API AUTOSCALING instance start | 02:51:37.199395 |
| Same Neon endpoint's start completed | 02:51:39 |

The first map request (6:51 p.m. Pacific, November 27) preceded each start. Fully paginated lifecycle/admin reads found no earlier instance start, intervening compute start or revision change; the only four administrative changes were the two temporary ingress restrictions and their restores. Delayed metrics showed no positive completion buckets after 02:31 until the controlled 02:51–02:52 wake interval. Missing metrics were never treated as zero.

| Final browser wake check | Observed result |
| --- | --- |
| First anonymous map from fully suspended compute | HTTP 200; document 16.526 s; all 7 original IDs, 7 rendered markers and 20 loaded tiles ready at 20.644 s; no CDN cache hit |
| Warm backend, another empty browser context | HTTP 200; document 0.693 s; all 7 original markers and loaded tiles ready at 4.501 s |
| Branded tenant manifest | HTTP 200 in 0.619 s |
| First protected members visit with expired access | HTTP 200; destination retained; own membership rendered at 8.852 s without signing in again |
| Warm protected members visit | HTTP 200; own membership rendered at 4.684 s |

The harness exited successfully and closed all contexts at 02:52:14.846 UTC. There were zero production dependency attempts, page errors, API 5xx or Server Action 5xx. Four unrelated external requests were deliberately blocked by the curated test harness. These are single observed timings, not an SLA or a months-long outage test.

## Map performance compared with production

The follow-up performance comparison used isolated anonymous Chromium contexts, the same runner/network and viewport, warmed backends, an empty browser cache, and then a revisit with local cached map data. No production edits, logins or QR analytics mutations were used. Only aggregate request categories, timings, statuses and counts were retained; no payloads, private URLs, screenshots, HARs or traces were saved. These are individual runs, not percentiles or a pure database benchmark.

| Map ready, including seven markers and loaded tiles | Live Vercel + Supabase | Staging before sync fix | Staging after sync fix |
| --- | ---: | ---: | ---: |
| Fresh browser, warm backend | 6.761 s | 12.772 s | 5.228 s |
| Cached browser revisit | 1.452 s | 1.272 s | 1.772 s |
| Fresh-browser document readiness | 1.366 s | 1.113 s | 0.881 s |

The initial map startup waited for 14 table syncs sequentially, often with a data request followed by ID reconciliation. Observed staging requests commonly took 350–400 ms versus approximately 140–220 ms on the live API, accumulating into a long blocking chain. Commit `9b87723` syncs up to four tables concurrently while preserving each table's filters, public property projection, cursor/write/reconcile ordering and pending-local-insert protection. It waits for every table before resolving pending-mutation conflicts. The matched fresh-browser map run improved about 59%; cached revisit variation is a few tenths of a second. The compute cold-start penalty is separate from warm-backend browser startup. The live site retains its deployed code; this is an end-to-end comparison, not an isolated Neon-versus-Supabase database benchmark.


## Code validation and credential handling

The Node 22 Linux/AMD64 standalone production build and TypeScript check passed. The initial 1,511 application tests passed across 207 files. After the session-refresh and offline-sync changes, all **1,518 tests across 208 files** passed, TypeScript passed and the Node 22 Linux/AMD64 production image built successfully. Ten focused middleware/related tests and 46 offline tests passed; the expired-session regressions failed before the middleware fix. The migration suite passed 20 checks with its read-only source/Neon/auth-role coverage enabled before the quiet window; the later offline-only run passed with those four live checks skipped. Two preflight tests and ten HTTP/relay/ingress tests passed. Fixed-length and chunked DELETE JSON framing was also checked on Node 22 Linux/AMD64 and local Node 24. The 17 actual credential values compared in memory were absent from both new source commits and this report. No credential values or row-content hashes are recorded here.

All 18 pinned staging secret values were additionally compared in memory against the two final implementation commits, this report and the new build/test/deployment output: zero matches. No production rows, private filenames, password hashes, raw request traces or credential values were saved to Git or CI artifacts. The repository remains local on `migration/cloudflare-neon`; no GitHub push was required. The new registry footprint is 451,079,518 bytes: an independent deduplicated OCI traversal matched Google's repository API size to the byte.

## Expected incremental monthly cost

**Budget about $0.72/month at idle with available allowances, or about $1.12/month in fixed storage charges if other projects consume all shared free allowances.** These are USD estimates for a full month at the measured footprint. Usage and existing production Supabase Pro billing are separate.

| Resource | Basis |
| --- | --- |
| Secret Manager | 18 enabled versions, automatically replicated. Six free per billing account, then $0.06/version-month. This gives $0.72–$1.08. Access is $0.03/10,000 after the first 10,000. [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing) |
| Artifact Registry | Repository control plane reported 451,079,518 bytes (~0.420 GiB). Use repository storage for this estimate because tags and revisions share layers. At $0.10/GiB-month, this is $0–$0.042 with a shared 0.5-GiB allowance. [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing) |
| GCS | The archive’s object payload is ~0.037 GiB. At $0.020/GiB-month in `us-east1`, storage is under $0.001 before the eligible 5-GiB allowance. Operations, seven-day soft delete retention and data transfer can add usage. [GCS pricing](https://cloud.google.com/storage/pricing) |
| Cloud Run | Scale-to-zero has no fixed compute charge. After shared allowances of 180,000 vCPU-seconds, 360,000 GiB-seconds and 2M requests, the relevant active rates are $0.000024/vCPU-second, $0.0000025/GiB-second and $0.40/M requests. One active hour each for one web and one four-container API instance costs about $0.46 combined before allowances, requests and egress. [Cloud Run pricing](https://cloud.google.com/run/pricing) |
| Neon, Pages and Mailtrap | Neon control plane confirmed Free, ~29.8 MiB logical branch size and a 1-GiB branch limit. Free includes 100 CU-hours/project/month. The Pages relay counts toward the existing Workers quota (100,000 requests/day on Free). The existing Mailtrap sandbox has no incremental subscription fee. [Neon pricing](https://neon.com/pricing) · [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/) · [Mailtrap plans](https://docs.mailtrap.io/account-and-organization/billing/plans.md) |

## Operator access and recovery

The local AES-256 APFS sparsebundle is at `~/Library/Application Support/FairbanksMigration/fairbanks-staging-20261127.sparsebundle`. Mount it at `/Volumes/FairbanksMigration`. Supply the operator-only `fairbanks-staging-archive-passphrase` version 1 to `hdiutil attach -stdinpass -nobrowse -mountpoint` through subprocess stdin as captured bytes followed by NUL. The archive is `/Volumes/FairbanksMigration/storage-20261127`. Use `TMPDIR=/Volumes/FairbanksMigration/tmp` for transient database dumps. The verified persistent archive contains Storage bytes and metadata.

Use the repository’s Infisical workspace `f780d948-0070-4bb1-a3ff-6cfd66e358c4`, environment `dev`. The source database secret is spelled `FAIRBANKS_EAGLE_SUPABSE_DB_PASSWORD`. Resolve the linked read-only source session endpoint and source Storage service key for Supabase project `uptovdyutcpngeeluhwx`. Resolve the target direct owner DSN with the authenticated Neon CLI. Capture CLI results in memory and pass named environment variables to child processes. Migration tools expect `FAIRBANKS_SOURCE_URL`, `FAIRBANKS_NEON_URL`, `FAIRBANKS_STORAGE_KEY` as applicable, and a trusted `MIGRATION_CA_FILE`. For the private restore, use the staging API origin, service JWT and a matching-audience invoker ID token. [Migration commands and prerequisites](../../scripts/migration/README.md)

Staging runtime secrets are version 1 in Google Secret Manager under the prefix `fairbanks-staging-`. The API uses the three role DSNs (`authenticator-dsn`, `auth-admin-dsn`, `storage-admin-dsn`), `jwt-signing-secret`, `anon-jwt`, `service-jwt`, `google-client-id`, `google-client-secret`, the four `smtp-*` and two `s3-*` secrets, and the mounted public `postgres-root-ca`. Next uses `pages-origin-secret`, `service-jwt` and `update-undo-hmac-secret`. Cloudflare stores the matching `PAGES_ORIGIN_SECRET` secret binding. Keep the sparsebundle unlock credential operator-only.

The staging anonymous and service-role JWTs were issued for 365 days, expiring on 27 November 2027. Rotate them before that date and rebuild the browser bundle with the replacement public anonymous key. This is credential maintenance, independent of idle compute. User-session JWTs expire after one hour and the tested refresh flow renews an existing session.

Run the following from the repository root after injecting the credentials.

```sh
export TMPDIR=/Volumes/FairbanksMigration/tmp
python3 scripts/migration/archive_storage.py /Volumes/FairbanksMigration/storage-20261127 --verify
python3 scripts/migration/stage_database.py --inventory
python3 deploy/compat/render_service.py --help
node --test deploy/compat/gateway.test.mjs deploy/pages/relay.test.mjs
```

For a fresh isolated target, the sequence is `stage_database.py`, `runtime_roles.py`, `protect_property_drafts.py`, compatibility deployment, `restore_storage.py` against the verified archive, then media audit/remap. Import expects an empty target. For recovery on this clone, resume the same Storage archive using the restore script’s conflict checks. GoTrue needs its login's database-specific search path set to `auth`, PostgREST needs the mounted CA for verified TLS, and the GCS backend needs both Storage checksum options set to `WHEN_REQUIRED`. The Google OAuth client uses the staging API’s `/auth/v1/callback`. [API deployment](../../deploy/compat/README.md) · [Next origin](../../deploy/cloud-run/README.md) · [Pages relay](../../deploy/pages/README.md)

The enabled `fairbanks-staging-workload-privacy` exclusion on the Google Cloud `_Default` sink covers request, stdout and stderr logs for both staging services in `us-east1`. System readiness/exit events and Google audit logs remain available. Use secret names, response codes and aggregate results in reports.

The encrypted volume also retains manual diagnostic helpers for metadata observation, public-map wake and exact-ID cleanup. They are not scheduled processes. The completed fixture has been removed; do not replay its stale credentials. A future rehearsal needs a fresh isolated test principal. The cleanup helper uses transaction-local timeout units `10s` and `60s`. The saved ingress recovery settings are `all` for both services; restoration completed successfully during this rehearsal. The encrypted volume was detached after final verification.

## Independent acceptance and remaining limits

The data/auth/permissions reviewer accepted the imported data, deployed authentication, row/organization scope, private-file behavior and final fixture cleanup. The deployment/workflow reviewer accepted the actual landing/map/QR/deep links, edits/delete/undo, role denials and current-revision public idle-to-wake evidence. Both reviews used the deployed staging system; all review clients and temporary observers were stopped.

Direct entry to the item editor in an empty browser cache still requires a prior map visit to seed its local data. This is an existing source limitation established by code comparison; map-first editing passed. Authenticated row-authorized members retain the source's direct access to draft columns, while public config, pages, anonymous column grants and offline caches exclude private drafts. Mail is captured in the shared Mailtrap sandbox, not delivered externally; optional production mail/AI integrations and scheduled jobs were not enabled.

The Neon branch has no expiry. Free compute suspends after idle activity; older inactive branches can be archived and automatically unarchived on access, adding latency. This rehearsal proves actual short-interval suspension and recovery, not permanent availability or a months-long delay. Visitors, crawlers and monitors count as workload and can keep compute active. The public anonymous/service JWTs require rotation before 27 November 2027. [Neon scale to zero](https://neon.com/docs/introduction/scale-to-zero) · [Automatic branch unarchiving](https://neon.com/docs/guides/branch-archiving) · [Cloud Run autoscaling](https://docs.cloud.google.com/run/docs/about-instance-autoscaling) · [Cloud Run ingress](https://docs.cloud.google.com/run/docs/securing/ingress)

## Final completion audit

A fresh anonymous browser after cleanup returned HTTP 200 for the public map with seven markers, twenty loaded tiles and zero page errors. The staging and live production manifests both returned 200; their name, short name, start URL, display mode and theme/background colors matched exactly. The post-cleanup map check was a reachability check, not another controlled performance sample. The production CNAME remained `cname.vercel-dns.com.`. Both services' final control-plane reads were public/Ready at 100% on the recorded revisions.

| Required gate | Authoritative evidence |
| --- | --- |
| Correct isolated checkout and cloud destinations | Local `migration/cloudflare-neon`; pinned image digests, serving revisions, Pages project and Neon branch recorded above |
| Read-only, consistent source import and spatial/auth parity | Full 51-table row comparison and three Auth projections; original UUID/provider identity checks; seven coordinates/four GeoJSON layers; native PostGIS check; no source mutation |
| Ownership, visibility and bytes of every file | All 73 byte checksums and metadata compared twice; 24 policies matched; post-wake public/private/signed checks; anonymous and peer denial |
| Public and admin use | Real deployed map, kiosk, seven deep links, Google/password/signup, refresh/logout, roles, marker edits and Server Action delete/undo |
| Current public sleep and wake | Common literal zeros after restoring public ingress, natural Neon suspend, and instance/database starts strictly after the first public map request; first retained-session page passed |
| Cleanup and independent acceptance | Exact-ID cleanup committed; final original counts and OAuth session independently verified; both reviewers accepted; all clients/observers stopped |
| Production and privacy boundaries | Vercel CNAME preserved; Supabase source/read-only and Pro intact; ScoutTracker excluded; encrypted archive detached; credential scans clean |

The rehearsal is complete. The report's stated source limitations, sandbox email, future key rotation and measured cold-start latency remain operational considerations rather than unfinished acceptance gates.
