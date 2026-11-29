# Fairbanks production cutover

Status November28,2026: production preparation started; no production cutover,
DNS change or registrar transfer has occurred. The user authorized merging the
completed work and beginning production deployment/domain changes, then raised
the map's interface differences. Production traffic remains on Vercel/Supabase.

The completed experimental site is
https://fairbanks-eagle-update-cache.patjackson52.workers.dev at Worker
`bf5ffc00-1526-4c58-9eeb-5d3960a11063`. Its code/evidence is committed at
`f5ba5a509c5cdd886761ef0716f10a2124b34e71` on
`perf/update-cache-20261128`. Production preparation uses a separate worktree
`fairbanks-production` and branch `release/fairbanks-production-20261128`.
GitHub main `ba6ccbe2726f3f35b61e4b5394e734ffafad1747` is an ancestor:0 divergent
main commits,93 experimental commits. The shared checkouts are preserved.

## Interface gate before production

The user's choice is the original production interface, including its mobile
bottom sheet and full map controls. No further interface clarification is needed.
The earlier reduced renderer and its “Full site”/“Full map & layers” links were
rejected. That historical experiment's timings do not establish original-interface
readiness.

The replacement is now deployed on isolated version B with original Next
components and prepared public data/documents. Original mobile/desktop checks,
withdrawal/live-variant checks and hosted safe offline reopening pass. See
[fairbanks-native-cache-results.md](fairbanks-native-cache-results.md) for current
commits, deployment and fresh comparable timings. Desktop map loading improves,
but mobile landing revisits regress and update propagation is about22seconds;
the1–2second target is not accepted. Further cache redesign is deferred at the
user's requested stable checkpoint.

PR340 now carries the full-interface commits, measured limitations and CI
compatibility pins in its release head. It remains draft and unmerged;
its earlier reduced-renderer description is superseded. Production-specific configuration and the remaining
source reconciliation, mail, OAuth/domain and rollback gates below still apply.
The isolated B feature/host gates must not be broadened silently for production.

## Preparation completed

- Fresh release checkout: lint, application TypeScript and1601 tests/223files
  passed. No application/source data was mutated by these checks.
- CI now uses Node22, reproducible root/nested installs, edge build output and
  Chromium so its existing root test command can execute actual workerd/browser
  regressions from a clean checkout. The previously installed local artifacts
  are not a substitute for CI dependencies.
- Full publish scan passed244 changed files and468 new history blobs against
  the retained current/previous runtime credentials,42 enabled Fairbanks Secret
  Manager payloads, retained cookies/fixture identifiers and source marker names.
  Values and raw operator evidence are kept on the encrypted volume only.
- Public DNS still points `www.fairbankseagle.org` to `cname.vercel-dns.com`.
  Authoritative nameservers are already Cloudflare. A hosting move need not
  transfer registration. Registrar-transfer scope is pending clarification.
- The available Infisical Cloudflare token can identify the active matching
  zone, but DNS record reads return403. No permission was broadened and no DNS
  mutation attempted. A complete private DNS backup and exact rollback record
  are required before a change; preserve mail/verification/unrelated records.
- Supabase CLI has a valid session and identifies exactly one Fairbanks source
  project. The existing staging import is historical, not a current production
  snapshot. Source connection credentials and cutover reconciliation still need
  independent verification.

## Production gates

1. Preserve the selected original interface and verify the production-specific
   configuration against the current original-interface evidence; retain the
   documented loading/propagation limitations.
2. Create/review the release PR and pass required CI before merge. Main currently
   auto-deploys Vercel and runs the existing Supabase migration workflow; review
   their effects and retain a working rollback deployment.
3. Provision production-specific runtime/storage/secrets and real outbound mail,
   not the staging captured Mailtrap inbox. Preserve the staging deployments.
   Validate OAuth destinations, password/Google login, expired refresh, RLS,
   roles, editing, public/private uploads/downloads and account-bound offline work.
4. Capture a fresh verified source database/file snapshot and reconcile writes
   after that snapshot before traffic moves. The source remains authoritative
   until the cutover boundary is established; never promote a stale rehearsal
   clone by changing DNS alone. Keep Supabase Pro and the source recoverable.
5. Back up DNS privately; prepare exact www/apex routing, certificates, canonical
   redirects and rollback. Change only the authorized website records after the
   production service passes preflight. Registrar transfer is separate.
6. Verify public/private workflows on the actual domain and record deployed
   digests, merge revision, source reconciliation, routing and rollback evidence.

No new credentials, user records, DNS verification values or private paths are
included in this document.
