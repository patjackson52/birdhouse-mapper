# Fairbanks database staging import

Run from a trusted host with network access, a PostgreSQL client at least as new as the source server, and trusted TLS roots. The linked Supabase project metadata reports PG 17. On Patrick’s Mac, `/opt/homebrew/opt/libpq/bin` contains PG 18 clients. Put that directory first on PATH. Use a fresh, dedicated Neon **branch** and an empty database named `fairbanks_staging` on that branch. Creating roles affects every database on the branch.

Provide the session-mode source URL through `FAIRBANKS_SOURCE_URL` and the direct target URL through `FAIRBANKS_NEON_URL` using a local secret manager. The script pins the Fairbanks project reference, validates the target, and enforces TLS identity verification. An alternate CA bundle can be supplied via `MIGRATION_CA_FILE`. Keep both connection URLs out of command arguments, shell history and git.

1. Run `python3 scripts/migration/stage_database.py --inventory`. This opens only a read-only source transaction. Compare reported schemas against the intended scope. Account for any additional application schemas before running the import.
2. Run `python3 scripts/migration/stage_database.py`. The snapshot pins the app archive, identity UUID list, and verification hashes to one moment. Imports run inside one transaction. A failed restore or content check rolls it back. A successful run leaves an isolated, owner-only staging database. A subsequent rehearsal needs a fresh target.
3. Reconcile every table count, review RLS policies and function permissions, then verify runtime grants using actual anonymous, member, admin, and disallowed cross-organization requests. Never use the import owner for application traffic.

## Scope of this import

- Restores public tables including tenant memberships, role records, markers, GeoJSON, and metadata. Restores application functions, foreign keys, public-table triggers, indexes, sequences, and RLS policies carried in the public-schema dump. Compares a sorted digest of all rows in each public application table against the source snapshot. This detects differences in duplicate rows and equal-count changes.
- Installs pgcrypto and PostGIS in the source extension schemas when possible; on a source without PostGIS, enables it in the target extensions schema. A destination extension or restore error is a blocking failure. An unused added extension grants no geometry precision or coordinate transformation by itself.
- Restores the source GoTrue schema, original signup trigger and foreign keys, user UUIDs, ordinary bcrypt password hashes, provider identities and GoTrue migration-history rows. Account rows are transferred directly from the verified source to the isolated destination over a process pipe. The archive excludes all Auth table data. The script compares every retained identity field and independently checks the signup trigger and constraints. Active sessions, refresh tokens, one-time tokens, pending email/phone changes and previous session state are excluded or reset. Unknown populated auth tables (including MFA factors/SSO configuration), unrecognized columns, credential-bearing identity metadata, or encrypted/unsupported password formats block the import until mapped. Start GoTrue with fresh staging JWT/SMTP/OAuth secrets and test both existing-account sign-in and registration. Existing sessions must sign in again.
- Leaves storage object bytes, bucket policy enforcement, encryption keys, and external integrations on the source. For full independence, separately copy each public/private object, verify content and metadata, and reproduce authorization. Never flatten private assets into public Pages assets.
- Skips source ACLs, ownership, default privileges, publications, subscriptions and the storage schema. Roles in target are NOLOGIN. Function execution and public-schema access for PUBLIC are revoked before commit. Recreate only audited, source-equivalent privileges and restrict SECURITY DEFINER function ownership and search paths before attaching a runtime. PostgreSQL roles and external storage policy enforcement must both be verified.
- The database importer streams application and auth rows directly between database clients. It creates temporary DDL and aggregate verification files in a private directory and normally removes them on exit. Host/process termination may leave that directory behind. Handle it as sensitive. The import reflects its snapshot time; later source writes need reconciliation before cutover.

## Private file archive

Using Python 3.11+ and the same verified read-only source database URL, supply a server-side Fairbanks Storage key through `FAIRBANKS_STORAGE_KEY`. Run `python3 scripts/migration/archive_storage.py /private/new/fairbanks-archive`. The parent directory must already exist on a private encrypted volume. The new archive contains sensitive file content, keys, bucket settings, owner metadata and policy definitions. Only the source database and the fixed Fairbanks Storage HTTPS endpoint are contacted. Compare its object totals with the database inventory.

The exporter reads public and private objects, checks source size/version where available, computes SHA-256, rechecks the source listing and verifies all saved bytes. It refuses to overwrite an existing directory. Re-run `python3 scripts/migration/archive_storage.py /private/new/fairbanks-archive --verify` after copying the directory. A verified archive is a recoverable copy. Serving files through the new API still needs a private backend and authorization equivalent to the source policies.

After independently verifying the destination files, audit embedded Storage links with
`python3 scripts/migration/remap_public_media.py https://<staging-compat-service>.run.app`.
It reports counts for presentation fields including the Puck editor and knowledge
articles. Repeat with `--apply` to update matching public object URLs on the clone,
then repeat the audit and confirm all matched counts are zero. Existing signed
links require regeneration with the staging service. Exercise media with a cold
browser cache and inspect requests to discover links outside those fields.

## Staging service roles after import

Run `python3 scripts/migration/runtime_roles.py` with the same source and staging DSNs **before starting the compatibility services**. This separate transaction enables three dedicated service logins without passwords, restores application DML and function permissions from the source for the three API roles, and compares effective grants before committing. It transfers the GoTrue schema objects to its service account, creates the empty Storage schema under its separate service account and tests a real profile-provisioning insert inside a rolled-back savepoint. Set dedicated staging service passwords through a secure operator session and supply their DSNs through Secret Manager. Keep the importer/admin credential outside the application.

After the runtime grants bootstrap and **before allowing public gateway access**, run
`python3 scripts/migration/protect_property_drafts.py` with those same source and staging
connections. It preserves authenticated property-column privileges and grants anonymous
readers access only to source-readable columns outside the draft and page metadata fields.
The transaction tests the public projection and each restricted column with zero-row queries
as the anonymous role. The command can be rerun after permission changes.

Start the source-compatible GoTrue release with fresh JWT, OAuth, and mail settings. Set the REST authenticator DSN and Storage service DSN separately. Initialize the version-matched Storage service on the empty schema, then restore verified objects and policies. Keep staging access restricted since active application-level invite/anonymous-grant bearer tokens may also appear in the copied public schema. They are separate from GoTrue credentials.

Use `python3 -B -m unittest discover -s scripts/migration -p 'test_*.py'` for the offline fixtures. Live same-user login, OAuth callback, private file download, server-only service role access, tenant isolation, and new staged signup/update still need end-to-end verification.

### Restore the archived Storage objects

After the database import, runtime role bootstrap, and first startup of the staging Storage service, run the restore from Python 3.11+ with the project database connections, `FAIRBANKS_STAGING_STORAGE_URL` (the dedicated fairbanks-compat-staging Cloud Run HTTPS origin), and `FAIRBANKS_STAGING_STORAGE_KEY` (its staging service-role JWT). For an IAM-private gateway, supply a short-lived, matching-audience Google ID token as `FAIRBANKS_STORAGE_INVOKER_ID_TOKEN`. Keep credentials in the secret-injected environment. Run `python3 scripts/migration/restore_storage.py /private/new/fairbanks-archive` before allowing public traffic.

Restore compares archived Storage metadata to the live source and verifies all local SHA-256 hashes. The staging Storage schema must have empty buckets and objects, row-level security on both tables, and no existing storage policies. It creates the buckets privately and verifies a random per-import challenge over the HTTP gateway against the selected Neon database. Each upload disallows overwrite. Every object is downloaded through the authenticated staging endpoint and verified by SHA-256 and stable physical version. A final database transaction preserves object identity/owner/user metadata, bucket settings and visibility, and recreates the source Storage policies from its live catalog. The generated staging version remains associated with the new physical object. A successfully finalized restore removes its empty private challenge bucket through the Storage API. Retry the same archive after an interruption. Resolve conflicts on a fresh isolated destination instead of replacing existing content. After import, use the real browser, anonymous and scoped user flows to check private access and signed URLs.

## Approved production preparation

See [the production runbook](../../memory/procedures/fairbanks-production-cutover.md)
and ADR0017. The fresh production branch is separately bound to
`www.fairbankseagle.org`; the database retains the importer's isolated database
name. Do not reuse an experimental branch by switching its hostname.

The source validator also accepts the CLI's temporary `cli_login_postgres` login
for this exact Supabase project. Refresh it through the signed-in linked CLI,
retain its generated connection environment only in the private operator area,
and provide it through the same secret-injected source URL. Source psql sessions
explicitly assume `postgres` before opening read-only transactions; source
pg_dump passes `--role=postgres`. Download the Supabase root CA through its official
certificate download and combine it with trusted public roots for source and
Neon TLS verification. HTTP archive requests also require trusted Python roots
(e.g. `SSL_CERT_FILE` pointing to the system CA bundle). Never turn off verification.
