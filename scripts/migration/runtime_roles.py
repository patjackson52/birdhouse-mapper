#!/usr/bin/env python3
"""Apply and compare staging runtime privileges for the Fairbanks compatibility services."""
import os

from stage_database import connection, query, run, PSQL

# Compare only permissions used by the application interfaces; don't import
# source maintenance privileges such as CREATE, TRUNCATE or granting privileges.
GRANTS = """
WITH roles(r) AS (VALUES ('anon'::name),('authenticated'::name),('service_role'::name)),
relations AS (SELECT c.oid,c.relname,c.relkind FROM pg_class c
 WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p','v','m','S')
 AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass
                 AND d.objid=c.oid AND d.deptype='e'))
SELECT format('GRANT %s ON TABLE public.%I TO %I;',p,relname,r)
 FROM roles CROSS JOIN relations CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
 WHERE relkind <> 'S' AND has_table_privilege(r,oid,p)
UNION ALL SELECT format('GRANT %s (%I) ON TABLE public.%I TO %I;',p,a.attname,relname,r)
 FROM roles CROSS JOIN relations c JOIN pg_attribute a ON a.attrelid=c.oid
 CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE']) p WHERE relkind <> 'S'
 AND a.attnum>0 AND NOT a.attisdropped AND NOT has_table_privilege(r,c.oid,p)
 AND has_column_privilege(r,c.oid,a.attnum,p)
UNION ALL SELECT format('GRANT %s ON SEQUENCE public.%I TO %I;',p,relname,r)
 FROM roles CROSS JOIN relations CROSS JOIN unnest(ARRAY['SELECT','USAGE','UPDATE']) p
 WHERE relkind='S' AND has_sequence_privilege(r,oid,p)
UNION ALL SELECT format('GRANT EXECUTE ON FUNCTION %I.%I(%s) TO %I;',
 n.nspname,p.proname,pg_get_function_identity_arguments(p.oid),r)
 FROM roles CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE p.prokind='f' AND (n.nspname='public' OR
 (n.nspname='auth' AND p.proname IN ('uid','role','email','jwt')))
 AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass
                 AND d.objid=p.oid AND d.deptype='e')
 AND has_function_privilege(r,p.oid,'EXECUTE')
UNION ALL SELECT format('GRANT USAGE ON SCHEMA %I TO %I;',nspname,r)
 FROM roles CROSS JOIN pg_namespace WHERE nspname IN ('public','auth','extensions','storage')
 AND has_schema_privilege(r,oid,'USAGE')
ORDER BY 1
"""

# GoTrue opens unqualified tables at startup. Scope this default to its own
# service login and staging database so migrations use the imported auth schema.
AUTH_LOGIN_SEARCH_PATH = "ALTER ROLE supabase_auth_admin IN DATABASE fairbanks_staging SET search_path TO auth;"

# Leave source-configured paths and extension-owned functions untouched. Restrict
# only app-owned SECURITY DEFINER functions that would inherit their caller's path.
UNCONFIGURED_DEFINERS = """
SELECT p.oid::regprocedure AS routine FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prosecdef
 AND NOT EXISTS (SELECT FROM unnest(p.proconfig) setting WHERE setting LIKE 'search_path=%')
 AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
                 AND d.objid = p.oid AND d.deptype = 'e')
"""

BOOT = """
DO $$ BEGIN
 IF current_database() <> 'fairbanks_staging' OR to_regclass('auth.users') IS NULL
 OR to_regclass('public.orgs') IS NULL OR to_regnamespace('storage') IS NOT NULL
 THEN RAISE EXCEPTION 'Expected an imported staging database before Storage startup'; END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')
   AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 THEN RAISE EXCEPTION 'Unexpected runtime roles'; END IF;
END $$;
CREATE ROLE authenticator NOINHERIT LOGIN;
ALTER ROLE supabase_auth_admin NOINHERIT LOGIN;
ALTER ROLE supabase_storage_admin NOINHERIT LOGIN;
GRANT supabase_auth_admin, supabase_storage_admin TO CURRENT_USER;
GRANT anon, authenticated, service_role TO authenticator, supabase_storage_admin;
GRANT CREATE ON DATABASE fairbanks_staging TO supabase_auth_admin, supabase_storage_admin;
CREATE SCHEMA storage AUTHORIZATION supabase_storage_admin;
ALTER SCHEMA auth OWNER TO supabase_auth_admin;
""" + AUTH_LOGIN_SEARCH_PATH + """

-- Objects inside auth are dedicated to GoTrue. Do not transfer public SECURITY DEFINER functions.
DO $$ DECLARE obj record; BEGIN
 FOR obj IN SELECT c.relname,c.relkind FROM pg_class c WHERE c.relnamespace='auth'::regnamespace
  AND c.relkind IN ('r','p','S','v','m') ORDER BY (c.relkind='S') LOOP
  EXECUTE format('ALTER %s auth.%I OWNER TO supabase_auth_admin',
    CASE obj.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW'
      WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,obj.relname);
 END LOOP;
 FOR obj IN SELECT typname FROM pg_type WHERE typnamespace='auth'::regnamespace AND typtype IN ('e','d') LOOP
  EXECUTE format('ALTER TYPE auth.%I OWNER TO supabase_auth_admin', obj.typname);
 END LOOP;
 FOR obj IN SELECT oid::regprocedure AS f FROM pg_proc WHERE pronamespace='auth'::regnamespace LOOP
  EXECUTE format('ALTER ROUTINE %s OWNER TO supabase_auth_admin',obj.f);
 END LOOP;
END $$;
REVOKE CREATE ON DATABASE fairbanks_staging FROM supabase_auth_admin, supabase_storage_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_auth_admin REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
GRANT USAGE ON SCHEMA public, extensions TO supabase_auth_admin, supabase_storage_admin;
DO $$ DECLARE obj record; BEGIN
 FOR obj IN """ + UNCONFIGURED_DEFINERS + """ LOOP
  IF obj.routine = 'public.handle_new_user()'::regprocedure THEN
   -- The signup trigger uses public.users and needs no extension objects.
   ALTER FUNCTION public.handle_new_user() SET search_path = pg_catalog, public, pg_temp;
  ELSE
   EXECUTE format('ALTER FUNCTION %s SET search_path = pg_catalog, public, extensions, pg_temp',
                  obj.routine);
  END IF;
 END LOOP;
END $$;
"""

VERIFY = """
DO $$ BEGIN
 IF has_table_privilege('anon','auth.users','SELECT')
 OR has_table_privilege('authenticated','auth.users','SELECT')
 OR has_table_privilege('authenticator','auth.users','SELECT')
 OR EXISTS (SELECT FROM (VALUES ('anon'::name), ('authenticated'), ('service_role')) roles(r)
            CROSS JOIN (VALUES ('public'::name), ('extensions')) schemas(n)
            WHERE has_schema_privilege(r, n, 'CREATE'))
 THEN RAISE EXCEPTION 'Runtime role exposes protected data or allows schema creation'; END IF;
 IF NOT EXISTS (SELECT FROM pg_db_role_setting
   WHERE setrole='supabase_auth_admin'::regrole
     AND setdatabase=(SELECT oid FROM pg_database WHERE datname=current_database())
     AND 'search_path=auth'=ANY(setconfig)) THEN
  RAISE EXCEPTION 'Missing GoTrue database-scoped auth schema default'; END IF;
 IF EXISTS (""" + UNCONFIGURED_DEFINERS + """) THEN
  RAISE EXCEPTION 'Unconfigured application SECURITY DEFINER search path'; END IF;
END $$;
SAVEPOINT signup_probe;
SET LOCAL ROLE supabase_auth_admin;
SELECT set_config('fairbanks.signup_probe',gen_random_uuid()::text,true);
INSERT INTO auth.users (id,email,role,aud,is_anonymous,raw_user_meta_data)
VALUES(current_setting('fairbanks.signup_probe')::uuid,
 current_setting('fairbanks.signup_probe')||'@example.invalid','authenticated','authenticated',false,'{}');
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS(SELECT FROM public.users WHERE id=current_setting('fairbanks.signup_probe')::uuid)
 THEN RAISE EXCEPTION 'Signup trigger failed to provision public.users'; END IF; END $$;
ROLLBACK TO signup_probe;
"""


def main():
    src = connection(os.environ["FAIRBANKS_SOURCE_URL"], True)
    dst = connection(os.environ["FAIRBANKS_NEON_URL"], False)
    # Fully qualify type names used by overloaded functions on both hosts.
    comparable = 'SET search_path=pg_catalog; ' + GRANTS
    grants = query(src, comparable)
    if not grants or any(not line.startswith("GRANT ") for line in grants.splitlines()):
        raise RuntimeError("Unsupported privilege inventory.")
    if query(src, "SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role'") != 't':
        raise RuntimeError("Unexpected source service role behavior; review grants.")
    # Only the server-side service role is entitled to bypass RLS on the source.
    # If the managed destination cannot assign this attribute the entire setup rolls back.
    sql = ("BEGIN; SELECT pg_advisory_xact_lock(hashtext('fairbanks-initial-import'));\n" + BOOT +
           "\nALTER ROLE service_role BYPASSRLS;\n" + grants + "\n" + VERIFY +
           "\nSET LOCAL search_path=pg_catalog;\nCREATE TEMP TABLE observed AS SELECT line FROM (" +
           "SELECT q.* FROM (" + GRANTS + ") q) x(line);\n" +
           "CREATE TEMP TABLE expected(line text PRIMARY KEY);\nCOPY expected FROM STDIN;\n" +
           grants.replace("\\", "\\\\") + "\n\\.\nDO $$ BEGIN IF EXISTS (SELECT * FROM expected EXCEPT SELECT * FROM observed)"
           " OR EXISTS (SELECT * FROM observed EXCEPT SELECT * FROM expected) THEN RAISE EXCEPTION"
           " 'Destination ACLs differ from source'; END IF; END $$;\nCOMMIT;\n")
    run(PSQL, dst, input=sql.encode())
    print("Runtime roles created with no passwords. Signup and source privilege checks passed.")


if __name__ == "__main__":
    main()
