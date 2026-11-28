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
