# Fairbanks production homepage load diagnosis

Observed November 30, 2026, Pacific time. Status at diagnosis: recommendation;
no application, routing, instance-count or database configuration had been changed.
The user reported an approximately 20-second homepage visit in a regular browser.

## Cause and evidence

The prepared original public interface only admits narrowly qualified anonymous
requests. `src/lib/public-cache/document.ts` rejects any Cookie header except
the exact string `setup_done=true`. A harmless unrelated cookie therefore sends
the homepage through the live Next origin, just as a session cookie does.
`src/lib/public-cache/client.tsx` also reloads a prepared page when a Supabase
sign-in cookie exists. Changing the server gate alone would cause reloads rather
than deliver a supported signed-in public browsing experience.

Cookie-free requests can use Cloudflare's prepared document and prepared media.
Live requests use Next middleware tenant resolution, live access/authentication,
configuration reads and the compatibility API. The API's gateway depends on
the Auth, REST and Storage containers. Both production Cloud Run services have
minimum instances zero, and Neon can suspend.

Read-only production observations:

| Observation | Result |
| --- | --- |
| Cookie-free HTML GET `/`, Seattle edge | 200, native prepared revision 2; first byte 0.386s, complete response 0.431s |
| Same HTML GET with harmless `audit_marker=1` | 200, live origin, no prepared witness; first byte 1.194s |
| Repeat of that live variant | First byte 0.911s |
| Exact setup marker alone | Native prepared response; first byte 0.746s |
| Regular Chrome profile | Signed-in administrator navigation; no native document marker; public images use the compatibility API |
| Cloud Run startup metric, interval ending 9:15 p.m. PST | API: 2 startup samples, mean 14.402s; Next web: 1 sample, 0.793s |
| Neon control-plane operation | Compute resumed 9:14:24–9:14:26 p.m. PST after suspension at 9:07:16 p.m. |
| Prepared publication diagnostics | Revision installed, no pending publication, no queued jobs and zero current recovery failures |

The provider startup interval is close to the report and supports the cold live
path as the main explanation. It is not a captured trace of the user's exact
navigation. Startup and database resume may overlap; do not add these numbers
as independent delays. Our HTTP comparisons ran after the providers were already
active and are not fresh independent cold trials or browser LCP measurements.

The public hero is also a 567,927-byte JPEG on both paths. The prepared alias
uses the website origin; the live variant uses API Storage. Warm direct transfers
took 0.736s and 0.951s, respectively, on this Mac/network. This is a secondary
mobile download cost, not an attribution of the full reported 20 seconds.

## Acceptance gap

The earlier natural-idle proof in `fairbanks-native-cache-results.md` concerns
anonymous public reads on isolated B. Production functional acceptance confirmed
login, editing and files, but did not establish an idle-to-first-paint bound for
regular signed-in visits. Neither evidence supports a promise that every visitor
avoids Cloud Run and database startup. Mobile landing media also had a previously
documented regression. The earlier broad loading reassurance is superseded by
these boundaries.

## Recommended fix

Make public home/map content independent of account initialization while retaining
the original interface. Serve the prepared, currently eligible public content
and public media for public browsing. Load account navigation, edit permissions
and account-specific state separately through authenticated live checks. Keep
administration, edits, private files and protected properties on their authorized
live paths. A public snapshot never becomes authority for an account queue.

This requires coordinated changes to document admission, the client's forced
reload/account transition behavior, and account/offline ownership. Explicitly
distinguish harmless cookies from authentication state; simply removing the
Cookie rejection is insufficient. Preserve publication withdrawal and offline
account isolation checks. Any adopted change to that trust boundary needs the
repository's ADR and review process before deployment.

One warm API instance is an optional paid mitigation for live-path startup. It
does not establish fast public browsing for every path, eliminate database resume,
or remove the public hero transfer cost. No minimum-instance change was made.
See [Cloud Run minimum-instance billing](https://docs.cloud.google.com/run/docs/configuring/min-instances#billing).

Verify the fix after natural idle using a fresh browser, the setup marker, an
unrelated cookie, a valid session and an expired session. Measure document first
byte and actual visible page/map readiness separately; corroborate whether public
reads start the backend. Preserve original mobile layout, account controls,
editing, withdrawal, private-file denial and account-bound offline behavior.

Raw captures and metadata remain on the encrypted operator volume. No cookies,
tokens, private rows, object names or connection strings are recorded here.

Implementation decision: [ADR0018](../../docs/adr/0018-render-public-pages-before-account-startup.md).
Implementation and production rollout are recorded in
[public browsing/account startup acceptance](fairbanks-public-account-results.md).
That report records completed functional checks and separates warm observations
from the passed provider-backed idle check, including remaining account/mobile
latency limits.
