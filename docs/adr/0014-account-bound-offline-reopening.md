# 0014 — Account-bound offline reopening

## Status
Accepted for the isolated performance experiment, 2026-11-27. The user explicitly requested safe offline reopening.

## Context
The previous broad service-worker document cache could retain authenticated HTML, drafts and account-specific responses under a shared URL. Removing it protected privacy but prevented a new browser process from reopening saved field work offline. A replacement must preserve queued changes without assigning one account's work to another account after sign-in changes.

## Decision
Serve a code-owned, tenant-neutral workspace shell and immutable JavaScript/CSS. The service worker validates asset status, MIME, same-origin hash paths and cache headers before atomically installing a complete bundle. It generates the shell from shared source; it never stores server-rendered page HTML. A network exception on an explicit field-document route can use that shell. HTTP denials, redirects, auth/admin/API/RSC/prefetch/preview/QR and file routes cannot use it. Cached public viewport tiles remain available; private images are not cached.

On the exact experimental origin, Dexie uses separate databases for each verified account and an explicitly anonymous namespace. Version 5 adds queue actor IDs, a private capability projection and persistent authority epochs; existing synchronized row shapes stay unchanged. The old shared database is preserved without copying or inferring ownership of its rows, queues or photo blobs. Recovery of unidentified legacy work requires an explicit future ownership review.

The authenticated, no-store capability endpoint uses ordinary caller RLS for item/type reads. A caller-bound function owned by a non-login, non-owner, NOBYPASSRLS reader returns only effective same-tenant actions, a deadline and approved property metadata, avoiding broader disclosure of membership/role records or draft-bearing property columns. Legacy table policies omit metadata for property-only members even when item RLS permits their items; the metadata helper repairs that narrow gap without widening authenticated table SELECT. Existing permission checks must also allow view/edits. Role precedence remains property override, organization inheritance, then same-organization temporary grants. Item-restricted and single-use grants cannot create a whole-property offline capability. Projection limits fail closed.

Saved capabilities bind the verified subject, site and SHA-256 of the current access token. The cookie alone never grants access. Offline continuation can outlive the token's network expiry, for at most seven days and no later than a known temporary profile/grant expiry. An online refresh/denial, logout or changed token invalidates the saved authority. Persistent epochs prevent an older successful request from overwriting a newer revocation. Disconnected clients cannot discover remote changes until reconnecting.

Canonical full-app sync captures and verifies one credential rather than using the SDK's mutable account session. Database/queue actor and current identity must match; token/profile lifetime is checked between writes. Scoped mutations retain organization/property predicates, zero-row denials remain queued, and failed work stops FIFO replay. Browser Web Locks serialize claims across tabs and recover interrupted claims. Unsupported lock implementations retain work without automatic replay. Pending edits and photo blobs survive newer inbound rows and RLS denial. Retry-stable inserts/photo identities reconcile a lost acknowledgement only against identical RLS-visible values/bytes; no object is overwritten. Photo replay verifies attachment rights and the parent write before uploading bytes.

## Consequences
Fresh offline reopening supports saved map/list/property switching and existing item name/status/coordinate edits. It does not recreate the full online administration interface or offer new-item, custom-field, file or account management flows. Already-open full-app forms retain their existing workflow. Reconnecting uses the full application and actual RLS to reconcile the account's queue.

Account projections remain private IndexedDB data on the device, never shared CacheStorage HTML or a public bootstrap. Logout closes access and clears capability authority while preserving attributable pending work. Browser storage eviction can still remove offline data. This experiment does not change production or migration-host cache/identity behavior.

Validation includes fake IndexedDB account/CAS/FIFO/claim tests, fixed-token client tests, real service-worker process restart tests, and independent deployed two-user acceptance. The final performance report records the exact deployed revisions and results; local tests alone do not establish hosted acceptance.
