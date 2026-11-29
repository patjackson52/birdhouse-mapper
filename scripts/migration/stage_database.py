#!/usr/bin/env python3
"""Import the Fairbanks application database into an empty isolated Neon staging DB."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import shutil
import full_auth
from urllib.parse import unquote, urlsplit

REF = "uptovdyutcpngeeluhwx"


def connection(value, source):
    url = urlsplit(value)
    host, user, database = url.hostname or "", unquote(url.username or ""), url.path[1:]
    if url.scheme not in ("postgres", "postgresql") or url.fragment or not user:
        raise ValueError("Expected a PostgreSQL connection URI.")
    if source:
        direct = host == f"db.{REF}.supabase.co" and user in ("postgres", "cli_login_postgres")
        pool = host.endswith(".pooler.supabase.com") and user in (
            f"postgres.{REF}", f"cli_login_postgres.{REF}")
        valid = (direct or pool) and database == "postgres"
    else:
        valid = bool(re.fullmatch(r"ep-[a-z0-9-]+(?:\.[a-z0-9-]+)+\.neon\.tech", host)
                     and "-pooler." not in host and database == "fairbanks_staging")
    if not valid or url.port not in (None, 5432):
        raise ValueError("Expected the Fairbanks source or an unpooled Neon fairbanks_staging destination.")
    # Derive every connection parameter explicitly. Never pass credentials on argv
    # or allow libpq service/options parameters in a supplied URL to redirect it.
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG") and k not in (
        "FAIRBANKS_SOURCE_URL", "FAIRBANKS_NEON_URL")}
    env.update(PGHOST=host, PGPORT="5432", PGUSER=user, PGDATABASE=database,
               PGPASSWORD=unquote(url.password or ""), PGSSLMODE="verify-full",
               PGSSLROOTCERT=os.environ.get("MIGRATION_CA_FILE", "system"),
               PGCONNECT_TIMEOUT="15", PGCLIENTENCODING="UTF8", PGTZ="UTC",
               PGOPTIONS="-c default_transaction_read_only=on" if source else "")
    return env


def run(args, env, **opts):
    if args[0] == "pg_dump" and temporary_source_login(env):
        args = [*args, "--role=postgres"]
    return subprocess.run(args, env=env, check=True, **opts)


def temporary_source_login(env):
    return (env.get("PGOPTIONS") == "-c default_transaction_read_only=on"
            and env.get("PGUSER") in ("cli_login_postgres", f"cli_login_postgres.{REF}"))


def source_role_sql(env):
    return "SET ROLE postgres;\n" if temporary_source_login(env) else ""


PSQL = ["psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse", "-w"]


def query(env, sql):
    # The Supabase session pooler can discard libpq startup options. Set the
    # database-side session default before the caller opens any transaction.
    if env.get("PGOPTIONS") == "-c default_transaction_read_only=on":
        sql = source_role_sql(env) + "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY;\n" + sql
    return run(PSQL, env, input=sql, capture_output=True, text=True).stdout.strip()


def quote(name):
    return '"' + name.replace('"', '""') + '"'


@contextlib.contextmanager
def snapshot(env):
    with subprocess.Popen(PSQL, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True) as p:
        try:
            p.stdin.write(source_role_sql(env) + "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();\n")
            p.stdin.flush()
            token = p.stdout.readline().strip()
            if not re.fullmatch("[0-9a-fA-F-]+", token):
                raise RuntimeError("Unable to pin a consistent source snapshot.")
            yield token
        finally:
            p.stdin.close()
            p.wait()


# Exclude extension-maintained relations such as spatial_ref_sys.
TABLES = """
SELECT json_agg(c.relname ORDER BY c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p') AND NOT EXISTS (
 SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
 AND d.objid=c.oid AND d.deptype='e')
"""


# A fresh Neon branch has provider-managed defaults for cloud_admin-created objects.
# Match the complete ACL, including grant options and grantor. Any extra application
# or PUBLIC grantee still blocks the import.
UNEXPECTED_DEFAULT_ACLS = """
SELECT 1 FROM pg_default_acl a
 WHERE NOT (pg_get_userbyid(a.defaclrole) = 'cloud_admin'
   AND a.defaclnamespace = 'public'::regnamespace
   AND (a.defaclobjtype, a.defaclacl::text) IN (
     ('S', '{neon_superuser=r*w*U*/cloud_admin}'),
     ('r', '{neon_superuser=a*r*w*d*D*m*/cloud_admin}')))
"""


def audit_sql(names, identity=None, sanitize=False):
    parts = []
    for name in names:
        if not re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", name):
            raise ValueError("Unexpected table name; review schema.")
        parts.append(f"""SELECT '{name}', count(*), md5(coalesce(string_agg(digest,''
            ORDER BY digest COLLATE "C"),'')) FROM (
            SELECT md5(to_jsonb(t)::text) AS digest FROM public.{quote(name)} t) rows""")
    if identity:
        parts.extend(full_auth.audit(t, cols, sanitize) for t, cols in identity.items())
        return " UNION ALL ".join(parts) + " ORDER BY 1;"
    parts.append("""SELECT 'auth.users (UUIDs)', count(*),
      md5(coalesce(string_agg(id::text,'' ORDER BY id),'')) FROM auth.users""")
    return " UNION ALL ".join(parts) + " ORDER BY 1;"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inventory", action="store_true",
                        help="Print source object and row counts without opening a target connection.")
    args = parser.parse_args()
    src = connection(os.environ["FAIRBANKS_SOURCE_URL"], True)
    if args.inventory:
        with snapshot(src) as token:
            prefix = f"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '{token}';\n"
            names = json.loads(query(src, prefix + TABLES))
            print("table|rows")
            for row in query(src, prefix + audit_sql(names)).splitlines():
                print(row.rsplit("|", 1)[0])
            print(query(src, prefix + """
SELECT 'extension',extname,extversion FROM pg_extension ORDER BY extname;
SELECT 'policies',schemaname,count(*) FROM pg_policies GROUP BY schemaname;
SELECT 'storage bucket objects',bucket_id,count(*) FROM storage.objects GROUP BY bucket_id;
SELECT 'schema',nspname FROM pg_namespace WHERE nspname !~ '^pg_' ORDER BY nspname;
"""))
        return
    dst = connection(os.environ["FAIRBANKS_NEON_URL"], False)
    source_version = int(query(src, "SHOW server_version_num")) // 10000
    target_version = int(query(dst, "SHOW server_version_num")) // 10000
    dump_version = run(["pg_dump", "--version"], src, capture_output=True, text=True).stdout
    if int(re.search(r"PostgreSQL\) (\d+)", dump_version).group(1)) < source_version or target_version < source_version:
        raise RuntimeError("Use a pg_dump client and destination at least as new as the source.")
    with tempfile.TemporaryDirectory(prefix="fairbanks-pg-") as root, snapshot(src) as token:
        folder = Path(root)
        prefix = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '" + token + "';\n"
        names = json.loads(query(src, prefix + TABLES))
        if not {"items", "orgs", "properties", "users"} <= set(names):
            raise RuntimeError("Source schema does not match Fairbanks.")
        identity = full_auth.inspect(lambda sql: query(src, prefix + sql))
        expected = query(src, prefix + audit_sql(names, identity, sanitize=True))
        proof = audit_sql(names, identity)
        source_extensions = json.loads(query(src, prefix + """SELECT json_object_agg(e.extname,n.nspname)
          FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace;"""))
        archive = str(folder / "structure.dump")
        run(["pg_dump", "--format=custom", "--snapshot", token, "--schema=public", "--schema=auth",
             "--schema-only",
             "--no-publications", "--no-subscriptions", "--file", archive], src)


        # Keep the target inaccessible to application traffic pending a separate
        # privilege review. Source policies can refer to the named NOLOGIN roles.
        guard = f"""
SELECT pg_advisory_xact_lock(hashtext('fairbanks-initial-import'));
DO $$ BEGIN
IF EXISTS ({UNEXPECTED_DEFAULT_ACLS}) THEN
 RAISE EXCEPTION 'Unexpected default privileges in destination; review staging database first';
END IF;
IF current_database() <> 'fairbanks_staging'
OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname IN ('auth','storage'))
OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace)
OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='public'::regnamespace)
OR EXISTS (SELECT 1 FROM pg_type WHERE typnamespace='public'::regnamespace)
THEN RAISE EXCEPTION 'Destination must be an empty staging database'; END IF;
END $$;
"""
        for role in ("anon", "authenticated", "service_role", "supabase_auth_admin", "supabase_storage_admin"):
            guard += f"""DO $$ BEGIN
IF EXISTS (SELECT FROM pg_roles WHERE rolname='{role}') THEN
 RAISE EXCEPTION 'Destination already has runtime roles; use a fresh staging branch';
END IF; CREATE ROLE {role} NOLOGIN; END $$;\n"""
        supported = {"public", "extensions"}
        for ext in ["pgcrypto", "postgis"] + (["uuid-ossp"] if "uuid-ossp" in source_extensions else []):
            schema = source_extensions.get(ext, "extensions")
            if schema not in supported:
                raise ValueError(f"Unexpected {ext} installation schema.")
            guard += f"CREATE SCHEMA IF NOT EXISTS {quote(schema)}; CREATE EXTENSION IF NOT EXISTS {quote(ext)} WITH SCHEMA {quote(schema)};\n"

        # Have psql run all DDL, COPY, checks and privilege restrictions in ONE transaction.
        # On an import or verification error the empty destination is preserved.
        pre = folder / "start.sql"
        pre.write_text(guard)
        # pg_restore emits CREATE SCHEMA public for a -n public archive; InitDB already
        # supplies that schema. Omit only this archive entry using its TOC identifier.
        listing = run(["pg_restore", "--list", archive], dst, capture_output=True, text=True).stdout
        entries = folder / "entries"
        entries.write_text("\n".join(line for line in listing.splitlines()
                              if not re.search(r" SCHEMA - public(?: |$)", line)) + "\n")
        sections = {}
        for section in ("pre-data", "post-data"):
            sections[section] = folder / (section + ".sql")
            run(["pg_restore", "--use-list", str(entries), "--section", section, "--no-owner", "--no-privileges",
                 "--no-publications", "--no-subscriptions", "--file", str(sections[section]), archive], dst)
        excluded_auth = " UNION ALL ".join(
            f'SELECT 1 FROM auth.{quote(t)}' for t in sorted(full_auth.EMPTY)
            if query(src, prefix + f"SELECT to_regclass('auth.{t}') IS NOT NULL") == "t")
        end = folder / "check.sql"
        # Compare the complete row multiset per table; only names and counts reach stdout.
        end.write_text("""REVOKE ALL ON SCHEMA public, auth FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA public, auth FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public, auth FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public, auth FROM PUBLIC, anon, authenticated, service_role;
CREATE TEMP TABLE expected(name text PRIMARY KEY,n bigint,d text);
COPY expected FROM STDIN WITH (DELIMITER '|');
""" + expected + "\n\\.\nCREATE TEMP TABLE actual(name,n,d) AS " + proof + """
DO $$ BEGIN IF EXISTS (SELECT * FROM expected EXCEPT SELECT * FROM actual)
 OR EXISTS (SELECT * FROM actual EXCEPT SELECT * FROM expected)
 THEN RAISE EXCEPTION 'Content check failed'; END IF; END $$;
SELECT name, n FROM actual ORDER BY name;""")
        # Keep the private identity stream in pipes. Explicit COMMIT is sent only
        # after all producers succeeded, so early EOF rolls back the import.
        with subprocess.Popen(PSQL, stdin=subprocess.PIPE, env=dst) as target:
            try:
                target.stdin.write(b"BEGIN;\n")
                def include(path):
                    with path.open("rb") as f:
                        shutil.copyfileobj(f, target.stdin)
                    target.stdin.write(b"\n")
                include(pre)
                include(sections["pre-data"])
                full_auth.transfer(PSQL, src, target.stdin, source_role_sql(src) + prefix, identity)
                target.stdin.flush()
                # Public rows can also contain invite capabilities. Stream them
                # directly into the transaction just like identity records.
                run(["pg_dump", "--data-only", "--schema=public", "--snapshot", token,
                     "--no-owner", "--no-privileges", "--no-publications", "--no-subscriptions"],
                    src, stdout=target.stdin)
                include(sections["post-data"])
                target.stdin.write(("DO $$ BEGIN IF NOT (" + full_auth.CONTRACT.strip().rstrip(";")
                                    + ") THEN RAISE EXCEPTION 'Identity schema verification failed'; END IF; END $$;\n").encode())
                if excluded_auth:
                    target.stdin.write(("DO $$ BEGIN IF EXISTS (" + excluded_auth +
                            ") THEN RAISE EXCEPTION 'Session/action state present in staging'; END IF; END $$;\n").encode())
                include(end)
                target.stdin.write(b"COMMIT;\n")
            finally:
                target.stdin.close()
            if target.wait():
                raise RuntimeError("Staging import rolled back; inspect the database diagnostics.")
        print("Application tables imported and verified. Staging runtime privileges require review.")


if __name__ == "__main__":
    main()
