# 0012 — Stage Fairbanks on Pages, Cloud Run and Neon Postgres

## Status
Accepted for isolated staging. Production cutover requires a separate decision.

## Context
The domain printed on preserve signage must continue to serve the public map. The application also serves organization and property administrators, uses Next.js Server Actions and relies on PostgreSQL row policies and user identities. Static export would omit those paths.

## Decision
Use a separate Pages hostname that forwards requests to the full Next runtime on Cloud Run. Map that hostname to the imported Fairbanks tenant. Keep the application database on a dedicated PostgreSQL 17 Neon project with PostGIS available, preserving the existing JSONB geometry and indexes. Keep ordinary PostgreSQL dumps, independently verifiable object archives and versioned application migrations as the portability boundary. Stage compatible authentication, storage and REST services with isolated keys. Keep production as the system of record throughout staging.

## Consequences
A working Pages relay proves only the HTTP transport. Acceptance requires queries against the imported database, permission and sign-in tests, correct image access and writes confined to the clone. Compare data at the source snapshot used for import. Before any later cutover, reconcile changes made after the snapshot. Only one database may accept production writes during a switch or rollback. Staging email, OAuth redirects, billing integrations and scheduled tasks need isolated destinations before use.
