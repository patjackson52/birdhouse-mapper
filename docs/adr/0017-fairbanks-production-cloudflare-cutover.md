# 0017 — Move Fairbanks production to the verified Cloudflare deployment

## Status

Accepted November 28, 2026, by the user's explicit authorization to merge, publish,
move website DNS, and remove Vercel's paid plan after verifying it is unnecessary.
Deployment and DNS verification remain operational gates; acceptance does not
assert that the cutover has happened.

## Context

ADR0012 authorized staging. The original Next interface, mobile map sheet,
authenticated workflows, and safe offline reopening were subsequently restored
and tested in ADR0016. The user accepted the stable checkpoint and deferred
further cache redesign. PR340 is merged on main at `dbf57e0e`.

## Decision

Promote the verified architecture with fresh production data, distinct runtime
credentials, a separate Neon branch, private GCS object storage, and separate
Cloudflare Worker/Durable Object/R2 resources. Keep the original Next interface
and publication protocol. Canonical hosting is `https://www.fairbankseagle.org`;
the apex redirects read requests. Production cache/offline behavior requires an
explicit public build flag and exact host/API bindings. Existing Vercel builds
retain their established authentication and offline behavior.

Reconcile and establish one authoritative writer before moving traffic. Retain
Supabase Pro and the recoverable source. Move only website DNS records after a
private DNS backup, runtime checks, real email setup, and OAuth configuration.
Verify the actual domain before removing Vercel's paid plan. Audit the whole
Vercel team for other dependencies first. Registrar transfer is unnecessary for
this hosting move because authoritative DNS already uses Cloudflare.

## Consequences

Production preparation is separate from staging and does not promote test
records or staging mail. Existing sessions must sign in again. Rollback after
new production writes requires reconciliation before re-enabling the source;
DNS rollback alone is insufficient. The known loading and publication limits
remain accepted; this deployment adds no new caching strategy.
