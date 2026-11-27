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
