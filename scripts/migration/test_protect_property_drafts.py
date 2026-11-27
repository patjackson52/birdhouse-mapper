import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile
import unittest

import protect_property_drafts as drafts
from stage_database import query


class InputTest(unittest.TestCase):
    def test_missing_protected_column_stops_before_staging_changes(self):
        with self.assertRaisesRegex(ValueError, "three restricted"):
            drafts.hardening_sql([{'column_name': 'id', 'anon_read': True, 'member_read': True}])


@unittest.skipUnless(os.geteuid() != 0 and all(shutil.which(cmd) for cmd in ('postgres', 'psql')),
                     "needs unprivileged local Postgres server binaries")
class DatabaseTest(unittest.TestCase):
    def test_repeatable_projection_with_rollback_on_inherited_grant(self):
        # This cluster has no TCP listener and contains only the fixture below.
        with tempfile.TemporaryDirectory() as temp:
            data = str(Path(temp) / 'pg')
            env = {'PATH': os.environ['PATH'], 'LC_ALL': 'C', 'PGUSER': 'fixture',
                   'PGHOST': temp, 'PGDATABASE': 'postgres'}
            # A client-only libpq package can also install initdb on PATH.
            server_bin = Path(shutil.which('postgres')).resolve().parent
            def control(command, *args):
                subprocess.run([server_bin / command, *args], env=env, capture_output=True, check=True)
            control('initdb', '-D', data, '-A', 'trust', '-U', 'fixture', '--no-sync')
            control('pg_ctl', '-D', data, '-l', str(Path(temp) / 'postgres.log'), '-w',
                    '-o', f"-k {shlex.quote(temp)} -c listen_addresses=''", 'start')
            try:
                query(env, 'CREATE DATABASE fairbanks_staging;')
                env['PGDATABASE'] = 'fairbanks_staging'
                query(env, """
                    CREATE ROLE anon;
                    CREATE ROLE authenticated;
                    CREATE ROLE authenticator LOGIN;
                    CREATE TABLE public.properties (
                        id int, title text, puck_page_meta jsonb, puck_root_draft jsonb, puck_pages_draft jsonb);
                    ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
                    GRANT SELECT ON public.properties TO anon, authenticated;
                    GRANT SELECT (puck_pages_draft) ON public.properties TO anon;
                    """)
                inventory = json.loads(query(env, 'SELECT json_agg(c) FROM (' + drafts.COLUMN_ACCESS + ') c'))
                sql = drafts.hardening_sql(inventory)
                query(env, 'GRANT SELECT ON public.properties TO PUBLIC;')
                with self.assertRaises(subprocess.CalledProcessError):
                    query(env, sql)
                query(env, 'REVOKE SELECT ON public.properties FROM PUBLIC;')
                # A failed hardening must have rolled back its direct ACL edits.
                self.assertEqual(query(env, "SELECT has_table_privilege('anon','public.properties','SELECT')"), 't')
                for _ in range(2):
                    query(env, sql)
                    actual = json.loads(query(env, 'SELECT json_agg(c) FROM (' + drafts.COLUMN_ACCESS + ') c'))
                    self.assertEqual({c['column_name'] for c in actual if c['anon_read']}, {'id', 'title'})
                    self.assertTrue(all(c['member_read'] for c in actual))
            finally:
                control('pg_ctl', '-D', data, '-m', 'immediate', '-w', 'stop')
