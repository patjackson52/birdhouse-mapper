# 0013 — Demand-driven public entry with a revocable publication lease

## Status

Accepted for the isolated performance experiment; no production cutover.

## Context

The migration already preserves session refresh and bounded parallel offline synchronization. A cold public visit still starts the Next service, four compatibility containers and PostgreSQL before downloading the client and initializing its offline tables. Warm application performance and infrastructure startup require separate measurements.

## Decision

Keep the complete Next application and compatibility services at minimum zero. Add an isolated Cloudflare Worker, static hashed Leaflet assets, D1 authorization state and private R2 image storage. A dedicated Neon branch separates all experimental writes, sessions, API credentials and files from the migration environment.

The Worker queries one fixed, published-only PostgreSQL projection using the Neon HTTP driver. Its execute-only login cannot read application tables or resolve object paths. A non-login, non-owner NOBYPASSRLS function owner has explicit scoped column grants and RLS policies. An independent encoder login resolves currently eligible image references; Next's existing Sharp dependency re-encodes bounded images without source metadata. Only opaque identifiers enter D1 and browser URLs.

Each public projection has a hard 45-second lease anchored before its database read. D1 decisions use its primary, with no stale-on-error responses. Gateway REST, RPC and Storage writes acquire unique persistent fences before forwarding and settle only after upstream completion. Both transitions invalidate publication state. A refresh can install only with an unchanged epoch and no pending writers. Uncertain writes remain unavailable pending operator reconciliation. Uncoordinated SQL edits are covered by the hard lease. Published data and revocable images use no-store; immutable code and verified hashed Next assets may cache.

Public bootstrap data never enters the authoritative offline database. The full application retains rich details, layers, administrative actions, auth and offline reconciliation on the same browser origin. Visible navigation intent may issue one bounded readiness request, deduplicated across visitors. Readiness performs an anonymous scoped database read and creates no session or business record. There are no scheduled warming requests.

## Consequences

The public map avoids the Next/REST/Auth/Storage startup chain. Full application navigation may still expose a wake delay. An expired publication requires a database read even if the full application remains asleep. Database unavailability fails closed: a safe neutral fallback, if shown, cannot be reported as the actual published landing or ready map. Existing downloaded/offline copies cannot be remotely erased; new online publication and media responses enforce the lease and fence.

The renderer supports a deliberately closed published component subset; the complete published presentation remains available in Next. Legacy landing assets lack durable tenant provenance, so the projection requires an exact rendered published reference, a public bucket and an active owner in the scoped organization. Vault images require public/approved metadata and the property exclusion check. Unsupported or unauthorized imagery is omitted.

The experiment introduces no paid subscription or fixed compute allocation. Report actual secret versions, images and storage separately from shared free allowances. Its performance report must distinguish warm samples from provider-verified natural suspension and must not infer tail percentiles from three cold trials.
