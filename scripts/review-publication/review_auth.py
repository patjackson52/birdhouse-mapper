#!/usr/bin/env python3
"""Review actual Auth/REST/Storage on the dedicated performance deployment only."""
import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import sys
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from urllib import error, parse, request

from review_edge import HOST, Review, ReviewError, mode600, require

API = "https://fairbanks-compat-perf-89400879355.us-east1.run.app"
WEB = "https://" + HOST


def uid(value):
    return str(uuid.UUID(str(value)))


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def atomic(path, value):
    staging = path.with_name(path.name + "." + secrets.token_hex(6))
    try:
        with open(staging, "x", opener=mode600) as f:
            json.dump(value, f, separators=(",", ":"))
            f.flush()
            os.fsync(f.fileno())
        os.replace(staging, path)
    finally:
        staging.unlink(missing_ok=True)


def unpack(token):
    middle = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(middle + "=" * (-len(middle) % 4)))


class AuthReview(Review):
    def __init__(self, directory):
        super().__init__(directory)
        self.state_path = self.directory / "auth-review-fixtures.json"
        self.storage_path = self.directory / "review-admin-storage.json"
        self.state = None
        if self.state_path.exists():
            require(not self.state_path.is_symlink() and self.state_path.stat().st_mode & 0o777 == 0o600,
                    "unsafe_fixture_file")
            self.state = json.loads(self.state_path.read_text())
            require(self.state["api"] == API and self.state["host"] == HOST, "fixture_target")
            require(uid(self.state["run"]) == self.state["run"], "fixture_tag")

    def save(self):
        atomic(self.state_path, self.state)

    def call(self, method, route, *, token=None, body=None, service=False, public=False, headers=None):
        require(route.startswith(("/auth/v1/", "/rest/v1/", "/storage/v1/")), "unsafe_api_route")
        key = self.credentials["service" if service else "anon"]
        http_headers = {"User-Agent": "Fairbanks-Publication/1.0", "Accept-Encoding": "identity"}
        if not public:
            http_headers.update({"apikey": key, "Authorization": "Bearer " + (token or key)})
        http_headers.update(headers or {})
        if body is not None:
            http_headers["Content-Type"] = "application/json"
        req = request.Request(API + route, method=method, headers=http_headers,
                              data=None if body is None else json.dumps(body).encode())
        try:
            resp = self.http.open(req, timeout=80)
        except error.HTTPError as exc:
            resp = exc
        with resp:
            return resp.status, resp.read(11_000_000), resp.headers

    def baseline(self):
        return json.loads(self.sql("""
SELECT json_build_object(
 'original_subjects', (SELECT md5(string_agg(id::text,',' ORDER BY id)) FROM auth.users),
 'original_provider_ids',(SELECT md5(string_agg(concat_ws(':',id,user_id,provider,provider_id),',' ORDER BY id))
   FROM auth.identities),
 'original_markers',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY i.id)) FROM public.items i),
 'users',(SELECT count(*) FROM auth.users), 'identities',(SELECT count(*) FROM auth.identities),
 'markers',(SELECT count(*) FROM public.items), 'updates',(SELECT count(*) FROM public.item_updates),
 'profiles',(SELECT count(*) FROM public.users), 'memberships',(SELECT count(*) FROM public.org_memberships),
 'property_memberships',(SELECT count(*) FROM public.property_memberships),
 'objects',(SELECT count(*) FROM storage.objects), 'buckets',(SELECT count(*) FROM storage.buckets),
 'storage_policies',(SELECT count(*) FROM pg_policies WHERE schemaname='storage'));
"""))

    def prepare(self):
        require(self.state is None, "fixture_manifest_already_exists")
        scoped = self.sql("SELECT org_id,(edge.public_snapshot()#>>'{property,id}')::uuid FROM edge.site;")
        org, prop = map(uid, scoped.split("|"))
        run = str(uuid.uuid4())
        self.state = {"run": run, "api": API, "host": HOST, "org_id": org, "property_id": prop,
                      "marker": str(uuid.uuid4()), "baseline": self.baseline()}
        for label in ("admin", "viewer"):
            self.state[label] = {"id": str(uuid.uuid4()), "email": f"perf-{label}-{run}@example.invalid",
                                 "password": secrets.token_urlsafe(32)}
        require(self.state["baseline"]["users"] == 3 and self.state["baseline"]["markers"] == 7,
                "unexpected_baseline")
        self.save()
        for label in ("admin", "viewer"):
            self.login(label)
            self.add_membership(label)
        self.write_browser_state()
        return {"accounts": 2, "real_password_grants": 2, "real_refreshes": 2,
                "scoped_memberships": 2, "browser_session_ready": True}

    def login(self, label):
        u = self.state[label]
        run = self.state["run"]
        user_id = uid(u["id"])
        require(u["email"] == f"perf-{label}-{run}@example.invalid", "fixture_email")
        status, raw, _ = self.call("POST", "/auth/v1/admin/users", service=True,
            body={"email": u["email"], "password": u["password"], "id": user_id, "email_confirm": True,
                  "user_metadata": {"perf_review": run, "display_name": "Performance " + label}})
        require(status in (200, 201), "fixture_create_http_" + str(status))
        created = json.loads(raw)
        require(created["email"] == u["email"] and created["user_metadata"].get("perf_review") == run,
                "wrong_created_subject")
        u["id"] = uid(created["id"])
        self.save()
        status, raw, _ = self.call("POST", "/auth/v1/token?grant_type=password",
                                    body={"email": u["email"], "password": u["password"]})
        require(status == 200, "password_grant_http_" + str(status))
        original = json.loads(raw)
        require(original["user"]["id"] == u["id"], "password_subject")
        status, raw, _ = self.call("POST", "/auth/v1/token?grant_type=refresh_token",
                                    body={"refresh_token": original["refresh_token"]})
        require(status == 200, "refresh_http_" + str(status))
        s = json.loads(raw)
        claims = unpack(s["access_token"])
        require(claims["sub"] == u["id"] and claims["role"] == "authenticated"
                and uid(claims["session_id"]) == unpack(original["access_token"])["session_id"],
                "refresh_subject_or_session")
        status, raw, _ = self.call("GET", "/auth/v1/user", token=s["access_token"])
        user = json.loads(raw)
        require(status == 200 and user.get("id") == u["id"] and user.get("email") == u["email"]
                and user["user_metadata"].get("perf_review") == run, "user_endpoint")
        u["session"] = s
        self.save()

    def add_membership(self, label):
        u = self.state[label]
        role = "org_admin" if label == "admin" else "viewer"
        org, prop = map(uid, (self.state["org_id"], self.state["property_id"]))
        inserted = self.sql(f"""
INSERT INTO public.org_memberships(org_id,user_id,role_id,status,joined_at,is_primary_org,default_property_id)
 SELECT r.org_id,a.id,r.id,'active',now(),true,'{prop}' FROM public.roles r JOIN auth.users a
 ON a.id='{uid(u["id"])}' AND a.email={literal(u["email"])} AND a.raw_user_meta_data->>'perf_review'={literal(self.state["run"])}
 WHERE r.org_id='{org}' AND r.base_role='{role}' AND r.is_system_role
 AND EXISTS (SELECT FROM public.properties p WHERE p.id='{prop}' AND p.org_id=r.org_id)
 ORDER BY r.sort_order,r.id LIMIT 1 RETURNING 1;
""", write=True)
        require(inserted == "1", "membership_" + label)

    def write_browser_state(self, session=None, path=None):
        # The installed @supabase/ssr encodes the session with base64url and
        # splits at 3180 cookie-safe characters. A real rotated token is retained.
        s = session or self.state["admin"]["session"]
        value = "base64-" + base64.urlsafe_b64encode(json.dumps(s, separators=(",", ":")).encode()).decode().rstrip("=")
        key = "sb-" + parse.urlsplit(API).hostname.split(".")[0] + "-auth-token"
        parts = [value[n:n + 3180] for n in range(0, len(value), 3180)]
        atomic(path or self.storage_path, {"cookies": [
            {"name": key if len(parts) == 1 else f"{key}.{i}", "value": part, "domain": HOST, "path": "/",
             "expires": int(time.time()) + 7 * 86400, "httpOnly": False, "secure": True, "sameSite": "Lax"}
            for i, part in enumerate(parts)], "origins": []})

    def role_review(self):
        st, _, _ = self.call("GET", "/rest/v1/properties?select=puck_pages_draft&limit=0")
        draft_status = st
        require(st in (401, 403), "anonymous_drafts_" + str(st))
        st, raw, _ = self.call("GET", "/rest/v1/properties?select=id&limit=100")
        require(st == 200 and self.state["property_id"] in {r["id"] for r in json.loads(raw)},
                "anonymous_public_property")
        admin, viewer = [self.state[k]["session"]["access_token"] for k in ("admin", "viewer")]
        marker = uid(self.state["marker"])
        tag = "publication-review-" + self.state["run"]
        source = json.loads(self.sql("SELECT (edge.public_snapshot()->'markers')->0;"))
        row = {"id": marker, "name": "Scoped performance review", "description": tag, "status": "planned",
               "org_id": self.state["org_id"], "property_id": self.state["property_id"],
               "latitude": source["latitude"], "longitude": source["longitude"],
               "item_type_id": source["item_type_id"], "created_by": self.state["admin"]["id"]}
        st, _, _ = self.call("POST", "/rest/v1/items", token=admin, body=row)
        require(st in (200, 201, 204), "admin_marker_create_" + str(st))
        route = "/rest/v1/items?id=eq." + marker + "&select=id,name"
        for tok in (admin, viewer):
            st, raw, _ = self.call("GET", route, token=tok)
            require(st == 200 and [x["id"] for x in json.loads(raw)] == [marker], "scoped_visible")
        h = {"Prefer": "return=representation"}
        st, raw, _ = self.call("PATCH", route, token=admin, body={"name": "Scoped edit verified"}, headers=h)
        require(st == 200 and json.loads(raw)[0]["id"] == marker, "admin_marker_edit")
        require(self.markers().get(marker) == "Scoped edit verified", "gateway_fence_updates_publication")
        st, raw, _ = self.call("PATCH", route, token=viewer, body={"name": "Viewer edit test"}, headers=h)
        require(st in (401, 403) or (st == 200 and json.loads(raw) == []), "viewer_edit_policy")
        st, raw, _ = self.call("GET", route, token=admin)
        require(st == 200 and json.loads(raw)[0]["name"] == "Scoped edit verified", "admin_edit_preserved")
        st, _, _ = self.call("DELETE", route, token=admin)
        require(st in (200, 204) and marker not in self.markers(), "gateway_fence_removes_publication")
        return {"anon_draft_http": draft_status, "admin_edit": True, "viewer_edit_denied": True,
                "gateway_edit_and_delete_visible": True}

    def google(self):
        callback = WEB + "/api/auth/callback"
        st, _, headers = self.call("GET", "/auth/v1/authorize?provider=google&redirect_to=" + parse.quote(callback, safe=""))
        dest = parse.urlsplit(headers.get("location", ""))
        require(st in (302, 303, 307) and dest.scheme == "https" and dest.hostname == "accounts.google.com"
                and parse.parse_qs(dest.query).get("redirect_uri") == [API + "/auth/v1/callback"],
                "google_redirect_configuration")
        return {"google_authorization_redirect": st}

    def storage(self):
        require((self.directory / "log-exclusion-verified.json").is_file(), "privacy_exclusion_record")
        rows = json.loads(self.sql("""
WITH candidates AS (
 SELECT b.public,o.bucket_id,o.name,o.metadata, row_number() OVER(PARTITION BY b.public
 ORDER BY (o.metadata->>'size')::int,o.id) n FROM storage.objects o JOIN storage.buckets b ON b.id=o.bucket_id
 WHERE o.archived_at IS NULL AND NOT COALESCE(o.is_delete_marker,false) AND
 (o.metadata->>'size')::int BETWEEN 1 AND 10000000 AND
 (b.public OR (b.id IN ('vault-private','ai-context') AND split_part(o.name,'/',1)=(SELECT org_id::text FROM edge.site))))
SELECT json_agg(json_build_object('public',public,'bucket',bucket_id,'name',name,'size',metadata->>'size',
 'etag',coalesce(metadata->>'eTag',metadata->>'etag'))) FROM candidates WHERE n=1;
"""))
        require(len(rows) == 2 and {r["public"] for r in rows} == {True, False}, "storage_sample_count")
        token = self.state["admin"]["session"]["access_token"]
        files = 0
        for row in rows:
            pieces = [row["bucket"], *row["name"].split("/")]
            require(all(p not in ("", ".", "..") for p in pieces), "storage_sample_path")
            key = "/".join(parse.quote(p, safe="") for p in pieces)
            size = int(row["size"])
            if row["public"]:
                st, raw, _ = self.call("GET", "/storage/v1/object/public/" + key, public=True)
                require(st == 200 and len(raw) == size, "public_object")
            else:
                st, _, _ = self.call("GET", "/storage/v1/object/authenticated/" + key)
                require(st in (400, 401, 403, 404), "private_anonymous_denial")
                st, _, _ = self.call("GET", "/storage/v1/object/public/" + key, public=True)
                require(st in (400, 401, 403, 404), "private_public_route_denial")
                st, raw, _ = self.call("GET", "/storage/v1/object/authenticated/" + key, token=token)
                require(st == 200 and len(raw) == size, "private_admin_read")
                st, signed, _ = self.call("POST", "/storage/v1/object/sign/" + key, token=token, body={"expiresIn": 60})
                require(st == 200, "private_sign")
                dest = parse.urlsplit(json.loads(signed)["signedURL"])
                require(not dest.netloc and not dest.scheme and parse.unquote(dest.path) == parse.unquote("/object/sign/" + key)
                        and parse.parse_qs(dest.query).get("token"), "signed_target")
                st, body, _ = self.call("GET", "/storage/v1" + dest.path + "?" + dest.query, public=True)
                require(st == 200 and body == raw, "signed_bytes")
            # An unmultiparted R2/S3 ETag represents the object's MD5, external to this read.
            etag = str(row["etag"] or "").strip('"').lower()
            require(re.fullmatch(r"[a-f0-9]{32}", etag) and hashlib.md5(raw).hexdigest() == etag,
                    "storage_metadata_checksum")
            files += 1
        return {"stored_checksums_matched": files, "private_signed_bytes_match": True, "anonymous_private_denied": True}

    def offline(self, sw=False):
        require(self.state and self.state["viewer"].get("removed"), "complete_role_tests_first")
        u = self.state["admin"]
        if sw:
            warm = json.loads((self.directory / "review-warm-admin-storage.json").read_text())
            chunks = sorted(warm["cookies"], key=lambda c: c["name"])
            require(all(c["domain"] == HOST for c in chunks), "warm_cookie_scope")
            encoded = "".join(c["value"] for c in chunks).removeprefix("base64-")
            session = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
            if int(session["expires_at"]) <= time.time() + 360:
                session = self.new_admin_session()
        else:
            st, raw, _ = self.call("POST", "/auth/v1/token?grant_type=password",
                                    body={"email": u["email"], "password": u["password"]})
            require(st == 200, "editor_password_grant")
            session = json.loads(raw)
        require(session["user"]["id"] == u["id"] and unpack(session["access_token"])["session_id"] !=
                unpack(u["session"]["access_token"])["session_id"], "editor_separate_session")
        token = session["access_token"]
        item = uid(self.state["marker"])
        scope = uid(self.state["property_id"])
        seed = json.loads(self.sql("SELECT (edge.public_snapshot()->'markers')->0;"))
        tag = "publication-review-" + self.state["run"]
        before, after = "Disposable offline review", "Offline replay confirmed"
        fixture = {"id": item, "org_id": self.state["org_id"], "property_id": scope,
                   "item_type_id": seed["item_type_id"], "latitude": seed["latitude"], "longitude": seed["longitude"],
                   "name": before, "description": tag, "created_by": u["id"], "status": "planned"}
        cached = self.markers()
        require(len(cached) == 7 and item not in cached, "offline_fixture_baseline")
        st, _, _ = self.call("POST", "/rest/v1/items", token=token, body=fixture)
        require(st == 201, "offline_fixture_insert")
        route = "/rest/v1/items?id=eq." + item + "&created_by=eq." + uid(u["id"]) + "&select=id,name"
        try:
            with tempfile.TemporaryDirectory(dir=self.directory) as tmp:
                scratch = Path(tmp)
                self.write_browser_state(session, scratch / "session.json")
                prop_slug = self.sql(f"SELECT slug FROM public.properties WHERE id='{scope}';")
                config = {"host": HOST, "api": API, "slug": prop_slug, "item": item, "actor": u["id"],
                          "expectedBefore": before, "expectedAfter": after}
                if sw:
                    secondary = self.sql(f"SELECT k FROM public.properties p CROSS JOIN LATERAL jsonb_object_keys(p.puck_pages) k WHERE p.id='{scope}' AND k~'^/[a-z][a-z0-9-]*/?$' ORDER BY k LIMIT 1;")
                    approved = self.sql("SELECT edge.public_snapshot()#>>'{media,0,id}';")
                    require(re.fullmatch(r"/[a-z][a-z0-9-]*/?", secondary) and re.fullmatch("[a-f0-9]{64}", approved), "fixture_secondary_and_media")
                    config["sw"] = {"secondary": secondary, "active": "/_edge/asset/" + approved,
                                    "retired": "/_edge/asset/" + secrets.token_hex(32)}
                atomic(scratch / "config.json", config)
                try:
                    result = subprocess.run(["node", str(Path(__file__).with_name("offline-browser.mjs")), tmp],
                        capture_output=True, text=True, timeout=360, env={**os.environ, "TMPDIR": tmp})
                except subprocess.TimeoutExpired:
                    phase_file = scratch / "phase"
                    phase = phase_file.read_text() if phase_file.is_file() else "start"
                    raise ReviewError("timeout_" + (phase if re.fullmatch("[a-z_]+", phase) else "browser")) from None
                if result.returncode:
                    try:
                        phase = json.loads(result.stdout.strip().splitlines()[-1])["failed"]
                    except (ValueError, IndexError, KeyError):
                        phase = "browser_runtime"
                    require(False, phase if re.fullmatch("[a-z_]+", phase) else "browser_runtime")
            stats = json.loads(result.stdout.strip().splitlines()[-1])
            st, data, _ = self.call("GET", route, token=token)
            require(st == 200 and json.loads(data) == [{"id": item, "name": after}], "offline_server_reconciled")
        finally:
            st, _, _ = self.call("DELETE", route, token=token)
            require(st in (200, 204), "offline_fixture_delete")
        require(self.markers() == cached, "offline_final_markers")
        return {"actual_offline_form_edit": True, "queue_survived_public_visit": True,
                "anonymous_snapshot_ignored_local_private_state": True, "server_reconciled": True,
                "original_markers": len(cached), "browser_closed": True, **stats}

    def benchmarks(self, oauth_start, oauth_end):
        from datetime import datetime, timezone
        require(isinstance(oauth_start, str) and isinstance(oauth_end, str), "oauth_test_window_required")
        begin = datetime.fromisoformat(oauth_start).astimezone(timezone.utc)
        end = datetime.fromisoformat(oauth_end).astimezone(timezone.utc)
        require(0 < (end - begin).total_seconds() <= 900, "specific_oauth_test_window_required")
        require(self.state and self.state["viewer"].get("removed"), "viewer_cleanup_required")
        u = self.state["admin"]
        candidates = json.loads(self.sql(f"""
SELECT coalesce(json_agg(json_build_object('session',s.id,'subject',s.user_id,'created',s.created_at)),'[]')
 FROM auth.sessions s JOIN auth.users a ON a.id=s.user_id
 WHERE s.created_at BETWEEN {literal(begin.isoformat())}::timestamptz AND {literal(end.isoformat())}::timestamptz
 AND a.raw_user_meta_data->>'perf_review' IS NULL
 AND EXISTS (SELECT FROM auth.mfa_amr_claims am WHERE am.session_id=s.id AND am.authentication_method='oauth')
 AND EXISTS (SELECT FROM auth.identities i WHERE i.user_id=s.user_id AND i.provider='google');
"""))
        require(len(candidates) == 1, "human_oauth_session_not_unique_in_window")
        self.state["human_oauth_test"] = candidates[0]
        self.state.setdefault("qr_slug", "review-" + uuid.uuid4().hex[:20])
        self.save()
        slug, tag = self.state["qr_slug"], self.state["run"]
        org, prop = uid(self.state["org_id"]), uid(self.state["property_id"])
        qr = self.sql(f"""
INSERT INTO public.redirects(slug,org_id,property_id,destination_url,label)
 VALUES({literal(slug)},'{org}','{prop}','/',{literal(tag)}) ON CONFLICT(slug) DO NOTHING;
SELECT count(*)=1 FROM public.redirects WHERE slug={literal(slug)} AND org_id='{org}' AND property_id='{prop}'
 AND label={literal(tag)} AND destination_url='/';
""", write=True)
        require(qr == "t", "synthetic_qr_scope")
        # This encrypted sibling is also used by the independent performance reviewer.
        qr_path = self.directory.parent / "tmp" / "perf-experiment-qr.json"
        require(qr_path.parent.is_dir(), "encrypted_tmp_required")
        atomic(qr_path, {"qrPath": "/go/" + slug})
        self.warm()
        return {"synthetic_qr_ready": True, "warm_admin_cookie_ready": True, "distinct_admin_session": True,
                "human_oauth_session_uniquely_scoped": True}

    def new_admin_session(self):
        u = self.state["admin"]
        st, raw, _ = self.call("POST", "/auth/v1/token?grant_type=password",
                                body={"email": u["email"], "password": u["password"]})
        require(st == 200, "warm_password_grant")
        warm = json.loads(raw)
        require(warm["user"]["id"] == u["id"] and warm["user"]["user_metadata"].get("perf_review") == self.state["run"]
                and unpack(warm["access_token"])["session_id"] != unpack(u["session"]["access_token"])["session_id"],
                "warm_separate_session")
        return warm

    def warm(self):
        self.write_browser_state(self.new_admin_session(), self.directory / "review-warm-admin-storage.json")
        return {"warm_admin_cookie_ready": True, "distinct_admin_session": True}

    def clear_benchmarks(self):
        human = self.state.get("human_oauth_test")
        if not human:
            return
        sid, sub = uid(human["session"]), uid(human["subject"])
        slug = self.state["qr_slug"]
        require(re.fullmatch(r"review-[a-f0-9]{20}", slug), "qr_cleanup_guard")
        org, prop = uid(self.state["org_id"]), uid(self.state["property_id"])
        deleted = self.sql(f"""
CREATE TEMP TABLE review_other_sessions ON COMMIT DROP AS SELECT id,user_id FROM auth.sessions WHERE id<>'{sid}';
CREATE TEMP TABLE review_human_identity ON COMMIT DROP AS SELECT id,user_id,provider,provider_id FROM auth.identities
 WHERE user_id='{sub}';
DO $$ BEGIN IF NOT EXISTS (SELECT FROM auth.users a JOIN auth.sessions s ON s.user_id=a.id
 WHERE s.id='{sid}' AND a.id='{sub}' AND a.raw_user_meta_data->>'perf_review' IS NULL
 AND s.created_at={literal(human["created"])}::timestamptz AND EXISTS (SELECT FROM auth.mfa_amr_claims m
 WHERE m.session_id=s.id AND m.authentication_method='oauth')) OR NOT EXISTS
 (SELECT FROM review_human_identity WHERE provider='google') THEN RAISE EXCEPTION 'OAuth test scope'; END IF; END $$;
DELETE FROM auth.refresh_tokens WHERE session_id='{sid}' AND user_id::text='{sub}';
DELETE FROM auth.sessions WHERE id='{sid}' AND user_id='{sub}';
DELETE FROM public.redirects WHERE slug={literal(slug)} AND label={literal(self.state["run"])}
 AND org_id='{org}' AND property_id='{prop}' AND destination_url='/';
DO $$ BEGIN IF NOT EXISTS(SELECT FROM public.users WHERE id='{sub}') OR NOT EXISTS(SELECT FROM auth.users WHERE id='{sub}')
 OR EXISTS(SELECT FROM auth.refresh_tokens WHERE session_id='{sid}')
 OR EXISTS(SELECT FROM auth.sessions WHERE id='{sid}')
 OR EXISTS(SELECT * FROM review_other_sessions EXCEPT SELECT id,user_id FROM auth.sessions)
 OR EXISTS(SELECT * FROM review_human_identity EXCEPT SELECT id,user_id,provider,provider_id FROM auth.identities)
 OR EXISTS(SELECT FROM public.redirects WHERE slug={literal(slug)})
 OR EXISTS(SELECT FROM public.redirect_scans WHERE redirect_slug={literal(slug)})
 THEN RAISE EXCEPTION 'Cleanup preservation assertion'; END IF; END $$;
SELECT true;
""", write=True)
        require(deleted == "t", "benchmark_cleanup")
        self.state.pop("human_oauth_test")
        self.state.pop("qr_slug")
        self.save()
        (self.directory.parent / "tmp" / "perf-experiment-qr.json").unlink(missing_ok=True)
        (self.directory / "review-warm-admin-storage.json").unlink(missing_ok=True)

    def remove_user(self, label):
        u = self.state[label]
        person = uid(u["id"])
        org = uid(self.state["org_id"])
        run = uid(self.state["run"])
        email = f"perf-{label}-{run}@example.invalid"
        require(u["email"] == email, "cleanup_email")
        result = self.sql(f"""
DO $$ BEGIN IF NOT EXISTS(SELECT FROM auth.users WHERE id='{person}' AND email={literal(email)}
 AND raw_user_meta_data->>'perf_review'='{run}' AND role='authenticated')
 OR EXISTS(SELECT FROM public.org_memberships WHERE user_id='{person}' AND org_id<>'{org}')
 OR EXISTS(SELECT FROM public.audit_log WHERE target_author_user_id='{person}'
 AND actor_user_id IS DISTINCT FROM '{person}'::uuid)
 THEN RAISE EXCEPTION 'Fixture cleanup guard'; END IF; END $$;
DELETE FROM public.items WHERE id='{uid(self.state["marker"])}' AND created_by='{person}'
 AND org_id='{org}' AND description={literal("publication-review-" + run)};
DELETE FROM public.audit_log WHERE actor_user_id='{person}';
DELETE FROM public.property_memberships WHERE user_id='{person}' AND org_id='{org}';
DELETE FROM public.org_memberships WHERE user_id='{person}' AND org_id='{org}';
DELETE FROM auth.one_time_tokens WHERE user_id='{person}';
DELETE FROM auth.flow_state WHERE user_id='{person}';
DELETE FROM auth.refresh_tokens WHERE user_id::text='{person}' OR session_id IN (SELECT id FROM auth.sessions WHERE user_id='{person}');
DELETE FROM auth.sessions WHERE user_id='{person}';
DELETE FROM auth.identities WHERE user_id='{person}';
DELETE FROM auth.users WHERE id='{person}' AND email={literal(email)} AND raw_user_meta_data->>'perf_review'='{run}';
DELETE FROM public.users WHERE id='{person}' AND email={literal(email)};
SELECT NOT EXISTS(SELECT FROM auth.users WHERE id='{person}') AND NOT EXISTS(SELECT FROM public.users WHERE id='{person}')
 AND NOT EXISTS(SELECT FROM auth.sessions WHERE user_id='{person}')
 AND NOT EXISTS(SELECT FROM public.org_memberships WHERE user_id='{person}');
""", write=True)
        require(result == "t", "cleanup_incomplete")
        u.clear()
        u["removed"] = True
        self.save()

    def verify(self):
        require(self.state and self.state.get("viewer", {}).get("session"), "missing_fixtures")
        results = {**self.google(), **self.role_review(), **self.storage()}
        self.remove_user("viewer")
        results["retained_admin"] = True
        results["viewer_removed"] = True
        return results

    def finish(self):
        require(self.state and self.state["viewer"].get("removed"), "viewer_still_present")
        self.clear_benchmarks()
        if not self.state["admin"].get("removed"):
            self.remove_user("admin")
        after = self.baseline()
        require(after == self.state["baseline"], "final_baseline_mismatch")
        self.storage_path.unlink(missing_ok=True)
        self.state_path.unlink()
        return {k: v for k, v in after.items() if not k.startswith("original_")} | {"original_ids_and_markers_match": True}


if __name__ == "__main__":
    try:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--operator-dir", required=True, type=Path)
        parser.add_argument("--oauth-start")
        parser.add_argument("--oauth-end")
        parser.add_argument("step", choices=("prepare", "verify", "offline", "sw", "benchmarks", "warm", "finish"))
        args = parser.parse_args()
        review = AuthReview(args.operator_dir)
        result = (review.benchmarks(args.oauth_start, args.oauth_end) if args.step == "benchmarks"
                  else review.offline(sw=True) if args.step == "sw" else getattr(review, args.step)())
        print(json.dumps(result, sort_keys=True))
    except Exception as exc:
        print(json.dumps({"failed": str(exc) if isinstance(exc, ReviewError) else type(exc).__name__}))
        sys.exit(1)
