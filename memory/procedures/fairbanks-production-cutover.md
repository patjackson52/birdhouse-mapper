# Fairbanks production cutover

Status November 29, 2026 UTC: PR340 merged to main at
`dbf57e0edd8569cb17b6d45eb089bcce7fb48b4c`. CI and E2E passed on the merge.
The legacy Vercel workflow failed at environment pull; its prior site remains
serving. The user explicitly authorized production publishing, website DNS
cutover, and Vercel paid-plan removal if the account-wide audit permits it.
See [ADR0017](../../docs/adr/0017-fairbanks-production-cloudflare-cutover.md).

Production target support is merged through PR341 at
`48bb7acd5d030dcbdce834d05625729a27dfbd2a`; CI, E2E, migration dry run and
package checks passed. Production preparation uses branch
`release/fairbanks-live-20261129` in a separate checkout. The historical B deployment remains available at
https://fairbanks-eagle-update-cache.patjackson52.workers.dev .
Production DNS and billing have not yet changed.

Pre-cutover checkpoint: PR342 is also merged on main at
`e87630fb0c8526388f2f9bb5b073ba646561a1d6`; its final head passed CI, E2E,
package, migration dry-run and Vercel integration checks. The prepared production
Worker is version `0c52d5ec-1444-457f-be03-5e2b2c2a340f`, built from that merged
head's code at `a2a94492`. No custom domains are attached. Its public SQL scope is
eligible with 0 open intents, 73 objects in 7 buckets and no temporary restore ledger.
The production Next web service is now deployed privately at revision
`fairbanks-production-00001-mbf`, with image digest
`sha256:2efa87620789f770bd29b880b56f167d382ea55d08b6b040eda9fdafb4f592c0`
from merged source `d59f862c`. The original Drive picker public client is preserved;
the production native browser flag is enabled. Final mail/API configuration and
actual-domain verification remain pending.
Private web preflight confirms unauthenticated, missing-origin-secret and wrong-host
requests are denied; an identity-authorized, correctly guarded Next static manifest
returns 200. The built SW includes the production hostname. Its HTTP route and full
application still need verification after API activation: middleware currently
requires the deliberately IAM-private API. This is not a live-site readiness claim.

No source write freeze has been applied. Supabase remains authoritative and its
Pro subscription is intact. A final consistent source comparison/reconciliation
and one-writer boundary are required before DNS changes. Public DNS was rechecked:
www still targets Vercel, the apex still resolves to its Vercel address, both
website records have 300-second TTLs, and authoritative DNS is already Cloudflare.
Vercel browser and CLI authentication are confirmed. Cloudflare's dashboard
currently returns a provider rate-limit page after waiting and retrying; the
existing API credential still lacks DNS/billing read access. The separate production
OAuth client has been created and its generated secret retained only in encrypted
operator storage and Secret Manager version 2. Google's invalid-code preflight
returns `invalid_grant`, confirming the new credentials are accepted. SMTP delivery and the full DNS backup are now verified (see the later
checkpoint). Final source reconciliation, actual-domain acceptance and Vercel
cron retirement still precede cutover completion and billing downgrade.

The source was reached using Supabase CLI temporary credentials with verified
TLS and explicit `SET ROLE postgres` inside read-only sessions. No source password
reset was needed. The fresh import into the separate production branch passed
its row/identity hash checks. Runtime grant parity, signup-trigger rollback probe,
and anonymous draft-column restrictions passed. A fresh file archive verified
its complete listing and file hashes. These snapshots still require final source
write reconciliation before cutover.

Separate production runtime identities, a private GCS bucket with public-access
prevention, dedicated JWT/role/HMAC/origin/fence/undo secrets, and workload
URL/output log exclusions are prepared. No source private bytes or credentials
are published by preparing these resources. The branch retains the importer's
`fairbanks_staging` database name inside its separate `fairbanks-live-20261129`
branch; application credentials are distinct from all staging deployments.

Production host support is exact and opt-in. Build Next with
`NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE=true`, the production compatibility API, and
`NEXT_PUBLIC_APP_URL=https://www.fairbankseagle.org`. The production Worker config
is `deploy/public-edge/wrangler.production.jsonc`; it intentionally contains no
custom-domain attachment yet. Its build sets the matching SW capability.
Preserve the B config when deploying production.

The production Worker was initially deployed at version
`13dd612a-651e-4884-939a-483dd3195ebc` without custom domains. Subsequent
prepared Worker versions and source revisions are retained in the encrypted
production deployment summary; domains remain unattached. Its strict www host
binding denies workers.dev requests before binding access. Production binding
code generation and the production Worker dry-run passed. The private API is
ready at revision `fairbanks-compat-production-00001-rxr`, with gateway digest
`sha256:6168036f6d66977b3ea12bc1a0869c9cfe34acfe7fc6de27d77ad015f813ca64`
from committed source `fff0f632`. It uses min0/max2. Unauthenticated Cloud Run
requests return403; identity-authorized Auth health/settings and anonymous REST
reads return200, including7 markers. Google/email login and signup are disabled
in this private bootstrap revision. Do not grant public invocation in this state.
The source contains1 organization,3 accounts and no other active custom domain.

All73 archived objects are restored in 7 Storage buckets with source metadata and
policies verified. Anonymous public downloads and server-authorized private
reads matched the archived SHA-256 hashes. Both public-path and authenticated-path
anonymous requests for a private object were denied. A short-lived signed private
download also matched the source hash. The production import owner's password
was rotated separately after restore; staging branches were preserved. Embedded
public Storage URLs were remapped to the production API and the final audit
reported no remaining matches.

The base publication/offline grants and all four update/native/media/vault SQL
steps installed and their privilege checks passed on the dedicated branch.
The offline SQL guard, SW native document/media routing, account publication
watcher, and media publisher include the exact approved production target.
Production and B offline reopening/withdrawal behavior pass the same isolated
HTTPS Chromium fixture. Actual-domain browser checks are still pending.
Application TypeScript and1,675 tests pass; edge TypeScript and 23 routing checks
pass. No caching protocol or interface redesign is included in these host changes.

The Cloudflare dashboard is now authenticated; production SMTP and DNS backup
are verified. Final source reconciliation, exact website routing/rollback,
actual-domain acceptance and retirement of the source cron remain pending. Supabase's default hosted mailer cannot be reused as
arbitrary SMTP, and staging's captured inbox must not be used for real
signup/recovery. The available Infisical Resend key was rejected. Cloudflare's
[Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/)
includes 3,000 outbound messages per account per month on Workers Paid; Workers
Free only sends to preverified destinations and cannot support arbitrary public
signup/recovery. Confirm the actual account subscription before calling this a
no-added-cost option. Gmail SMTP is another low-volume option, requiring an
eligible account and privately supplied app password. No paid email upgrade has
been authorized or made.

The source configuration's exported Google credential returned `invalid_client`
and must not be reused; prepared production Secret Manager version 1 is disabled.
The approved separate "Fairbanks Eagle Cloudflare Production" Web client now
exists in the original `fairbanks-eagle` Google project, with exact www origin
and production API callback. Its generated secret is in encrypted operator storage
and Secret Manager version 2. The original Google client was not modified; the
older request to add destinations to it is superseded. Basic Google
sign-in requests only email/profile/OpenID scopes; [Google's documented basic
identity exception](https://support.google.com/cloud/answer/15549945?hl=en) permits such sign-ins without a test-user allowlist. Broader
Google API scopes require their own readiness checks.

## SMTP and production maintenance checkpoint

The user selected Cloudflare SMTP under the account's existing Workers Paid
allowance. Sender authentication for `fairbankseagle.org` is enabled. A dedicated
account-owned token grants Email Sending Write only; its value is retained on
the encrypted operator volume and in production Secret Manager. No paid plan
upgrade was needed. The complete DNS export was saved privately before adding
mail authentication records; website DNS still points to Vercel.

GoTrue's private production service sent signup and recovery emails successfully.
Both arrived in the approved operator inbox with SPF, DKIM and DMARC passing.
The signup link confirmed the temporary test account, its PKCE exchange and
password sign-in passed, and the test account was deleted. Three original
accounts remain; existing passwords were not changed. These checks do not
replace actual-domain Google sign-in and authorization checks after cutover.

The final API manifest enables the source's anonymous sign-in for public
contributions, preserves its email sending rate and secure email-change settings,
and restores production publication fencing before public invocation. Final
service revisions and secret version references remain in private operator
records. Anonymous contribution is an existing capability, not a new permission
policy.

`deploy/maintenance` preserves the existing daily 00:00 UTC temporary-account
cleanup through a separate scheduled Worker. It uses a fresh server-only cron
secret and the production origin credential, validates the exact target, rejects
redirects, and has no public HTTP hostname. Four transport/authentication checks,
generated bindings, current Workers types and deployment dry run pass; CI now
checks the handler and its configuration. Deploy it after the final services
are ready, then disable only the Fairbanks Vercel cron after actual-domain
acceptance. The other projects' jobs remain intact.

The user confirmed the remaining Vercel projects are personal/noncommercial
and accepted Hobby's daily-cron timing window. Their main usage totals fit
Hobby. Downgrade remains contingent on the new site's actual-domain acceptance.

## Latest source and Vercel audit

A fresh read-only comparison on November 29 at 18:08 UTC matched all 51 public
application tables, provider identities and Auth migration rows against the
retained import baseline. Only `auth.users` changed; a per-column aggregate check
identified `updated_at` alone. Password hashes, identity fields and app data still
match. This check is not a write freeze: repeat the final consistent comparison
and reconcile under the one-writer cutover boundary before DNS changes.

Vercel's Pro team contains 8 projects, 1 owner, no connected stores, and 2 external
domain registrations. Seven other projects remain after Fairbanks moves, including
the personal site, ReduxKotlin site, Jobhunt, family dashboard and Hilt review apps.
The complete October 28–November 28 cycle reports approximately 109.7K CDN requests,
2 GB transfer, 24 CPU minutes, 3.48 GB-hours memory and 7.84K function invocations;
these main usage totals fit the current Hobby allowances. All configured cron
expressions run daily. Jobhunt has 09:00 and 09:15 discovery/inbound jobs: Hobby's
up-to-59-minute timing window can change their ordering. The user confirmed the other projects' personal/noncommercial eligibility
and accepted the Hobby cron timing window. Do not downgrade merely because Fairbanks moved or traffic fits. Source
and target production traffic checks must also pass first.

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

PR340 merged after its full-interface commits and CI compatibility pins passed.
Its earlier reduced-renderer description is superseded. Production-specific configuration and the remaining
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
