# Update-cache branch deployment

This worktree now targets only `fairbanks-cache-20261128` and the separate `fairbanks-eagle-update-cache` Worker/`fairbanks-cache` Node services. The retained deployment below is historical context. See [the current progress and acceptance report](../../memory/procedures/fairbanks-update-driven-cache.md) and [ADR0015](../../docs/adr/0015-update-driven-public-publication-with-durable-property-versions.md).

Initial bootstrap is performed before activating `update_publication.sql`. Rotate login roles through Neon's managed role API; the installer never embeds a password in SQL. Apply the existing closed projection/site/offline scope first, provision new resources/credentials with no old-resource substitutions, then deploy the durable Worker and activate the transactional guard/outbox on the independently verified new branch. An authenticated `POST /_edge/publish` creates a durable initial job; reads never initialize publication. Wait for its receipt/current pointer before browser verification.

After activation, every SQL/import/admin writer must use `scripts/migration/publication_write.py`. Supply0600 operator/credential/SQL or command-array files on the mounted encrypted volume. The wrapper independently resolves the new Neon branch and endpoint, acknowledges a durable intent, renews only while its single command runs, never retries the business command, and waits separately for public publication. Existing table writers are captured by final AFTER ROW triggers. Unwrapped public-affecting DML and TRUNCATE reject. Do not disable triggers or introduce unregistered privileged writers. The installer also refuses live `--apply` before changing anything unless its nonce is acknowledged through that wrapper.

```sh
python3 scripts/migration/publication_write.py \
  --operator /Volumes/FairbanksMigration/update-cache/operator.json \
  --credentials /Volumes/FairbanksMigration/update-cache/credentials.json \
  --sql-file /Volumes/FairbanksMigration/update-cache/operator-change.sql
```

`--command-json` instead accepts an encrypted JSON argument array for an existing import/administrative command (no shell evaluation). Source credentials remain inherited process environment/private files. All child output and failure diagnostics stay encrypted. A nonzero command or delayed-publication result is explicit; reconcile its saved opaque ticket without replaying the business write. Never run the destructive E2E development bootstrap against imported data.

The Worker config defaults `PUBLICATION_TESTS_ENABLED=false`. Temporary authenticated single-use failure injection and exact local-cache eviction controls are allowed only during isolated hosted tests and must be disabled again before acceptance. They cannot publish arbitrary supplied data or perform business writes. The final configuration removes the now-unused baseline D1 binding/resource. Keep both completed staging environments, DNS and Supabase Pro intact.

---

# Isolated publication configuration

Use this directory only with the dedicated performance branch and experimental services. The original migration checkout and deployed services remain separate. The complete Next application remains a Node deployment; this is not a static export.

## Database

`publication.sql` expects three separate roles: non-login `edge_publisher` (non-owner, NOBYPASSRLS, scoped column/policy grants), execute-only Worker login `edge_reader`, and encoder login `edge_encoder`. Only the encoder can resolve a permitted opaque image ID to its original object reference. The Worker can execute the fixed snapshot and boolean QR lookup. No publication role has business-table write grants.

`install.py` independently resolves the named performance branch through the Neon management CLI and compares its endpoint with the private connection configuration before using libpq. It refuses the original imported/root branch IDs and requires 0600 inputs on the mounted encrypted volume. Use a quiescent installation window and the write fence when upgrading a live projection.

The encrypted operator JSON has these keys (provide actual identifiers privately): `project`, `branchName`, `branch`, `ownerDsn`, `publicHost`, `orgId`, `mediaHosts`. Role credentials use keys `edge_reader` and `edge_encoder` in a separate encrypted JSON file. The source-domain mapping is the active mapping copied into the clone; no DNS operation is involved.

```sh
python3 deploy/public-bootstrap/install.py --operator /Volumes/FairbanksMigration/performance/operator.json
```

For initial role/policy installation, add `--apply --credentials <encrypted-json-path>`. Configure the trusted CA with `MIGRATION_CA_FILE` and put libpq and authenticated `neonctl` on PATH. Credentials enter only child memory/stdin, never arguments or printed SQL. Errors are retained only beside the encrypted operator file.

After cloning, rewrite live presentation references to the isolated Storage API with `scripts/migration/remap_public_media.py --from-staging`; supply the independently verified performance branch connection through the child environment. This mode requires the explicit performance site binding and refuses the original similarly named staging database. Audit all string columns afterward. Do not rewrite historical source data or use either original database as a destination.

## Edge

Installation also applies `offline_scope.sql`. Its non-login, non-owner, NOBYPASSRLS reader has caller-bound policies and returns only same-tenant effective offline actions/deadlines through `offline_field_scope(uuid)` and approved metadata through `offline_field_properties()`. The endpoint still reads item data under the actual authenticated session's RLS. Item-restricted/single-use grants and roles without item view cannot create a whole-property saved projection. No synchronized database row shape changes. See [ADR0014](../../docs/adr/0014-account-bound-offline-reopening.md) for the static service-worker shell, per-account IndexedDB version5, token binding, bounded lifetime and pending-work recovery.

Follow `deploy/public-edge/README.md`, use its exact-host Wrangler configuration, initialize D1 from `schema.sql`, and supply the four Worker secrets from protected storage. Keep `WRANGLER_WRITE_LOGS=false`, `WRANGLER_SEND_METRICS=false` and CI mode enabled. Never publish a private local configuration or verbose request trace.

The projection contains published text, scoped minimal marker fields, validated icon fields and opaque media IDs. An optional empty Hero title is resolved to the first actually rendered published H1, including supported rich-text HTML/Markdown and nested sections/columns. The measured heading was compared with the live site only in browser memory. Draft/meta fields are never selected.

The snapshot materializes media eligibility once per SQL statement. A private canonical-reference lookup feeds hero/logo and nested component helpers; the public manifest still includes every eligible opaque ID. Host allowlisting and canonical public-object parsing apply to each reference. The lookup contains internal object references only inside SQL and is never stored in D1 or returned to the Worker. All RLS, ownership/moderation rules, fences and lease deadlines remain in force. The legacy one-argument private helper overloads remain compatible; the public snapshot uses the two-argument overloads.

Gateway publication writes acquire a nonce fence before forwarding. They release it after complete upstream receipt; both transitions change the D1 epoch. A source refresh cannot install during an overlapping write or beyond its 45-second lease. Unknown outcomes remain closed until exact-request reconciliation. Do not indiscriminately clear pending writers.

The exact `POST /rest/v1/rpc/log_scan` analytics operation is exempt from fencing because it changes only its counter and scan table. Installation fingerprints the audited function body and refuses silent changes. No other RPC exemption is implied. Only a real eligible QR GET submits one scan; HEAD does not. Keep the analytics request non-retried because it is not idempotent.

## Authenticated services and imagery

The experimental Cloud Run configurations use the pinned images recorded in the performance report, the separate `fairbanks-perf-api`, `fairbanks-perf-web` and `fairbanks-perf-files` identities, private GCS object copies, distinct JWT/PG/HMAC/origin/fence secrets and shared numeric-version references to existing staging SMTP/Google/CA secrets. Both services use request billing, minimum zero and maximum two; startup CPU boost is enabled. The web container has1CPU/1GiB; the API has four1CPU/512MiB containers.

Export actual service configurations through the management CLI into the encrypted volume when reproducing the current deployment. They contain numeric Secret Manager references and the private scoped property identifier; do not commit the raw export. Rebuild Next with only the *public* isolated API URL/anonymous key, public site URL and public Google client ID as build inputs. Private secrets remain runtime references. `check-public-backend.mjs` rejects a source/production build target.

`render_services.py` reproducibly converts the original `source-api-config.json` and `source-web-config.json` staging exports into separate experimental manifests. Its encrypted operator directory also contains `cloudflare.json` (`host`), `images.json` (pinned `api`/`web` experimental repository digests) and `inventory.json` (`property.id`). Inputs must be0600 files on the mounted encrypted volume. The renderer preserves container dependencies, CPU/memory and numeric shared secret versions, substitutes dedicated identities/secret names/origins/storage, and enforces min0/max2/request billing/startup boost. It performs no provider operation and prints no configuration values.

```sh
python3 deploy/public-bootstrap/render_services.py \
  --operator-dir /Volumes/FairbanksMigration/performance \
  --output-dir /Volumes/FairbanksMigration/performance/rendered
```

Review the encrypted manifests and use `gcloud run services replace <encrypted-manifest> --project birdhouse-mapper --region us-east1` only for the intended experimental service. Install its narrowly scoped secret/bucket IAM grants and workload-log exclusions first. Do not replace a retained service during a provider cold observation window.

Before any workload deployment, install the exact service-name logging exclusion for request/stdout/stderr records; preserve lifecycle/system telemetry. Keep Auth SQL/audit output disabled, REST query logging disabled and Storage tracing/logging silent. The new private object bucket must enforce uniform access and public-access prevention. Never grant the experimental runtime access to the original object bucket.

`/api/public-readiness` is anonymous, scoped and read-only. The Worker hides it from direct browser callers and uses it only for bounded visible intent. `/api/public-media` requires the internal publisher secret and guarded origin. It resolves eligible metadata under the separate encoder role, limits source bytes/pixels, orients and re-encodes without metadata, and caps each public WebP at96KiB. Missing/new images fail safely until encoding succeeds; a failed conversion can require an explicit retry. Image writes are accepted only for a currently authorized manifest ID. Previous R2 objects do not remain publicly reachable after their manifest membership disappears.

Google login uses the existing separate staging OAuth client, with the user-approved experimental JavaScript origin and compatibility API callback added alongside its original staging URLs. Never replace or delete the production client. The SMTP destination remains the existing captured staging inbox.

## Evidence and cleanup

Use the independent browser/provider protocol in `scripts/performance/README.md`; the source Supabase-backed site receives anonymous landing/map reads only. No experiment measurements may run during mutation or provider quiet-window tests. A pure edge trial can keep both Cloud Run services at zero while resuming only Neon; each independent cold trial still needs a new proven database suspension and start operation.

The reviewer fixture manifest and exact cleanup entry points are private. After all benchmarks and the naturally expired-session first-navigation test, remove only those principals, marker/QR/scan rows and the recorded test OAuth session. Preserve original users, identities and business records. Remove obsolete *experimental* zero-traffic revisions/images, retaining the selected deployment. Close all clients and corroborate natural zero/suspension again. Record aggregate results, costs and limitations in `memory/procedures/fairbanks-public-performance.md`.
