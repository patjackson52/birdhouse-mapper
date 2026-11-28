# Isolated update-cache privacy review

These probes target only `fairbanks-eagle-update-cache.patjackson52.workers.dev`, its `fairbanks-compat-cache` API and the independently resolved Neon branch `fairbanks-cache-20261128`. They never target the prior migration/performance deployments. Operator inputs, credentials, sessions, fixture manifests, browser profiles and detailed diagnostics stay in `/Volumes/FairbanksMigration/update-cache` on the mounted encrypted volume. Output is aggregate assertions only.

Coordinate an exclusive business-fixture window with propagation/failure tests before running. Every business SQL transaction, including rollback checks, receives a fresh acknowledged durable intent before execution, executes once, ends the intent and waits for its publication receipt. Gateway mutation responses likewise wait on their returned publication ticket. SQL/import business operations are never retried. Request logging exclusion proof is required before private-file reads.

Run from the repository root:

```sh
python3 scripts/review-update-cache/review_edge.py --operator-dir /Volumes/FairbanksMigration/update-cache
python3 scripts/review-update-cache/review_accounts.py --operator-dir /Volumes/FairbanksMigration/update-cache
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache prepare
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache verify
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache expired
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache warm
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache sw
```

The account cohort creates two disposable identities and three property scopes. It checks account isolation, offline reopening, expired grants, logout, denied replay, restored FIFO replay and unattributed queue/blob retention, then cleans up and compares exact original identity/record/session baselines. Its `--cleanup-only` option resumes cleanup from its private manifest after interruption.

The auth cohort checks real password grants and refresh (including rejection of an issuer-signed expired access token followed by refresh of the same real fixture session), roles and gateway edit/delete publication, anonymous draft denial, public/private object checksums and signed private access. Google checks here cover only authorization redirect configuration; an actual Google login is a separate human-assisted check.

The service-worker cohort starts with the hosted application, queues a real offline form edit, closes the editor and installs the actual pre-publication worker implementation from recorded baseline commit `bd8c1a41` in the disposable same-origin browser context. Only that old worker's bootstrap URL is locally fulfilled; hosted app, current worker and API requests remain real. It proves the older implementation activates and the current canonical worker replaces it, while the pending edit and an unattributed mutation/blob pair survive. It also checks cache allowlists, public offline reopening, visibly stale authority, no anonymous private database opens, and eventual authorized replay.

After explicitly reserving a temporary public binding window, run:

```sh
python3 scripts/review-update-cache/review_withdrawal.py --operator-dir /Volumes/FairbanksMigration/update-cache
python3 scripts/review-update-cache/review_auth.py --operator-dir /Volumes/FairbanksMigration/update-cache finish
```

The withdrawal cohort saves the exact original `edge.site` row in an encrypted manifest, switches only to its disposable property/domain, tests published/draft separation, approved opaque media, external exclusion, unpublication, password protection and listing withdrawal, then restores the exact binding and original marker set. `--restore-only` resumes restoration from the private manifest. The auth `finish` command removes only manifest-attributed identities and rows and checks the original baseline before deleting fixture manifests.

Sanitized observed outcomes are recorded in `memory/procedures/update-cache-privacy-review.jsonl`. A failed probe is evidence of its named phase, not a passed check. Browser closes and exact cleanup checks precede release of the fixture window.

For the focused automatic media restoration regression, reserve an exclusive binding window and run:

```sh
python3 scripts/review-update-cache/review_restore.py --operator-dir /Volumes/FairbanksMigration/update-cache
```

This standalone cohort creates no authentication users or sessions. It first verifies the original two approved R2 objects through read-only Wrangler downloads into encrypted scratch, publishes a disposable page referencing that same approved set, withdraws access and verifies both network denial and physical R2 removal. Reapproval must receive its durable publication receipt, actual image bytes and successful automatic encoder diagnostics without a manual encoder call. It restores the exact original binding, deletes only its attributed rows, compares original identity/record baselines and checks seven original markers and two images. Unknown publication outcomes remain in the encrypted fixture manifest; the business change is never retried.

The focused cohort asserts the deployed actor runtime marker, saves pre-withdraw per-ID byte hashes in its encrypted manifest, and compares recreated bytes both to that manifest and to the original encrypted baseline artifacts. Reported SQL-submit-to-receipt time includes intent registration and SQL connection setup; it is a functional phase measurement, not a commit-confirmed freshness or page-load benchmark.

The remaining cache/fault cohort is documented in `CACHE_ACCEPTANCE_PLAN.md`. It leases only the separate freshness fixture's display name, captures its live post-normal values, and owns its additional UUIDs. Reserve an exclusive application/SQL/browser window before using any of these commands; construction of the review class itself contacts the Neon control plane.

```sh
python3 scripts/review-update-cache/review_cache.py --operator-dir /Volumes/FairbanksMigration/update-cache
python3 scripts/review-update-cache/review_pending_deep.py --operator-dir /Volumes/FairbanksMigration/update-cache
python3 scripts/review-update-cache/review_completion_order.py --operator-dir /Volumes/FairbanksMigration/update-cache
```

`review_cache.py` exercises four single-use faults, default normalization through the actual guarded SQL writer, stale online inputs, before/during/after clients, viewport and popup preservation, and unchanged geometry transfer. It requires explicitly enabled experiment fault controls. Those controls are disabled in the final selected deployment, so the full cohort must not be rerun against that deployment as-is. Its two continuation options require matching encrypted completed-phase witnesses and still perform exact cleanup; they do not retry unknown business writes. The one deliberately unwrapped omitted-org insert is a rollback-only rejection check.

`review_pending_deep.py` is the focused corrective acceptance for a pending item link and later popup dismissal. `review_completion_order.py` commits two unique names under two durable intents, delivers the newer completion first and proves convergence to the highest committed revision with complete hash-verified bodies. It also repeats the older completed notification without another business write. This is hosted proof of supported completion delivery order; arbitrary old prepared-body installation/CAS is covered by the separate local workerd runtime tests.

These hosted cases completed successfully, including the final pending-link correction and reversed completion case on Worker `320ac696-bef1-4f30-99ca-69f58f50e1a8`. The leased fixture's post-normal values were restored, reviewer rows/manifests removed, browser contexts closed, and publication jobs cleared before release. Observed local Cloudflare header colo was `SEA`; no global location or purge claim follows from it. Actual Google sign-in, second-location and final cold-resource evidence remain separate owner checks.
