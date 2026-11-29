# Fairbanks production cutover

Completed November 29, 2026 UTC. The live site is
https://www.fairbankseagle.org . Cloudflare serves the original Next interface,
including the mobile birdhouse bottom sheet. The earlier reduced renderer and
its “Full site” / “Full map & layers” links are superseded.

The user authorized merging and pushing, production publishing, website DNS
cutover, and removal of Vercel Pro after checking the other projects. The user
also approved the separate production OAuth client and Cloudflare SMTP setup.
See [ADR0017](../../docs/adr/0017-fairbanks-production-cloudflare-cutover.md).

## Authoritative production services

| Component | Deployment |
| --- | --- |
| Website edge | Worker `fairbanks-eagle-production`, version `0c52d5ec-1444-457f-be03-5e2b2c2a340f` |
| Next application | Cloud Run `fairbanks-production`, revision `fairbanks-production-00002-j4f` |
| Compatibility API | Cloud Run `fairbanks-compat-production`, revision `fairbanks-compat-production-00003-ctc` |
| Database | Neon branch `fairbanks-live-20261129` / `br-bitter-cloud-bee8njhm` |
| Storage | Private GCS `birdhouse-mapper-fairbanks-production-files` and private edge R2 `fairbanks-edge-production-media` |
| Daily cleanup | Worker `fairbanks-eagle-maintenance`, version `826cda69-476d-4301-8ac9-5960da32f109`, `0 0 * * *` |

Cloud Run services are in project `birdhouse-mapper`, region `us-east1`, with
min0/max2. The web origin requires its dedicated origin credential and exact
public host. The compatibility API retains JWT authentication and RLS. Separate
production service identities and credentials are installed in Secret Manager;
workload URL/output log exclusions remain enabled. The imported database retains
the historical `fairbanks_staging` database name within its separate production
branch. Do not confuse it with a staging branch.

The Next image is pinned to
`sha256:2efa87620789f770bd29b880b56f167d382ea55d08b6b040eda9fdafb4f592c0`
from merged source `d59f862c`. The compatibility gateway image is pinned to
`sha256:6168036f6d66977b3ea12bc1a0869c9cfe34acfe7fc6de27d77ad015f813ca64`.
PRs 340–343 are merged; maintenance was deployed from main `17d250e1`.
The final routes configuration records the existing live custom domains; it
does not introduce another application deployment or caching change.

## One-writer boundary and verified data

Source Supabase writes were frozen at **19:05:22 UTC** on 55 relations: all 51
application tables, Auth users/identities, and Storage buckets/objects. Read
access remains available; Storage's `last_accessed_at` alone may still update.
A consistent final reconciliation verified all 51 application tables, 3 Auth
tables, 73 objects in 7 buckets, and the 3 original accounts. Hash comparison
normalized only the deliberate public Storage URL remap and the 2 timestamps
updated by that remap. Passwords, provider identities, role grants and policies
were preserved. Embedded public Storage URLs now target the production API.

Website DNS cutover completed at **19:11:31 UTC**. **Neon and the new storage are
now authoritative. Supabase Pro remains intact and the old source is read-only.**
Never unfreeze the source or point DNS back at the old application without first
reconciling writes accepted by the new production system.

Encrypted operator storage holds source snapshots, file hashes, the complete
DNS export, exact prior website records, source-unfreeze SQL, deployment
manifests, secret references and acceptance evidence. It is not part of this
repository. No raw account data, private file paths or credentials belong here.

## DNS, authentication and email

Both `fairbankseagle.org` and `www.fairbankseagle.org` are custom domains on the
production Worker. The production Wrangler config records both attachments.
The apex redirects to www with 308 while preserving path/query; HTTP redirects
to HTTPS with 301. Universal TLS is active. All six email-authentication records
remain installed. Cloudflare was already authoritative; no registrar transfer
or unrelated domain change was needed. The Fairbanks website zone remains Free.

The separate “Fairbanks Eagle Cloudflare Production” OAuth client uses exact
www origin and the production compatibility callback. Its credentials are in
Secret Manager version 2; the original client remains unchanged. Basic sign-in
uses email/profile/OpenID. The existing Drive picker public client is preserved.

Cloudflare SMTP sends from `no-reply@fairbankseagle.org` over implicit TLS 465.
A dedicated Email Sending Write token is stored privately and in Secret Manager.
The existing Workers Paid subscription includes 3,000 outbound messages/account/
month; no Cloudflare subscription was added or upgraded. See
[Email Service pricing](https://developers.cloudflare.com/email-service/platform/pricing/).
Signup and recovery messages reached the approved test inbox with SPF, DKIM and
DMARC passing. Signup confirmation, production PKCE exchange and password login
passed. The temporary signup account was removed; original passwords were not
changed. This preserves existing email behavior and adds no recovery interface.

## Live acceptance and billing

Actual-domain checks passed:

- Google sign-in returned to the new production site; the existing account
  retained administrator access and the seven original map items.
- Saving an existing map item succeeded through the browser; its content was
  preserved and the new database's timestamp confirmed the write.
- The original mobile detail sheet, item photo, maintenance information and
  all seven map markers rendered. No reduced-renderer navigation remains.
- Public download bytes matched the source archive. Private member downloads
  and short-lived signed downloads matched; anonymous/nonmember access failed.
- A temporary private file uploaded and downloaded under an existing member's
  RLS permissions; nonmember access failed, and the fixture was removed.
- The production cleanup endpoint rejected unauthorized calls; an origin- and
  cron-authorized invocation returned 200 with zero expired accounts cleaned.

The Cloudflare maintenance Worker now owns daily cleanup and has no public
HTTP hostname. The **`birdhouse-mapper` Vercel cron is disabled**, including
future deployments. The other projects' cron settings were preserved.

The Vercel team is now **Hobby, Active**, confirmed in the dashboard and REST API.
All eight projects remain available. Before downgrade, the completed billing
cycle's main usage fit Hobby; the user confirmed the seven other projects are
personal/noncommercial and accepted Hobby's up-to-59-minute daily-cron window.
No Vercel project or deployment was deleted. No Supabase subscription was changed.

## Validation and operating limits

The merged application passed TypeScript and 1,675 tests across 248 files. PR343
passed CI, E2E, migration dry-run, package and Vercel integration checks. The
maintenance Worker passed 4 transport/authentication tests, generated binding
checks, current Workers typing and deployment dry-run. Final production routes
passed Wrangler configuration/build dry-run.

The production hostname passed the isolated native/offline Chromium fixture
before cutover. Actual-domain online behavior was checked after cutover. See
[fairbanks-native-cache-results.md](fairbanks-native-cache-results.md) for the
accepted original-interface measurements and safe offline reopening evidence.
Loading and update-propagation limitations remain documented; the 1–2 second
aspiration was not achieved. Further caching redesign and performance tuning are
deferred at the user's requested stable completion point.

Raw Python's default user agent can receive Cloudflare Browser Integrity Check
1010; real Chrome and the truthful configured publication user agents succeed.
Do not disable zone security to accommodate an unconfigured diagnostic client.

A rollback now requires a new write boundary, a verified export of target changes
and reconciliation into the destination before restoring prior DNS and writers.
The retained pre-cutover source snapshot alone is insufficient after live writes.
