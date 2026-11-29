#!/usr/bin/env python3
"""Restore a verified Fairbanks archive through a private staging Storage service."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import build_opener, Request

from archive_storage import MANIFEST, NoRedirect, verify
from stage_database import connection, query

POLICIES = """
SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname),'[]')
FROM pg_policies p WHERE schemaname='storage'
"""


def literal(value):
    # Only encoded ASCII bytes enter the SQL script (including filenames and policy text).
    encoded = base64.b64encode(value.encode()).decode()
    return f"convert_from(decode('{encoded}','base64'),'UTF8')"


def as_json(value):
    return literal(json.dumps(value, ensure_ascii=False)) + '::jsonb'


def require(predicate, error):
    return f"DO $$ BEGIN IF ({predicate}) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION '{error}'; END IF; END $$;\n"


def endpoint(raw):
    url = urlsplit(raw)
    if (url.scheme != 'https' or url.port or url.username or url.password or url.query or url.fragment
            or not (re.fullmatch(r'fairbanks-compat-staging-[a-z0-9.-]+\.run\.app', url.hostname or '')
                    or url.hostname == 'fairbanks-compat-production-89400879355.us-east1.run.app')
            or url.path.rstrip('/') not in ('', '/storage/v1')):
        raise ValueError('Expected the dedicated Fairbanks staging Storage HTTPS origin on Cloud Run.')
    return f'https://{url.hostname}/storage/v1'


def checked_path(bucket, name=None):
    parts = [bucket] + (name.split('/') if name is not None else [])
    if '/' in bucket or any(s in ('', '.', '..') or '\\' in s or any(ord(c) < 32 for c in s) for s in parts):
        raise ValueError('Unsupported storage key.')
    return '/'.join(quote(s, safe='') for s in parts)


def validate(manifest):
    buckets = {}
    for b in manifest['buckets']:
        checked_path(b['id'])
        if (b['id'] in buckets or type(b['public']) is not bool or b['id'] != b['name']
                or b.get('type', 'STANDARD') != 'STANDARD'):
            raise ValueError('Unsupported bucket settings.')
        buckets[b['id']] = b
    for o in manifest['objects']:
        if o['bucket_id'] not in buckets:
            raise ValueError('Object references unknown bucket.')
        checked_path(o['bucket_id'], o['name'])
    for p in manifest['policies']:
        if p['schemaname'] != 'storage' or p['tablename'] not in ('objects', 'buckets'):
            raise ValueError('Unrecognized storage policy relation.')


class Storage:
    def __init__(self, base, token):
        self.base = endpoint(base)
        parts = token.split('.')
        if len(parts) != 3:
            raise ValueError('Expected a dedicated staging service role JWT.')
        claims = json.loads(base64.urlsafe_b64decode(parts[1] + '=' * (-len(parts[1]) % 4)))
        expected_ref = 'fairbanks-production' if '://fairbanks-compat-production-' in self.base else 'fairbanks-staging'
        if claims.get('role') != 'service_role' or claims.get('ref') != expected_ref:
            raise ValueError('Expected a dedicated staging service role JWT.')
        self.headers = {'apikey': token, 'Authorization': 'Bearer ' + token, 'Accept-Encoding': 'identity'}
        invoker = os.environ.get('FAIRBANKS_STORAGE_INVOKER_ID_TOKEN')
        if invoker:
            self.headers['X-Serverless-Authorization'] = 'Bearer ' + invoker
        self.opener = build_opener(NoRedirect)

    def open(self, path, data=None, headers=None, method=None):
        return self.opener.open(Request(self.base + path, data=data, method=method,
                                        headers={**self.headers, **(headers or {})}), timeout=120)


def digest_remote(storage, path):
    with storage.open('/object/authenticated/' + path) as response:
        if response.status != 200:
            raise ValueError('Unexpected Storage read status.')
        return hashlib.file_digest(response, 'sha256').hexdigest()


def copy_object(storage, path, file, row, exists, target_version):
    if not exists:
        metadata = row.get('metadata') or {}
        headers = {'Content-Type': metadata.get('mimetype') or 'application/octet-stream',
                   'Content-Length': str(row['archive_bytes']), 'x-upsert': 'false'}
        if metadata.get('cacheControl'):
            headers['Cache-Control'] = metadata['cacheControl']
        if any('\n' in v or '\r' in v for v in headers.values()):
            raise ValueError('Invalid archived content headers.')
        with file.open('rb') as data, storage.open('/object/' + path, data, headers) as response:
            if response.status not in (200, 201):
                raise ValueError('Unexpected Storage write status.')
    version = target_version()
    if not version or (exists and exists != version):
        raise ValueError('Staging object version changed before verification.')
    if digest_remote(storage, path) != row['archive_sha256']:
        raise ValueError('Staging bytes differ. Existing objects are never overwritten.')
    if target_version() != version:
        raise ValueError('Staging object version changed during verification.')
    return version


def source_policy_ddl(source):
    # Expressions are read from the authenticated live source catalog, never executed from archive metadata.
    return json.loads(query(source, """
    SELECT coalesce(jsonb_agg(format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s',
     policyname,schemaname,tablename,permissive,cmd,
     (SELECT string_agg(quote_ident(r),',') FROM unnest(roles) r),
     CASE WHEN qual IS NULL THEN '' ELSE ' USING ('||qual||')' END,
     CASE WHEN with_check IS NULL THEN '' ELSE ' WITH CHECK ('||with_check||')' END)
     ORDER BY tablename,policyname),'[]') FROM pg_policies WHERE schemaname='storage'"""))


def cleanup(target, storage, claim, sentinel, ledger):
    # Storage installs a SQL DELETE guard. Its native API performs the supported
    # removal of the empty challenge bucket. Keep the ledger until it succeeds.
    row = query(target, f"SELECT challenge FROM {ledger} WHERE finalized AND claim={literal(claim)} AND endpoint={literal(storage.base)}")
    if not row:
        raise ValueError('Expected a finalized, matching staging restore.')
    if query(target, f"SELECT EXISTS (SELECT FROM storage.buckets WHERE id={literal(sentinel)})") == 't':
        with storage.open('/bucket/' + checked_path(sentinel)) as response:
            actual = json.load(response)
        if actual.get('id') != sentinel or actual.get('name') != row or actual.get('public') is not False:
            raise ValueError('Refusing cleanup of an unverified bucket.')
        with storage.open('/bucket/' + checked_path(sentinel), method='DELETE') as response:
            if response.status not in (200, 204):
                raise ValueError('Could not remove private challenge bucket.')
    query(target, 'BEGIN;' + require(f"NOT EXISTS (SELECT FROM storage.buckets WHERE id={literal(sentinel)})", 'Unexpected private challenge bucket')
          + f'DROP TABLE {ledger}; DROP SCHEMA fairbanks_migration; COMMIT;')


def restore(folder, source, target, storage):
    if folder.is_symlink() or folder.stat().st_mode & 0o077 or (folder/'manifest.json').is_symlink():
        raise ValueError('Expected a private archive directory and a regular manifest.')
    verify(folder)
    manifest = json.loads((folder/'manifest.json').read_text())
    validate(manifest)
    claim = hashlib.sha256((folder/'manifest.json').read_bytes()).hexdigest()
    sentinel = 'migration-' + claim[:24]
    names = [b['id'] for b in manifest['buckets']]
    if sentinel in names:
        raise ValueError('Reserved bucket already present in archive.')
    lock = "SELECT pg_advisory_xact_lock(hashtext('fairbanks-storage-restore'));"
    # Use a target-generated random challenge; seeing that challenge over HTTPS proves the
    # API writes to this Neon database. Only this import may resume the partially filled target.
    sql = "BEGIN;" + lock + require(
        """current_database()='fairbanks_staging' AND to_regclass('public.orgs') IS NOT NULL AND
        (SELECT count(*)=2 AND bool_and(relrowsecurity) FROM pg_class WHERE
        relnamespace='storage'::regnamespace AND relname IN ('objects','buckets')) AND
        NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='storage')""", 'Expected private initialized staging Storage with RLS')
    ledger = 'fairbanks_migration.storage_copy'
    has_ledger = query(target, f"SELECT to_regclass('{ledger}') IS NOT NULL") == 't'
    if has_ledger and query(target, f"SELECT finalized FROM {ledger} WHERE claim={literal(claim)} AND endpoint={literal(storage.base)}") == 't':
        cleanup(target, storage, claim, sentinel, ledger)
        return len(manifest['objects'])
    source_meta = json.loads(query(source, MANIFEST))
    original = [{k: v for k, v in o.items() if k not in ('archive_bytes','archive_sha256')} for o in manifest['objects']]
    if source_meta != dict(buckets=manifest['buckets'], objects=original, policies=manifest['policies']):
        raise ValueError('Archive metadata differs from the live Fairbanks source.')
    ddl = source_policy_ddl(source)
    if json.loads(query(source, POLICIES)) != manifest['policies']:
        raise ValueError('Source policies changed during comparison.')

    if not has_ledger:
        sql += require("NOT EXISTS (SELECT FROM storage.objects) AND NOT EXISTS (SELECT FROM storage.buckets)", 'Storage destination must be empty')
        sql += f"""CREATE SCHEMA fairbanks_migration;
          REVOKE ALL ON SCHEMA fairbanks_migration FROM PUBLIC,anon,authenticated,service_role;
          CREATE TABLE {ledger} (claim text PRIMARY KEY,endpoint text NOT NULL,challenge text NOT NULL UNIQUE,finalized boolean NOT NULL DEFAULT false);
          INSERT INTO {ledger}(claim,endpoint,challenge) VALUES ({literal(claim)},{literal(storage.base)},{literal(secrets.token_hex(24))});
          INSERT INTO storage.buckets(id,name,public) SELECT {literal(sentinel)},challenge,false FROM {ledger};"""
        for b in manifest['buckets']:
            sql += f"INSERT INTO storage.buckets(id,name,public) VALUES ({literal(b['id'])},{literal(b['name'])},false);"
    sql += require(f"""EXISTS (SELECT FROM {ledger} WHERE claim={literal(claim)} AND endpoint={literal(storage.base)})
        AND NOT EXISTS (SELECT FROM storage.buckets WHERE public OR id NOT IN
        (SELECT jsonb_array_elements_text({as_json(names+[sentinel])})))""", 'Archive or private staging target mismatch')
    query(target, sql + 'COMMIT;')
    challenge = query(target, f'SELECT challenge FROM {ledger}')
    with storage.open('/bucket/' + checked_path(sentinel)) as response:
        actual = json.load(response)
    if actual.get('id') != sentinel or actual.get('name') != challenge or actual.get('public') is not False:
        raise ValueError('Staging Storage API is not attached to the selected Neon database.')

    final = ["BEGIN;", lock, "LOCK TABLE storage.objects, storage.buckets IN SHARE ROW EXCLUSIVE MODE;",
             require(f"EXISTS (SELECT FROM {ledger} WHERE claim={literal(claim)} AND challenge={literal(challenge)})", 'Restore claim changed'),
             require("NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='storage') AND NOT EXISTS (SELECT FROM storage.buckets WHERE public)", 'Storage access changed during import')]
    for i, o in enumerate(manifest['objects']):
        where = 'bucket_id=' + literal(o['bucket_id']) + ' AND name=' + literal(o['name'])
        version_sql = 'SELECT json_build_array(id,version)::text FROM storage.objects WHERE ' + where
        version = query(target, version_sql)
        current = copy_object(storage, checked_path(o['bucket_id'],o['name']), folder/f'{i:08}.blob', o,
                              version, lambda: query(target, version_sql))
        # Keep the target's physical object version, which the storage backend uses to fetch bytes.
        final.append(require(f"({version_sql})={literal(current)}", 'Staging object version changed'))
        assignments = [f'{k}=src.{k}' for k in ('id','created_at','owner','owner_id','user_metadata') if k in o]
        final.append(f"""UPDATE storage.objects AS dest SET {','.join(assignments)}
            FROM jsonb_populate_record(NULL::storage.objects,{as_json(o)}) AS src
            WHERE dest.bucket_id=src.bucket_id AND dest.name=src.name;""")
        expected = {k:o[k] for k in ('id','owner','owner_id','user_metadata','bucket_id','name') if k in o}
        final.append(require(f"(SELECT to_jsonb(t) @> {as_json(expected)} FROM storage.objects t WHERE {where})", 'Staging object ownership differs'))
    final.append(require(f"(SELECT count(*) FROM storage.objects)={len(manifest['objects'])} AND (SELECT count(*) FROM storage.buckets)={len(names)+1}", 'Unexpected destination rows'))
    for b in manifest['buckets']:
        assignments = [f'{k}=src.{k}' for k in ('public','file_size_limit','allowed_mime_types','owner','owner_id','created_at') if k in b]
        final.append(f"""UPDATE storage.buckets AS dest SET {','.join(assignments)}
            FROM jsonb_populate_record(NULL::storage.buckets,{as_json(b)}) AS src WHERE dest.id=src.id;""")
        expected = {k:b[k] for k in ('id','name','public','owner','owner_id','allowed_mime_types','file_size_limit') if k in b}
        final.append(require(f"(SELECT to_jsonb(t) @> {as_json(expected)} FROM storage.buckets t WHERE id={literal(b['id'])})", 'Staging bucket settings differ'))
    for statement in ddl:
        final.append('DO $$ BEGIN EXECUTE ' + literal(statement) + '; END $$;')
    final += [require(f"({POLICIES})={as_json(manifest['policies'])}", 'Restored policy catalog differs from source'),
              f'UPDATE {ledger} SET finalized=true;', 'COMMIT;']
    query(target, '\n'.join(final))
    cleanup(target, storage, claim, sentinel, ledger)
    return len(original)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    try:
        count = restore(args.directory, connection(os.environ['FAIRBANKS_SOURCE_URL'], True),
                        connection(os.environ['FAIRBANKS_NEON_URL'], False),
                        Storage(os.environ['FAIRBANKS_STAGING_STORAGE_URL'], os.environ['FAIRBANKS_STAGING_STORAGE_KEY']))
    except HTTPError as exc:
        raise SystemExit(f'Staging Storage returned HTTP {exc.code}; check the isolated gateway and private archive.') from None
    print(f'Restored and verified {count} storage objects.')


if __name__ == '__main__':
    main()
