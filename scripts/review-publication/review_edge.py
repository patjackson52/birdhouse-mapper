#!/usr/bin/env python3
"""Exercise the isolated performance publication. Print aggregate assertions only."""
import argparse
import html.parser
import json
import os
import re
import ssl
import subprocess
import sys
import time
import uuid
from pathlib import Path
from urllib import error, parse, request

HOST = "fairbanks-eagle-performance.patjackson52.workers.dev"
BRANCH = "fairbanks-perf-20261127"
DB = "fairbanks_staging"
CERT = "/etc/ssl/cert.pem"
GUARD = """
DO $$ BEGIN
 IF current_database() <> 'fairbanks_staging' OR current_user <> 'fairbanks_staging_owner'
 OR (SELECT count(*) FROM edge.site WHERE host='fairbanks-eagle-performance.patjackson52.workers.dev') <> 1
 THEN RAISE EXCEPTION 'Unexpected target'; END IF;
END $$;
"""


class ReviewError(Exception):
    pass


def require(ok, category):
    if not ok:
        raise ReviewError(category)


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class MapPayload(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.body = []

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("id") == "map-data":
            self.active = True

    def handle_endtag(self, tag):
        if tag == "script":
            self.active = False

    def handle_data(self, data):
        if self.active:
            self.body.append(data)


class Review:
    def __init__(self, directory):
        self.directory = directory.resolve()
        require(self.directory == Path("/Volumes/FairbanksMigration/performance")
                and os.path.ismount(self.directory.parent), "encrypted_operator_volume_required")
        for name in ("operator.json", "credentials.json", "cloudflare.json"):
            file = self.directory / name
            require(not file.is_symlink() and file.is_file() and file.stat().st_mode & 0o777 == 0o600,
                    "operator_file_permissions")
        self.operator = json.loads((directory / "operator.json").read_text())
        self.credentials = json.loads((directory / "credentials.json").read_text())
        bound = json.loads((directory / "cloudflare.json").read_text())
        require(self.operator["branchName"] == BRANCH and bound["host"] == HOST, "operator_target")
        url = parse.urlsplit(self.operator["ownerDsn"])
        require(url.scheme in ("postgresql", "postgres") and url.hostname.endswith(".neon.tech")
                and url.path == "/" + DB and url.username == "fairbanks_staging_owner", "database_target")
        self.pg = dict(os.environ, PGHOST=url.hostname, PGPORT=str(url.port or 5432),
                       PGDATABASE=DB, PGUSER=url.username, PGPASSWORD=parse.unquote(url.password),
                       PGSSLMODE="verify-full", PGSSLROOTCERT=CERT, PGCHANNELBINDING="require",
                       PGCONNECT_TIMEOUT="12", PGAPPNAME="fairbanks-publication-review")
        context = ssl.create_default_context(cafile=CERT)
        self.http = request.build_opener(request.HTTPSHandler(context=context), NoRedirect())
        self.manifest = self.directory / "publication-review-fixture.json"

    def sql(self, query, *, write=False, rollback=False):
        mode = "" if write else " READ ONLY"
        script = f"BEGIN{mode};\nSET LOCAL statement_timeout='18s';\nSET LOCAL lock_timeout='4s';\n" + GUARD + query
        script += "\nROLLBACK;" if rollback else "\nCOMMIT;"
        result = subprocess.run(["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
                                 "-v", "VERBOSITY=sqlstate"], input=script, env=self.pg,
                                text=True, capture_output=True, timeout=30)
        if result.returncode:
            state = re.search(r"ERROR:\s+([A-Z0-9]{5})\b", result.stderr)
            raise ReviewError("database_" + (state.group(1) if state else "failure"))
        return result.stdout.strip()

    def fetch(self, path, *, headers=None, post=False):
        r = request.Request("https://" + HOST + path, data=b"" if post else None,
                            headers={"User-Agent": "Fairbanks-Publication/1.0", **(headers or {})})
        try:
            response = self.http.open(r, timeout=25)
        except error.HTTPError as exc:
            response = exc
        with response:
            return response.status, response.headers, response.read(2_000_000)

    def fence(self, nonce, action):
        code, _, _ = self.fetch("/_edge/fence", headers={
            "Authorization": "Bearer " + self.credentials["fence"],
            "X-Fence-Action": action, "X-Fence-Nonce": str(nonce)}, post=True)
        require(code == 204, "fence_" + action)

    def markers(self):
        status, headers, body = self.fetch("/map")
        require(status == 200 and "no-store" in headers.get("cache-control", ""), "map_response")
        p = MapPayload()
        p.feed(body.decode())
        data = json.loads("".join(p.body))
        require(set(data) == {"property", "types", "markers"}, "payload_keys")
        require(all(set(m) == {"id", "name", "latitude", "longitude", "status", "item_type_id"}
                    for m in data["markers"]), "marker_projection")
        return {str(uuid.UUID(m["id"])): m["name"] for m in data["markers"]}

    def catalog(self):
        checks = self.sql("""
SELECT json_build_array(
 (SELECT bool_and(NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb)
    FROM pg_roles WHERE rolname IN ('edge_reader','edge_encoder','edge_publisher')),
 NOT has_schema_privilege('edge_reader','public','usage'),
 NOT has_schema_privilege('edge_reader','edge','create'),
 NOT pg_has_role('edge_reader','edge_publisher','member'),
 NOT has_column_privilege('edge_reader','public.properties','puck_pages_draft','select'),
 NOT has_function_privilege('edge_reader','edge.public_media(text)','execute'),
 has_function_privilege('edge_reader','edge.public_snapshot()','execute'),
 has_function_privilege('edge_encoder','edge.public_media(text)','execute'),
 (SELECT bool_and(c.relrowsecurity AND c.relowner <> 'edge_publisher'::regrole)
    FROM pg_class c WHERE oid IN ('public.properties'::regclass,'public.items'::regclass,
      'public.vault_items'::regclass,'public.vault_item_property_exclusions'::regclass,
      'storage.objects'::regclass,'storage.buckets'::regclass,'edge.site'::regclass)),
 NOT EXISTS (SELECT FROM pg_tables WHERE schemaname IN ('auth','public','storage','edge')
   AND has_table_privilege('edge_reader',format('%I.%I',schemaname,tablename),'INSERT,UPDATE,DELETE'))
);
""")
        assert_all(checks, "reader_permissions")
        require(self.fetch("/")[0] == 200, "landing_status")

    def rollback_cases(self):
        statements = """
CREATE TEMP TABLE review_scope ON COMMIT DROP AS SELECT (edge.public_snapshot()#>>'{property,id}')::uuid id;
UPDATE public.properties p SET puck_pages_draft='{"reviewOnly":"draft-review-sentinel"}',
 puck_root_draft='{"reviewOnly":"draft-review-sentinel"}'
 FROM review_scope s WHERE p.id=s.id;
SELECT edge.public_snapshot()::text NOT LIKE '%draft-review-sentinel%';
UPDATE public.property_access_config a SET anon_can_view_map=true, anon_can_view_items=false
 FROM review_scope s WHERE a.property_id=s.id;
SELECT (edge.public_snapshot()#>>'{property,mapAllowed}')::boolean AND
  jsonb_array_length(edge.public_snapshot()->'markers')=0;
UPDATE public.property_access_config a SET anon_can_view_map=false
 FROM review_scope s WHERE a.property_id=s.id;
SELECT NOT (edge.public_snapshot()#>>'{property,mapAllowed}')::boolean AND
  (edge.public_snapshot()#>>'{property,lat}')::numeric=0 AND
  (edge.public_snapshot()#>>'{property,lng}')::numeric=0;
UPDATE public.property_access_config a SET password_protected=true FROM review_scope s WHERE a.property_id=s.id;
SELECT edge.public_snapshot() IS NULL;
UPDATE public.property_access_config a SET password_protected=false,anon_can_view_map=true,anon_can_view_items=true
 FROM review_scope s WHERE a.property_id=s.id;
UPDATE public.properties p SET puck_pages=p.puck_pages-'/' FROM review_scope s WHERE p.id=s.id;
SELECT NOT (edge.public_snapshot()#>>'{landing,published}')::boolean;
UPDATE public.properties p SET is_publicly_listed=false FROM review_scope s WHERE p.id=s.id;
SELECT edge.public_snapshot() IS NULL;
"""
        require(self.sql(statements, write=True, rollback=True).splitlines() == ["t"] * 6,
                "transaction_publication_cases")

    def rollback_media(self):
        # Work only against the currently rendered page, its authorized encoder
        # reference and the dedicated clone. All referenced object names stay in SQL.
        checks = self.sql("""
CREATE TEMP TABLE review_media ON COMMIT DROP AS
 SELECT m->>'id' id, edge.public_media(m->>'id')->>'bucket' bucket,
 (edge.public_snapshot()#>>'{property,id}')::uuid property_id
 FROM jsonb_array_elements(edge.public_snapshot()->'media') m LIMIT 1;
SELECT count(*)=1 AND bool_and(bucket IN ('landing-assets','vault-public')) FROM review_media;
SELECT edge.safe_href('"/about"'::jsonb)='/about'
 AND edge.safe_href('"/account"'::jsonb)=''
 AND edge.safe_href('"/about?draft=1"'::jsonb)='';
UPDATE storage.buckets b SET public=false FROM review_media m WHERE b.id=m.bucket;
SELECT edge.public_media(id) IS NULL AND NOT EXISTS (
 SELECT FROM jsonb_array_elements(edge.public_snapshot()->'media') asset WHERE asset->>'id'=m.id)
 FROM review_media m;
UPDATE storage.buckets b SET public=true FROM review_media m WHERE b.id=m.bucket;
SELECT edge.public_media(id) IS NOT NULL FROM review_media;
UPDATE public.properties p SET puck_pages=jsonb_build_object('/',jsonb_build_object('content','[]'::jsonb)),
 puck_root='{"content":[]}'::jsonb,logo_url=NULL FROM review_media m WHERE p.id=m.property_id;
UPDATE public.orgs o SET logo_url=NULL FROM edge.site s WHERE o.id=s.org_id;
SELECT edge.public_media(id) IS NULL AND jsonb_array_length(edge.public_snapshot()->'media')=0
 FROM review_media;
""", write=True, rollback=True)
        require(checks.splitlines() == ["t"] * 5, "transaction_media_cases")

    def new_manifest(self):
        value = {k: str(uuid.uuid4()) for k in ("item", "run", "first", "second")}
        with open(self.manifest, "x", opener=mode600) as f:
            json.dump(value, f)
            f.flush()
            os.fsync(f.fileno())
        return value

    def load(self):
        data = json.loads(self.manifest.read_text())
        require(set(data) == {"item", "run", "first", "second"}, "manifest_shape")
        return {k: str(uuid.UUID(v)) for k, v in data.items()}

    def cleanup(self, data):
        uid, tag = data["item"], "publication-review-" + data["run"]
        self.sql(f"""DELETE FROM public.items WHERE id='{uid}' AND description='{tag}';
            SELECT count(*)=0 FROM public.items WHERE id='{uid}';""", write=True)
        for key in ("first", "second"):
            self.fence(data[key], "end")
        require(self.sql(f"SELECT count(*)=0 FROM public.items WHERE id='{uid}';") == "t",
                "fixture_cleanup")
        self.manifest.unlink()

    def run(self):
        self.catalog()
        self.rollback_cases()
        self.rollback_media()
        before = self.markers()
        require(len(before) == 7, "baseline_markers")
        f = self.new_manifest()
        uid, tag = f["item"], "publication-review-" + f["run"]
        try:
            self.fence(f["first"], "begin")
            self.fence(f["second"], "begin")
            self.fence(f["first"], "end")
            require(self.fetch("/map")[0] == 503, "overlapping_fences")
            seed = next(iter(before))
            inserted = self.sql(f"""
INSERT INTO public.items(id,org_id,property_id,item_type_id,latitude,longitude,name,description,status)
 SELECT '{uid}',org_id,property_id,item_type_id,latitude,longitude,'Publication review A','{tag}','planned'
 FROM public.items WHERE id='{seed}' RETURNING 1;
""", write=True)
            require(inserted == "1", "fixture_insert")
            require(self.fetch("/map")[0] == 503, "pending_write_hidden")
            self.fence(f["second"], "end")
            items = self.markers()
            require(items.pop(uid, None) == "Publication review A" and items == before, "published_insert")
            updated = self.sql(f"""UPDATE public.items SET name='Publication review B'
                WHERE id='{uid}' AND description='{tag}' RETURNING 1;""", write=True)
            require(updated == "1", "fixture_update")
            started = time.monotonic()
            while True:
                items = self.markers()
                if items.get(uid) == "Publication review B":
                    break
                elapsed = time.monotonic() - started
                require(elapsed < 56, "lease_visibility_timeout")
                time.sleep(min(6, 56 - elapsed))
            elapsed = time.monotonic() - started
            require(elapsed < 60, "lease_visibility_slo")
        finally:
            self.cleanup(f)
        require(self.markers() == before, "deletion_original_markers")
        return {"original_markers": len(before), "direct_edit_visible_seconds": round(elapsed, 2),
                "two_simultaneous_fences": True, "zero_retained_fixtures": True,
                "rollback_publication_checks": 6, "rollback_media_checks": 5, "reader_privilege_checks": 10}


def mode600(path, flags):
    return os.open(path, flags, 0o600)


def assert_all(value, category):
    values = json.loads(value)
    require(bool(values) and all(x is True for x in values), category)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--operator-dir", required=True, type=Path)
    parser.add_argument("--cleanup-only", action="store_true")
    args = parser.parse_args()
    review = Review(args.operator_dir)
    if args.cleanup_only:
        review.cleanup(review.load())
        return {"zero_retained_fixtures": True}
    return review.run()


if __name__ == "__main__":
    try:
        print(json.dumps(main(), sort_keys=True))
    except Exception as exc:
        print(json.dumps({"failed": str(exc) if isinstance(exc, ReviewError) else type(exc).__name__}))
        sys.exit(1)
