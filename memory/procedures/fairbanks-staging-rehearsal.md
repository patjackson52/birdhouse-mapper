# Fairbanks staging rehearsal · 27 November 2026

**Idle/wake acceptance and fixture cleanup are pending.** The deployed public site, database, files, login, role checks and browser mutations have passed the checks recorded below. Production Supabase Pro remains the system of record; no production cutover is authorized by this rehearsal. The public Fairbanks domain still points to Vercel. ScoutTracker is outside this rehearsal.

## Environment and recovery points

| Resource | Staging configuration |
| --- | --- |
| Browser entry | `https://fairbanks-eagle-staging.pages.dev`, Cloudflare Pages project `fairbanks-eagle-staging`, branch `main`, deployment `0072f509`. The relay validates the host, authenticates the origin hop with a shared secret and forwards to Next. |
| Next | `https://fairbanks-stage-89400879355.us-east1.run.app`, service `fairbanks-stage`, revision `00002-r86`. One 1-vCPU/1-GiB container, concurrency 40. |
| Database API | `https://fairbanks-compat-staging-89400879355.us-east1.run.app`, service `fairbanks-compat-staging`, revision `00003-rxq`. Four 1-vCPU/512-MiB containers per instance, concurrency 16. Gateway routes REST, Auth and Storage. |
| Compute and database | Both services use request-based Cloud Run in `birdhouse-mapper/us-east1` with 0 minimum and 2 maximum instances. Neon Free, project `cool-butterfly-16015424`, branch `fairbanks-import-20261127`, database `fairbanks_staging`, AWS Ohio. PostgreSQL 17 and PostGIS 3.5.7. |
| Object backend | Private GCS bucket `birdhouse-mapper-fairbanks-staging-files`, `us-east1`, S3 endpoint `https://storage.googleapis.com`. Uniform access and public-access prevention enforced. A dedicated HMAC service account has object access on this bucket. |
| Mail | GoTrue submits via STARTTLS to the existing Mailtrap sandbox on port 587. A synthetic message was captured with zero forwards. The shared Free inbox retains ten messages and the plan allows 50 tests/month. Inbox members can read captured links. Use synthetic `.invalid` recipients. |

All deployed images are in `us-east1-docker.pkg.dev/birdhouse-mapper/fairbanks-staging/`. Append the repository name and digest to that prefix when reproducing a revision.

| Repository | Build or upstream release | Immutable digest |
| --- | --- | --- |
| app | Next standalone, Node 22, staging preview fix | `sha256:d3d1d78cdeddf271428f6f9120cde9d23ff8ed9513c8d4be413825f952eab379` |
| compat | Gateway with verified DELETE body framing | `sha256:e3d81a28b48ba1d87f00e8c5cc902a2594a4693901abf031f2127137eea4b290` |
| rest | PostgREST v14.5 | `sha256:bb289d00570b569525e1e22fb77c49cd17c17ca3f41da9ee2b4351a35027551b` |
| auth | GoTrue v2.199.0 | `sha256:142266ae24accd46cc211d17dae89efa763c0e954f10cb43ca5a31f3c91d30cc` |
| storage | Supabase Storage v1.100.0 | `sha256:76576bf73a7dfeea4150af74215ccf40fb0f688226824d94c294986a8db6d63c` |

## Source snapshot and access

Canonical row comparisons matched all 51 public tables (151 rows) and all three imported Auth projections. The public baseline includes one organization, five properties, seven items, four GeoJSON layers and five application profiles. Auth preserved three users, four identities and 85 migration versions. Twelve excluded session/action tables contained zero restored rows. All 51 public tables have RLS and the 184 public policy definitions matched. Synthetic staging admin and viewer HTTP checks exercised passwords, refresh, authorized reads/writes and denials.

The 717 initial grant statements matched the source. Anonymous draft-column hardening produced 752 statements, with differences confined to `anon` SELECT on `properties`. Public pages, offline clients and config use explicit projections. Editor previews require current-organization admin authorization and the matching property. Authenticated direct database/API column grants retain the source semantics, so row-authorized members can still read draft columns directly. Existing definer search paths were preserved and all 16 definer functions now have explicit paths.

The archive contains seven buckets, 73 objects and 40,072,772 bytes. The live restore downloaded and checked every staged object by SHA-256, preserved object ownership and bucket visibility, and finalized all 24 source Storage policies. The private challenge bucket and restore ledger were removed. Four presentation fields were remapped to the staging API; a subsequent full public-schema scan found no remaining source project reference. Independent HTTP checks covered imported public samples and a historical private file, scoped private reads, anonymous and cross-organization denial, signed downloads, and a synthetic upload. A bulk DELETE framing defect was fixed and rechecked against the live gateway; both scoped-admin and service-role deletion returned 200. The independent reviewer then downloaded all 73 original objects again: every SHA-256 and byte length matched, and object IDs, ownership, user metadata, creation timestamps, bucket settings and all policy definitions matched.

## Browser and authentication evidence

Fresh browser contexts verified the branded landing page, tenant manifest and icon, public map and tiles, the existing kiosk/QR redirect on the staging origin, and all seven imported marker deep links. The map displayed the seven imports plus one controlled fixture. Synthetic admin and viewer password logins, session refresh and explicit logout were tested. Admin membership reads and the synthetic update's soft-delete and undo ran through actual deployed Server Actions. Independent REST reads confirmed the deletion and exact restoration. The synthetic marker was edited and restored through the UI, and both values were confirmed from the API. Viewer access to the admin members route was denied and its delete control was disabled.

An actual Google account chooser, basic profile/email consent and callback completed in Chrome on the staging origins. The protected account page showed an authenticated existing profile. The data reviewer independently confirmed an OAuth session on one of the three original source UUIDs and no extra nonsynthetic account. No real-user mail was sent. Browser contexts, the Chrome verification tab and probes were closed before the quiet window at **2026-11-27 23:31:53 UTC**.

Self-service registration was then checked during a released test interval: a synthetic `.invalid` signup returned pending confirmation, the matching Mailtrap sandbox captured its message with no forwarding, and its verification link used the staging API and intended app callback. Confirmation returned 303, PKCE code exchange and subsequent password login returned 200, and both the confirmed user and signup-trigger profile existed. That principal and its tokens/session records were deleted afterward.

Partial cleanup restored the original 1 organization, 5 properties, 7 original marker contents, 10 updates, 12 app audit rows, 73 objects, 7 buckets and 24 Storage policies. One isolated wake-test admin remains: it adds one Auth user, identity, profile, organization membership and property membership. Remove it after the retained-session wake check. The legitimate human Google session is excluded from fixture cleanup.

The first public requests saw transient 500 responses following the gateway IAM promotion; repeated fresh requests then returned 200 without a Next image or code change. Cold wake remains the separate acceptance check below. Direct cold entry to the item editor is an existing source limitation: its one-shot IndexedDB lookup needs a prior map bootstrap. The edit route, editor component and OfflineProvider are unchanged from `9f0c62b6`; the projection still includes the needed organization ID. Map-first editing passed. This was established by code comparison, not by probing production.

## Code validation

The Node 22 Linux/AMD64 standalone production build and TypeScript check passed. All 1,511 application tests passed across 207 files. The migration suite passed 20 checks with its read-only source/Neon/auth-role coverage enabled before the quiet window; the later offline-only run passed with those four live checks skipped. Two preflight tests and ten HTTP/relay/ingress tests passed. Fixed-length and chunked DELETE JSON framing was also checked on Node 22 Linux/AMD64 and local Node 24. The 17 actual credential values compared in memory were absent from both new source commits and this report. No credential values or row-content hashes are recorded here.

## Operator access and commands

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

## Inactivity and retention

No keep-alive or scheduled job was provisioned. The Neon branch was created through the CLI with no expiration. Free compute suspends after five idle minutes and the next database query starts it again. Neon can archive an older branch after longer inactivity, and accessing it automatically unarchives it; that can add latency. This is separate from branch expiration, which deletes a branch. Neither a months-long outage test nor a permanent availability guarantee is implied by the short idle rehearsal. [Scale to zero](https://neon.com/docs/introduction/scale-to-zero) · [Automatic branch unarchiving](https://neon.com/docs/guides/branch-archiving)

The first quiet attempt was interrupted by unattributed caller traffic in the 23:42–43, 23:52 and 00:01–04 UTC buckets. Team browsers and tests were closed; enabled Chrome/IAB inventories showed no staging tabs, local process checks found no test browser, and Google Cloud had no uptime check configured. Aggregate metrics cannot identify the caller. Registration and partial cleanup were completed while the services were active; their last workload finished **2026-11-28 00:06:32 UTC**. A second coordinated quiet window began at **00:07:23 UTC**. Both independent reviewers confirmed later raw request-count intervals, including the 00:11–12 UTC interval with 501 web and 56 API completions. All reviewer processes subsequently stopped. With only the coordinator’s control-plane observer running, traffic continued through the 00:27–28 interval (87 web and 8 API completions); Neon remained active and neither current Cloud Run revision had zero total instances. A 00:22:38 system event recorded web autoscaling. The caller is unattributed. A bounded in-memory Cloudflare tail at 00:29 observed browser and headless-browser requests with cookies; only aggregate categories were emitted and Wrangler disk logs were disabled. Requests recurred in the interval ending 00:35 (2 web, 6 API) and 00:37 (9 API). Chrome top-level user tabs and the enabled browser inventories again had zero staging tabs. Neither service has a liveness probe, and no reviewer-owned browser, job or container remains. No forced scale-down substitutes for an observed idle transition, and neither a zero active-instance count with an idle instance nor a quiet minute establishes scale-to-zero. The natural idle/wake acceptance remains pending. A further control-plane-only observation held the app untouched from the last recorded API completions at 00:37. The web revision recorded literal **0 active and 0 idle at 00:50:00 UTC**, but a new `AUTOSCALING` instance started at **00:50:03.401959 UTC** while all team tests remained stopped. Four API completions were then recorded for the interval ending 00:51. The API still had one idle instance, Neon was active, and simultaneous suspension never occurred. This proves natural web scale-to-zero, but does not prove the coordinated cold public-map/admin wake requirement.

## Expected incremental monthly cost

**Budget about $0.72/month at idle with available allowances, or about $1.12/month in fixed storage charges if other projects consume all shared free allowances.** These are USD estimates for a full month at the measured footprint. Usage and existing production Supabase Pro billing are separate.

| Resource | Basis |
| --- | --- |
| Secret Manager | 18 enabled versions, automatically replicated. Six free per billing account, then $0.06/version-month. This gives $0.72–$1.08. Access is $0.03/10,000 after the first 10,000. [Secret Manager pricing](https://cloud.google.com/secret-manager/pricing) |
| Artifact Registry | Repository control plane reported 424,727,623 bytes (~0.396 GiB). Use repository storage for this estimate because tags and revisions share layers. At $0.10/GiB-month, this is $0–$0.04 with a shared 0.5-GiB allowance. [Artifact Registry pricing](https://cloud.google.com/artifact-registry/pricing) |
| GCS | The archive’s object payload is ~0.037 GiB. At $0.020/GiB-month in `us-east1`, storage is under $0.001 before the eligible 5-GiB allowance. Operations, seven-day soft delete retention and data transfer can add usage. [GCS pricing](https://cloud.google.com/storage/pricing) |
| Cloud Run | Scale-to-zero has no fixed compute charge. After shared allowances of 180,000 vCPU-seconds, 360,000 GiB-seconds and 2M requests, the relevant active rates are $0.000024/vCPU-second, $0.0000025/GiB-second and $0.40/M requests. One active hour each for one web and one four-container API instance costs about $0.46 combined before allowances, requests and egress. [Cloud Run pricing](https://cloud.google.com/run/pricing) |
| Neon, Pages and Mailtrap | Neon control plane confirmed Free, ~29.8 MiB logical branch size and a 1-GiB branch limit. Free includes 100 CU-hours/project/month. The Pages relay counts toward the existing Workers quota (100,000 requests/day on Free). The existing Mailtrap sandbox has no incremental subscription fee. [Neon pricing](https://neon.com/pricing) · [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/) · [Mailtrap plans](https://docs.mailtrap.io/account-and-organization/billing/plans.md) |

## Independent review conclusions

The data/auth/permissions reviewer passed the actual imported data, deployed password/refresh/signup flows, Storage checks and authorization tests. The deployment/workflow reviewer passed the actual kiosk, seven marker links, scoped edit, delete/undo and viewer restriction tests. The latter explicitly withheld idle/wake acceptance because visitor traffic continued. Both confirmed their clients were stopped. These scoped passes do not establish completed staging parity while idle/wake remains unverified.

## Outstanding acceptance

Close staging views in every browser/device, earlier Work Mode preview and browser-automation session. Confirm they are closed, then leave them closed until the coordinator completes the wake check. No credential or cloud permission change is needed.

Observe natural scale-to-zero on both current Cloud Run revisions and Neon after the coordinated quiet window. Record literal zero telemetry, lifecycle transitions, first and warm dynamic-request timings, retained-session authenticated recovery and any errors. Then delete only the synthetic test fixtures and verify final counts and original identities. The independent reviewers must issue final scoped conclusions before marking this rehearsal accepted.

The guarded continuation helpers are retained on the mounted encrypted volume: `wake-check.cjs` opens the public map first, compares all seven imported identities and rendered markers, checks tiles, compares warm timing, and then checks the retained admin session. Run it only after zero is observed. `cleanup-retained-admin.py --apply` removes the exact synthetic principal in one checked transaction and preserves original users, provider identities, marker contents and original OAuth sessions. Both emit counts/status/timing flags only. The volume can be safely detached while waiting and remounted through the documented operator-only GSM secret. Neither helper is a scheduled process.

The deployment reviewer checked the observer locally during this further attempt. The revised metadata collector rejects missing or non-integer metric values; the zero rule requires all four literal instance-state zeros at one full provider timestamp, retains that observation across missing samples and invalidates it on later positive instances, requests or startup events. Before final acceptance, independently check a completed Neon suspend/start on the same endpoint, complete lifecycle logs around the first map request, unchanged revision/traffic allocation, and delayed metrics through the pre-wake boundary. Operator copies `idle-metadata.cjs` and `idle-observer.cjs` are on the encrypted volume; restore their referenced `/tmp/fairbanks-idle-metadata-20261128.cjs` path before use and set the observation cutoff to the latest actual workload. These are manual diagnostic helpers, not deployed keep-alives.
