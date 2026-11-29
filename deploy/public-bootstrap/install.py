#!/usr/bin/env python3
"""Install/verify publication roles on a named isolated Neon performance branch.

Inputs are operator-owned 0600 JSON files on the encrypted migration volume.
No connection string, password, result row or database error is printed.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/migration'))
from stage_database import connection, PSQL  # noqa: E402


def private_json(path):
    path = Path(path).resolve()
    if not Path('/Volumes/FairbanksMigration').is_mount() or (
        Path('/Volumes/FairbanksMigration') not in path.parents
    ) or path.stat().st_mode & 0o077:
        raise ValueError('Use a 0600 input file on the mounted encrypted migration volume')
    return json.loads(path.read_text())


def capture(args):
    p = subprocess.run(args, capture_output=True, text=True, timeout=90)
    if p.returncode:
        raise ValueError('Control operation failed; no credential output retained')
    return p.stdout.strip()


def literal(value):
    return "'" + value.replace("'", "''") + "'"


VERIFY = """
BEGIN READ ONLY;
DO $$ BEGIN
 IF current_database()<>'fairbanks_staging'
 OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('edge_reader','edge_encoder','edge_publisher')
   AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 OR has_schema_privilege('edge_reader','public','USAGE')
 OR has_function_privilege('edge_reader','edge.public_media(text)','EXECUTE')
 OR NOT has_function_privilege('edge_reader','edge.public_snapshot()','EXECUTE')
 OR NOT has_function_privilege('edge_reader','edge.public_redirect(text)','EXECUTE')
 OR NOT has_function_privilege('edge_encoder','edge.public_media(text)','EXECUTE')
 OR (SELECT count(*) FROM edge.site)<>1
 THEN RAISE EXCEPTION 'Publication privilege invariant failed'; END IF;
 IF EXISTS(SELECT FROM pg_class c CROSS JOIN
    (VALUES('edge_reader'),('edge_encoder'),('edge_publisher')) r(name)
    WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
      AND (has_table_privilege(r.name,c.oid,'INSERT')
        OR has_table_privilege(r.name,c.oid,'UPDATE')
        OR has_table_privilege(r.name,c.oid,'DELETE')))
 THEN RAISE EXCEPTION 'Unexpected publication writer'; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='offline_scope_reader' AND
   (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb))
 OR (SELECT proowner FROM pg_proc WHERE oid='public.offline_field_scope(uuid)'::regprocedure)
   <> 'offline_scope_reader'::regrole
 OR has_function_privilege('anon','public.offline_field_scope(uuid)','EXECUTE')
 OR has_function_privilege('edge_reader','public.offline_field_scope(uuid)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.offline_field_scope(uuid)','EXECUTE')
 OR (SELECT proowner FROM pg_proc WHERE oid='public.offline_field_properties()'::regprocedure)
   <> 'offline_scope_reader'::regrole
 OR has_function_privilege('anon','public.offline_field_properties()','EXECUTE')
 OR has_function_privilege('edge_reader','public.offline_field_properties()','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.offline_field_properties()','EXECUTE')
 THEN RAISE EXCEPTION 'Offline scope privilege invariant failed'; END IF;
 IF has_function_privilege('edge_reader','edge.media_id(text,jsonb)','EXECUTE')
 OR has_function_privilege('edge_reader','edge.components(jsonb,jsonb)','EXECUTE')
 OR (SELECT proowner FROM pg_proc WHERE oid='edge.media_id(text,jsonb)'::regprocedure)<>'edge_publisher'::regrole
 OR (SELECT proowner FROM pg_proc WHERE oid='edge.components(jsonb,jsonb)'::regprocedure)<>'edge_publisher'::regrole
 THEN RAISE EXCEPTION 'Statement-private media lookup invariant failed'; END IF;
END $$;
SET LOCAL ROLE edge_reader;
SELECT edge.public_snapshot() IS NOT NULL;
ROLLBACK;
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--operator', required=True)
    parser.add_argument('--credentials')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    cfg = private_json(args.operator)
    if cfg['project'] != 'cool-butterfly-16015424' or not (
        (cfg['publicHost'] == 'fairbanks-eagle-update-cache.patjackson52.workers.dev' and re.fullmatch(r'fairbanks-cache-[0-9]{8}', cfg['branchName']))
        or (cfg['publicHost'] == 'www.fairbankseagle.org' and cfg['branchName'] == 'fairbanks-live-20261129')
    ) or cfg['branch'] in ('br-blue-brook-beanenh1','br-little-dew-be1zvbuy'):
        raise ValueError('Expected a dedicated update-cache branch')
    branch = json.loads(capture(['neonctl','branches','get',cfg['branchName'],
        '--project-id',cfg['project'],'--output','json','--no-analytics']))
    if isinstance(branch,dict):
        branch = branch.get('branch',branch)
    if isinstance(branch,list):
        branch = branch[0] if len(branch)==1 else {}
    if branch.get('id') != cfg['branch']:
        raise ValueError('Branch identity changed')
    expected = capture(['neonctl','connection-string',cfg['branchName'],
        '--project-id',cfg['project'],'--database-name','fairbanks_staging',
        '--role-name','fairbanks_staging_owner','--ssl','verify-full'])
    if urlsplit(expected).hostname != urlsplit(cfg['ownerDsn']).hostname:
        raise ValueError('Connection is not the independently resolved performance branch')
    if args.apply:
        # Refuse a live upgrade before changing any roles/functions/site rows.
        # The administrative wrapper sets only an opaque acknowledged nonce.
        inspect = subprocess.run(PSQL, input="SELECT to_regprocedure('edge.capture_publication()') IS NOT NULL;",
                                 env=connection(cfg['ownerDsn'], False), capture_output=True, text=True)
        if inspect.returncode:
            raise ValueError('Publication activation check failed')
        if inspect.stdout.strip() == 't':
            nonce = os.environ.get('FAIRBANKS_PUBLICATION_NONCE', '')
            if not re.fullmatch(r'[a-f0-9-]{36}', nonce):
                raise ValueError('Active publication upgrades require the durable administrative wrapper')
            check = "SELECT EXISTS(SELECT FROM edge.publication_intents WHERE nonce=" + literal(nonce) + "::uuid AND NOT closed AND deadline>clock_timestamp());"
            acknowledged = subprocess.run(PSQL, input=check, env=connection(cfg['ownerDsn'], False), capture_output=True, text=True)
            if acknowledged.returncode or acknowledged.stdout.strip() != 't':
                raise ValueError('Active publication upgrade has no acknowledged intent')
    sql = ''
    if args.apply:
        if not args.credentials:
            raise ValueError('Role credentials and a quiescent installation window are required')
        creds = private_json(args.credentials)
        sql = "BEGIN; DO $$ BEGIN "
        for role, login in [('edge_publisher',False),('edge_reader',True),('edge_encoder',True)]:
            sql += f"IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='{role}') THEN CREATE ROLE {role} "
            sql += ('LOGIN' if login else 'NOLOGIN') + ' NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; END IF; '
        sql += 'END $$; GRANT edge_publisher,edge_reader,edge_encoder TO CURRENT_USER; '
        # The dedicated branch's roles are rotated through Neon's managed
        # password endpoint. Never put credential literals in SQL statement
        # text, utility statistics, command arguments or diagnostics.
        for role in ['edge_reader','edge_encoder']:
            if not isinstance(creds.get(role), str) or not 16 <= len(creds[role]) <= 128:
                raise ValueError('Expected a managed branch role credential')
        sql += "REVOKE USAGE ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO anon,authenticated,service_role,authenticator,supabase_auth_admin,supabase_storage_admin,edge_publisher,CURRENT_USER; COMMIT;\n"
        sql += (ROOT / 'deploy/public-bootstrap/publication.sql').read_text()
        sql += f"INSERT INTO edge.site(singleton,host,org_id,source_domain,media_hosts) VALUES(true,{literal(cfg['publicHost'])},{literal(cfg['orgId'])},'www.fairbankseagle.org',ARRAY[{','.join(literal(x) for x in cfg['mediaHosts'])}]) ON CONFLICT(singleton) DO UPDATE SET host=EXCLUDED.host,org_id=EXCLUDED.org_id,source_domain=EXCLUDED.source_domain,media_hosts=EXCLUDED.media_hosts;\n"
        sql += (ROOT / 'deploy/public-bootstrap/offline_scope.sql').read_text()
    sql += VERIFY
    env = connection(cfg['ownerDsn'], False)
    result = subprocess.run(PSQL, input=sql, env=env, capture_output=True, text=True)
    if result.returncode:
        diagnostic = Path(args.operator).resolve().parent / 'publication-install-error.log'
        diagnostic.write_text(result.stderr)
        diagnostic.chmod(0o600)
        raise ValueError('Publication check failed; diagnostic retained only encrypted')
    if args.apply:
        for role in ['edge_reader','edge_encoder']:
            login = dict(env, PGUSER=role, PGPASSWORD=creds[role])
            checked = subprocess.run(PSQL, input='SELECT current_user = '+literal(role)+';',
                                     env=login, capture_output=True, text=True)
            if checked.returncode or checked.stdout.strip() != 't':
                raise ValueError('Managed publication role login check failed')
    print('Dedicated branch identity and publication privilege checks passed.')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Isolated publication operation failed. Check private configuration or encrypted diagnostic.')
        raise SystemExit(1)
