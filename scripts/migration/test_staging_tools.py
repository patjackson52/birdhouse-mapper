import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import archive_storage
import stage_database


class ConnectionTest(unittest.TestCase):
    def test_temporary_cli_source_login_uses_explicit_role_and_keeps_read_only(self):
        ref = stage_database.REF
        env = stage_database.connection(
            f"postgresql://cli_login_postgres.{ref}@aws-0-us-east-1.pooler.supabase.com/postgres", True)
        self.assertEqual(stage_database.source_role_sql(env), "SET ROLE postgres;\n")
        with patch.object(stage_database.subprocess, "run") as run:
            stage_database.query(env, "BEGIN READ ONLY; SELECT 1;")
            self.assertTrue(run.call_args.kwargs["input"].startswith(
                "SET ROLE postgres;\nSET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;"))
            stage_database.run(["pg_dump", "--schema-only"], env)
            self.assertIn("--role=postgres", run.call_args.args[0])
        with self.assertRaises(ValueError):
            stage_database.connection("postgresql://cli_login_postgres.other@aws-0-us-east-1.pooler.supabase.com/postgres", True)

    def test_source_project_is_pinned_and_read_only(self):
        ref = stage_database.REF
        for url in (f"postgresql://postgres@db.{ref}.supabase.co/postgres",
                    f"postgresql://postgres.{ref}@aws-0-us-east-1.pooler.supabase.com:5432/postgres"):
            env = stage_database.connection(url, True)
            self.assertIn("default_transaction_read_only=on", env["PGOPTIONS"])
            self.assertEqual(env["PGSSLMODE"], "verify-full")
        for url in ("postgresql://postgres@db.other.supabase.co/postgres",
                    f"postgresql://postgres.{ref}@aws.example.com/postgres",
                    f"postgresql://postgres.{ref}@aws-0-us-east-1.pooler.supabase.com:6543/postgres"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                stage_database.connection(url, True)

    def test_destination_must_be_direct_and_dedicated(self):
        host = "ep-sample.us-west-2.aws.neon.tech"
        url = f"postgresql://test@{host}/fairbanks_staging"
        self.assertEqual(stage_database.connection(url, False)["PGHOST"], host)
        for bad in (url.replace("fairbanks_staging", "neondb"),
                    url.replace("ep-sample.", "ep-sample-pooler."),
                    url.replace(host, host + ".example.com")):
            with self.assertRaises(ValueError):
                stage_database.connection(bad, False)


    @unittest.skipUnless(os.environ.get("FAIRBANKS_NEON_URL"), "requires the isolated Neon staging database")
    def test_only_exact_provider_default_acls_pass_import_guard(self):
        target = stage_database.connection(os.environ["FAIRBANKS_NEON_URL"], False)
        sql = """
        BEGIN READ ONLY;
        WITH samples(obj, acl, owner_name, ns, allowed) AS (VALUES
          ('S', '{neon_superuser=r*w*U*/cloud_admin}', 'cloud_admin', 'public', true),
          ('r', '{neon_superuser=a*r*w*d*D*m*/cloud_admin}', 'cloud_admin', 'public', true),
          ('S', '{neon_superuser=r*w*U*/cloud_admin,=U/cloud_admin}', 'cloud_admin', 'public', false),
          ('S', '{neon_superuser=r*w*U*/cloud_admin}', 'cloud_admin', 'pg_catalog', false),
          ('S', '{neon_superuser=r*w*U*/cloud_admin}', current_user, 'public', false),
          ('S', '{neon_superuser=r*w*U*/cloud_admin}', 'cloud_admin', NULL, false),
          ('S', '{neon_superuser=rwU/cloud_admin}', 'cloud_admin', 'public', false))
        SELECT bool_and(allowed = matches) FROM samples s CROSS JOIN LATERAL (
          WITH pg_default_acl AS (
            SELECT s.obj AS defaclobjtype, s.acl AS defaclacl,
              s.owner_name::regrole::oid AS defaclrole, coalesce(s.ns::regnamespace::oid, 0) AS defaclnamespace)
          SELECT NOT EXISTS (""" + stage_database.UNEXPECTED_DEFAULT_ACLS + """) AS matches) checks;
        """
        self.assertEqual(stage_database.query(target, sql), "t")

    @unittest.skipUnless(os.environ.get("FAIRBANKS_NEON_URL"), "requires the isolated Neon staging database")
    def test_hardening_selects_only_unconfigured_public_definer_functions(self):
        import runtime_roles
        target = stage_database.connection(os.environ["FAIRBANKS_NEON_URL"], False)
        sql = """
        BEGIN READ ONLY;
        WITH samples(id, ns, kind, definer, settings) AS (VALUES
          (1, 'public', 'f', true, NULL::text[]),
          (2, 'public', 'f', true, ARRAY['statement_timeout=5s']),
          (3, 'public', 'f', true, ARRAY['search_path=public, pg_temp']),
          (4, 'public', 'f', false, NULL),
          (5, 'public', 'p', true, NULL),
          (6, 'auth', 'f', true, NULL),
          (7, 'public', 'f', true, NULL)),
        pg_proc AS (
          SELECT id::oid AS oid, to_regnamespace(ns) AS pronamespace, kind AS prokind,
                 definer AS prosecdef, settings AS proconfig FROM samples),
        pg_depend AS (
          SELECT 'pg_proc'::regclass AS classid, 7::oid AS objid, 'e' AS deptype)
        SELECT routine::oid FROM (""" + runtime_roles.UNCONFIGURED_DEFINERS + """) matches ORDER BY 1;
        """
        self.assertEqual(stage_database.query(target, sql).splitlines(), ["1", "2"])

    @unittest.skipUnless(os.environ.get("FAIRBANKS_AUTH_ADMIN_TEST_URL"), "requires the staging GoTrue login")
    def test_auth_service_login_resolves_migrations_in_auth_without_public_create(self):
        service = stage_database.connection(os.environ["FAIRBANKS_AUTH_ADMIN_TEST_URL"], False)
        sql = """BEGIN READ ONLY;
        SELECT current_user = 'supabase_auth_admin'
           AND current_schema() = 'auth'
           AND to_regclass('schema_migrations') = 'auth.schema_migrations'::regclass
           AND NOT has_schema_privilege(current_user, 'public', 'CREATE');
        """
        self.assertEqual(stage_database.query(service, sql), "t")

    @unittest.skipUnless(os.environ.get("FAIRBANKS_SOURCE_URL"), "requires the read-only Fairbanks source")
    def test_runtime_grant_inventory_includes_source_storage_schema_access(self):
        import runtime_roles
        source = stage_database.connection(os.environ["FAIRBANKS_SOURCE_URL"], True)
        # The explicit query prefix sets the server-side session default, even on
        # poolers that discard the libpq startup option.
        self.assertEqual(stage_database.query(source, "BEGIN READ ONLY; SHOW transaction_read_only; "
                                              "SHOW default_transaction_read_only"), "on\non")
        lines = stage_database.query(source, "BEGIN READ ONLY; SET LOCAL search_path=pg_catalog; "
                                     + runtime_roles.GRANTS).splitlines()
        storage = {line for line in lines if " ON SCHEMA storage TO " in line}
        self.assertEqual(storage, {f"GRANT USAGE ON SCHEMA storage TO {role};"
                                   for role in ("anon", "authenticated", "service_role")})


class ArchiveTest(unittest.TestCase):
    def test_private_object_with_whitespace_verifies_and_corruption_is_detected(self):
        content = b"fixture"
        etag = hashlib.md5(content).hexdigest()
        row = {"bucket_id": "private", "name": "folder/a file", "metadata": {"size": len(content), "eTag": etag}}
        source = json.dumps({"buckets": [{"id": "private", "public": False}], "objects": [row], "policies": []})
        response = io.BytesIO(content)
        response.headers = {"Content-Length": str(len(content)), "ETag": etag}
        response.status = 200
        opener = Mock()
        opener.open.return_value = response
        with tempfile.TemporaryDirectory() as tmp, patch.object(archive_storage, "connection"), \
                patch.object(archive_storage, "query", return_value=source), \
                patch.object(archive_storage, "build_opener", return_value=opener), \
                patch.dict(os.environ, FAIRBANKS_SOURCE_URL="fixture", FAIRBANKS_STORAGE_KEY="fixture"):
            folder = Path(tmp)
            self.assertEqual(archive_storage.archive(folder), 1)
            requested = opener.open.call_args.args[0]
            self.assertTrue(requested.full_url.endswith("/private/folder/a%20file"))
            self.assertEqual(archive_storage.verify(folder), 1)
            (folder / "00000000.blob").write_bytes(b"damaged")
            with self.assertRaisesRegex(ValueError, "verification failed"):
                archive_storage.verify(folder)

    def test_inventory_mutation_blocks_export(self):
        old = json.dumps({"buckets": [], "objects": [], "policies": []})
        new = json.dumps({"buckets": [{"id": "new"}], "objects": [], "policies": []})
        with tempfile.TemporaryDirectory() as tmp, patch.object(archive_storage, "connection"), \
                patch.object(archive_storage, "query", side_effect=[old, new]), \
                patch.dict(os.environ, FAIRBANKS_SOURCE_URL="fixture", FAIRBANKS_STORAGE_KEY="fixture"):
            with self.assertRaisesRegex(RuntimeError, "changed during export"):
                archive_storage.archive(Path(tmp))


class AuthMigrationTest(unittest.TestCase):
    def test_projection_preserves_identity_and_clears_pending_secrets(self):
        import full_auth
        cols = [(x,False) for x in ("id","encrypted_password","email_change","email_change_confirm_status","recovery_sent_at")]
        cols.append(("confirmed_at",True))
        fields = full_auth.projections("users", cols)
        self.assertEqual(fields["encrypted_password"], '"encrypted_password"')
        self.assertEqual(fields["email_change"], "''")
        self.assertEqual(fields["recovery_sent_at"], "NULL")
        self.assertEqual(fields["email_change_confirm_status"], "0")
        self.assertNotIn("confirmed_at", fields)
        self.assertIn("'' AS", full_auth.select_rows("users",fields,True))
        self.assertNotIn("'' AS", full_auth.select_rows("users",fields,False))

    def test_unclassified_auth_field_blocks_migration(self):
        import full_auth
        with self.assertRaisesRegex(RuntimeError, "Unclassified"):
            full_auth.projections("identities",[("provider_refresh_token",False)])

    def test_populated_mfa_or_unexpected_tables_require_mapping(self):
        import full_auth
        with self.assertRaisesRegex(RuntimeError, "mfa_factors"):
            full_auth.inspect(Mock(side_effect=["t","f","f",json.dumps({"mfa_factors":[]}),"t"]))

    def test_explicit_signup_trigger_and_runtime_signup_probe(self):
        import full_auth
        import runtime_roles
        self.assertIn("on_auth_user_created", full_auth.CONTRACT)
        self.assertIn("SET LOCAL ROLE supabase_auth_admin",runtime_roles.VERIFY)
        self.assertIn("SELECT FROM public.users WHERE id=",runtime_roles.VERIFY)
        self.assertIn("ROLLBACK TO signup_probe",runtime_roles.VERIFY)
