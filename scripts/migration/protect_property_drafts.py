#!/usr/bin/env python3
"""Restrict anonymous property reads to the source's public-facing columns on staging."""
import json
import os
import re

from stage_database import connection, query, quote

PRIVATE_COLUMNS = ("puck_pages_draft", "puck_root_draft", "puck_page_meta")

COLUMN_ACCESS = """
SELECT a.attname::text AS column_name,
       has_column_privilege('anon', a.attrelid, a.attnum, 'SELECT') AS anon_read,
       has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT') AS member_read
FROM pg_attribute a
WHERE a.attrelid = 'public.properties'::regclass AND a.attnum > 0 AND NOT a.attisdropped
"""


def hardening_sql(source_columns):
    if not source_columns or any(not re.fullmatch(r'[a-z_][a-z_0-9]*', c['column_name'])
                                 for c in source_columns):
        raise ValueError("Unexpected property column inventory.")
    names = {c['column_name'] for c in source_columns}
    if len(names) != len(source_columns) or not set(PRIVATE_COLUMNS) <= names:
        raise ValueError("Expected the three restricted properties columns.")
    public = [c['column_name'] for c in source_columns
              if c['anon_read'] and c['column_name'] not in PRIVATE_COLUMNS]
    if not public:
        raise ValueError("Source has no public projection.")
    columns = ', '.join(quote(name) for name in public)
    private = ', '.join(quote(name) for name in PRIVATE_COLUMNS)
    expected = ',\n'.join(
        "('%s',%s,%s)" % (c['column_name'], str(c['column_name'] in public).lower(),
                           str(c['member_read']).lower()) for c in source_columns)
    denied_checks = '\n'.join(f"""
 BEGIN
  PERFORM {quote(name)} FROM public.properties LIMIT 0;
  RAISE EXCEPTION 'Anonymous private-column projection unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;""" for name in PRIVATE_COLUMNS)
    return f"""
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('fairbanks-initial-import'));
SET LOCAL search_path = pg_catalog;
DO $$ BEGIN
 IF current_database() <> 'fairbanks_staging'
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticator' AND rolcanlogin)
 OR NOT EXISTS (SELECT FROM pg_class WHERE oid='public.properties'::regclass AND relrowsecurity)
 THEN RAISE EXCEPTION 'Expected an imported, role-configured staging database'; END IF;
END $$;
REVOKE SELECT ON TABLE public.properties FROM anon;
REVOKE SELECT ({private}) ON TABLE public.properties FROM anon;
GRANT SELECT ({columns}) ON TABLE public.properties TO anon;

DO $$ BEGIN
 IF has_table_privilege('anon', 'public.properties', 'SELECT') OR EXISTS (
  WITH expected(column_name,anon_read,member_read) AS (VALUES {expected}),
       actual AS ({COLUMN_ACCESS})
  SELECT FROM expected FULL JOIN actual USING (column_name)
  WHERE expected.anon_read IS DISTINCT FROM actual.anon_read
     OR expected.member_read IS DISTINCT FROM actual.member_read)
 THEN RAISE EXCEPTION 'Effective property permissions differ from the approved projection'; END IF;
END $$;

SET LOCAL ROLE anon;
SELECT {columns} FROM public.properties LIMIT 0;
DO $$ BEGIN {denied_checks}
END $$;
RESET ROLE;
COMMIT;
"""


def protect(source, target):
    metadata = query(source, 'BEGIN READ ONLY; SELECT json_agg(c ORDER BY column_name) FROM ('
                     + COLUMN_ACCESS + ') c;')
    query(target, hardening_sql(json.loads(metadata)))


if __name__ == '__main__':
    protect(connection(os.environ['FAIRBANKS_SOURCE_URL'], True),
            connection(os.environ['FAIRBANKS_NEON_URL'], False))
    print("Staging anonymous property projection and authenticated column privileges verified.")
