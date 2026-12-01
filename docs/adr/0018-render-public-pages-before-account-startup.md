# 0018 — Render public pages before account startup

## Status

Accepted November 30, 2026, for the user's request to fix and verify slow regular-browser production visits end to end. Deployment and measured acceptance are recorded separately; acceptance of this decision does not certify a latency target.

Release and measured acceptance: [public browsing/account startup results](../../memory/procedures/fairbanks-public-account-results.md).

## Context

ADR0016's prepared original interface bypassed sleeping services for anonymous requests. Ordinary cookies, including a retained sign-in session, selected the live origin instead. A client-side cookie check also reloaded prepared pages. Production API startup samples near a reported twenty-second visit averaged 14.4 seconds. Previous anonymous staging evidence did not cover this regular-browser path. See [the diagnosis](../../memory/procedures/fairbanks-production-load-diagnosis.md).

## Decision

On the two exact admitted native-publication hosts, serve currently eligible public HTML independently of cookies. Preserve preview, authorization headers, mutations, RSC, prefetch and private-route exclusions. Existing durable publication, withdrawal, revision and offline reopening barriers remain authoritative. Captures and offline document admission retain their stricter default contract.

Keep the original React interface mounted. After its initial paint, a memory-only account provider can use an exact-host session hint to request fresh identity, profile lifetime and property-scoped permissions. Hints grant no authority. Anonymous visitors do not initialize account services. Delayed or failed authentication leaves the public page usable. Account/fingerprint changes and expiration clear controls and pending command presentation; obsolete asynchronous responses cannot restore them.

Prepared pages retain their public read-only in-memory data provider. They never open an account IndexedDB, start account synchronization or replay pending edits. Links to editing and administration perform document navigation into the existing authenticated application. Inline delete/undo commands bind the expected actor and verify current identity and profile lifetime on the server; their prepared-page optimism is memory-only and actor-bound. Existing account offline workspaces retain their established ownership and replay checks.

Native prepared delete/undo use two dedicated same-origin JSON POST wrappers around those existing server-only mutation functions. This is an explicit transport exception to the server-action HTTP pattern: Next action responses can merge a live Flight layout after auth-cookie mutation and initialize an account workspace in the public document. Closed bounded command bodies, the exact native Origin/validated ingress Host, JSON-only variants and private/no-store responses keep these commands separate from rendering. There are no command retries or generic action dispatchers. Live documents retain their existing server actions. A document's initial trust mode is immutable: a later incompatible/live layout prop suppresses all patched children and offers a full-document reload, rather than promoting the public tree into an account provider.

Selecting an item first shows its public details. After fresh account verification, a lazy, credential-pinned RLS read restores that selected item's authorized history and photos in a separate memory-only detail overlay. The result is bound to actor, credential fingerprint, property, item and public revision; selection, account, scope, expiry or offline changes exclude it immediately, and late results cannot restore it. Authorized photo URLs belong only to that detail subtree, with no promotion into public aliases, snapshots, service-worker documents or account queues. Initial public page/map loading never awaits this read. An authenticated visitor must not permanently lose authorized history merely because the initial document is public.

Anonymous capture retains GET-only table reads. Its sole POST read is the existing audited `get_author_cards` RPC, with an exact path, closed bounded UUID argument body, unchanged anonymous credentials and closed result projection. A queried GET RPC would acquire a new write fence during capture and repeatedly invalidate the generation. Nonempty authored-update publication must be exercised in hosted acceptance; a dataset containing only deleted updates does not cover that branch.

A terminal public withdrawal can route an exact-host session-shaped HTML request to independent live authorization. It cannot override a pending publication, authorize protocol/media endpoints or revive an offline public copy. Live configuration access requires current view permission for the exact configured property and a valid profile; the service configuration read is bound to that same active, nondeleted organization/property, including the current default-property assertion. The existing caller-bound `offline_field_scope` read checks same-org membership and grants before live access or prepared mutation controls; reading it never opens an account workspace. Its expiration bounds the controls' lifetime. Item-limited and single-use grants retain their dedicated protected paths. Permission RPCs use the existing audited exact-path POST exemption. GET RPC query parameters would open the gateway's conservative publication fence and must not be substituted without a separate protocol change.

Deploy and verify on isolated B before production. Preserve current secrets, OAuth, storage, DNS, writer ownership and minimum-zero service settings. No paid warm instances or database plan changes are part of this fix.

## Consequences

Public content no longer waits for account/API/database startup in a regular browser. Account controls can appear later after verification, and the first protected operation can still pay a backend cold-start cost. This change does not reduce the original hero's download size or promise a particular mobile LCP, mutation publication time or private-page response time.

Verification must include real prepared React hydration with delayed authentication, valid/expired/harmless cookies, property and account transitions, map/edit navigation, delete/undo, withdrawal/private denial, safe offline reopening and actual hosted after-idle observations. Anonymous no-wake evidence and signed-in post-paint backend wake are separate acceptance facts.

Operational note: the source Supabase organization was subsequently downgraded to Free on November 29 at the user's request, after cutover verification. ADR0017's Pro retention was the historical cutover gate. Neon remains authoritative and the source remains frozen; DNS rollback alone is still unsafe after target writes.
