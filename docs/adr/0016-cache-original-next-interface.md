# 0016 — Cache the original Next interface and its public read data

## Status

Accepted for the isolated B staging experiment. Original-interface preparation,
publication, mobile/desktop interaction, safe offline reopening and natural-idle
public reads are deployed and verified. See
[memory/procedures/fairbanks-native-cache-results.md](../../memory/procedures/fairbanks-native-cache-results.md)
for measured limitations: mobile landing revisits regress and confirmed edit
visibility is about22seconds, so the1–2second target is not accepted. Further
caching redesign is deferred. Production promotion remains a separate gated step.
Replaces the reduced public renderer on B.

## Context

The user requires version B to look and behave like production. The previous
prepared HTML/Leaflet renderer is a separate interface and fails that requirement.
Its measured loading times cannot establish full-interface readiness.

Code inspection also shows why caching HTML alone is insufficient: HomeMapView
loads data after hydration; RootLayout supplies configuration/auth state;
Next navigation uses varying RSC requests; the map uses public read Server
Actions for geometry. The interface supports custom maps, and the real
configuration has disabled legend/list controls, three published pages and
KnowledgeEmbed. The pinned default property's current custom map is null.
Native item details also load maintenance projects/assignments beyond the
original nine-table capture plan. Anonymous RLS
allows17 photo rows and0 update rows in the retained clone; copying an owner's
complete detail dataset into a shared cache would violate that boundary.

The existing transactional publisher captures only dependencies of the reduced
view. It must capture updates/photos/custom fields/knowledge and their dependent
changes before a full public read cache can claim update consistency.

## Decision

Keep Next14 and the original React components/CSS. Prepare genuine anonymous
Next documents from one revision's explicitly public configuration/data. Publish
the document, public data and required build assets as one complete generation
behind the durable monotonic pointer. Retain independently versioned large layers
and public media. A prepared document is a normal hydrated application, not a
screenshot, flattened export or second map implementation.

Use a narrow public read provider to feed the original map/detail/list/knowledge
components from prepared data. Shared data is captured with anonymous RLS and
explicit columns, without cookies, grant tokens or service-role responses.
Private/account queues remain separate. Authenticated and stateful requests,
mutations, refresh, drafts, private files and RSC variants use the original live
application with fresh authorization. Never cache a general Server Action or an
arbitrary origin response merely because its URL looks public.

The implemented adapter is read-only and does not seed account IndexedDB or
permission stores. Maintenance and public knowledge are part of the read model;
the nine-table map plan alone is insufficient. Prepared navigation uses ordinary
document links to keep cached Next documents separate from live RSC responses.
Public configuration changes select the original home/about/Puck components and
theme. Public offline documents and rasters use a revision floor and a shared
Web Lock. Pending/withdrawal barriers invalidate older in-flight checks across tabs;
negative document/media witnesses close reopening until a fresh current check.
Optional cache cleanup discards bytes while preserving the monotonic guard.
Anonymous live B variants also enforce current whole-view eligibility, including
neutral configuration in the shared authentication layout. Initial freshness checking does not alter the original visible layout.

Capture a complete generation before advancing the pointer. Check the database
revision and outstanding writers after rendering; discard a generation crossed
by another commit and rebuild the newest state. Keep durable retry/receipts and
once-only business writes. Visibility withdrawal fails closed; cached private
authority is never inferred from availability failures. Old clients validate the
current pointer and apply current public data; build-incompatible clients need a
controlled navigation without losing account-bound pending work.

Measure initial generation, warm regeneration, cold regeneration, publication
delay and client-visible delay separately. The previous lightweight1–2s result
is not a promise for complete Next document rebuilding. Require visual and
interaction parity on desktop/mobile, including the bottom sheet, layer/custom
map controls, navigation, knowledge, files and authenticated workflows.

## Alternatives considered

- Cosmetic changes to the reduced renderer keep duplicate behavior and are
  rejected as a substitute for the original interface.
- An ordinary TTL/CDN HTML cache does not make post-hydration map reads available
  while the backend sleeps, nor ensure publication/withdrawal consistency.
- Next's Full Route Cache/ISR is relevant, but this app's cookies, headers,
  middleware and client data reads require explicit public/private separation.
- Moving the whole framework to another runtime adds unrelated compatibility
  work. Current OpenNext no longer supports Next14; changing framework/runtime
  is not required to prove caching of this existing application.

## Consequences

Feasible in principle for infrequent writes, with additional publication work
and a larger public-data/privacy contract. Full functionality still includes
backend-dependent authorized operations; a shared cache cannot grant live write
authority or eliminate every cold authorized request. A first edit after idle
can incur backend wake plus rendering before other clients receive publication.
The actual durations and operating cost remain unproven until measured.

Primary references, checked November28,2026:
[Next14 caching](https://nextjs.org/docs/14/app/building-your-application/caching),
[OpenNext supported versions](https://opennext.js.org/cloudflare),
[Cloudflare Workers best practices](https://developers.cloudflare.com/workers/best-practices/).
