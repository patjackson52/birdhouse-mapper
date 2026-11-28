#!/usr/bin/env python3
"""Verify offline account isolation through real Auth, REST and browser sessions."""
import argparse
import hashlib
import json
import os
import secrets
import selectors
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

from review_auth import API, AuthReview, atomic, literal, uid
from review_edge import HOST, ReviewError, require


class Accounts(AuthReview):
    def __init__(self, directory):
        super().__init__(directory)
        self.state_path = self.directory / "update-cache-account-review.json"
        self.state = None
        if self.state_path.exists():
            require(not self.state_path.is_symlink() and self.state_path.stat().st_mode & 0o777 == 0o600,
                    "account_manifest_permissions")
            self.state = json.loads(self.state_path.read_text())
            require(self.state["host"] == HOST and self.state["api"] == API and
                    uid(self.state["run"]) == self.state["run"], "account_manifest_target")

    def baseline(self):
        state = super().baseline()
        state.update(json.loads(self.sql("""
SELECT json_build_object(
 'properties',(SELECT count(*) FROM public.properties),
 'access_configs',(SELECT count(*) FROM public.property_access_config),
 'temporary_grants',(SELECT count(*) FROM public.temporary_access_grants),
 'audit_rows',(SELECT count(*) FROM public.audit_log),
 'existing_sessions',(SELECT md5(string_agg(id::text,',' ORDER BY id)) FROM auth.sessions));
""")))
        return state

    def start(self):
        require(self.state is None, "prior_account_test_needs_cleanup")
        run = str(uuid.uuid4())
        org = uid(self.sql("SELECT org_id FROM edge.site;"))
        self.state = {"run": run, "host": HOST, "api": API, "org_id": org, "baseline": self.baseline(),
                      "props": {}, "items": {}, "grant": str(uuid.uuid4()), "roles": {}}
        for key in ("a", "b", "shared"):
            self.state["props"][key] = str(uuid.uuid4())
            self.state["items"][key] = str(uuid.uuid4())
        # AuthReview's deletion routine also guards the original marker/scope.
        self.state.update(property_id=self.state["props"]["shared"], marker=self.state["items"]["shared"])
        for k in ("admin", "viewer"):
            self.state[k] = {"id": str(uuid.uuid4()), "email": f"cache-{k}-{run}@example.invalid",
                             "password": secrets.token_urlsafe(32)}
        self.save()
        for k in ("admin", "viewer"):
            self.login(k)
        self.seed()

    def seed(self):
        s = self.state
        tag, org = uid(s["run"]), uid(s["org_id"])
        a, b = uid(s["admin"]["id"]), uid(s["viewer"]["id"])
        types = uid(self.sql(f"SELECT id FROM public.item_types WHERE org_id='{org}' ORDER BY id LIMIT 1;"))
        for role, base in (("edit", "org_staff"), ("view", "viewer")):
            s["roles"][role] = uid(self.sql(f"SELECT id FROM public.roles WHERE org_id='{org}' AND base_role='{base}' AND is_system_role ORDER BY id LIMIT 1;"))
        self.save()
        calls = []
        for key in ("a", "b", "shared"):
            config = str(uuid.uuid5(uuid.UUID(tag), "config-" + key))
            prop, item, slug = uid(s["props"][key]), uid(s["items"][key]), f"review-{key}-{tag}"
            calls.append(f"""
INSERT INTO public.properties(id,org_id,name,slug,is_publicly_listed,map_default_lat,map_default_lng,map_default_zoom)
 VALUES('{prop}','{org}','Review {key}','{slug}',true,0,0,13);
INSERT INTO public.property_access_config(id,org_id,property_id,anon_access_enabled,anon_can_view_map,anon_can_view_items)
 VALUES('{config}','{org}','{prop}',true,false,false);
INSERT INTO public.items(id,org_id,property_id,item_type_id,latitude,longitude,name,description,status)
 VALUES('{item}','{org}','{prop}','{types}',0.02,0.02,'Review {key}','{tag}','active');
""")
            if key in ("a", "shared"):
                calls.append(f"""INSERT INTO public.property_memberships(org_id,property_id,user_id,role_id,note)
 VALUES('{org}','{prop}','{a}','{uid(s["roles"]["edit"])}','{tag}');""")
            if key == "shared":
                calls.append(f"""INSERT INTO public.property_memberships(org_id,property_id,user_id,role_id,note)
 VALUES('{org}','{prop}','{b}','{uid(s["roles"]["view"])}','{tag}');""")
        calls.append(f"""INSERT INTO public.temporary_access_grants(id,org_id,property_id,user_id,role_id,valid_until,note)
 VALUES('{uid(s["grant"])}','{org}','{uid(s["props"]["b"])}','{b}','{uid(s["roles"]["view"])}',now()+interval '1 hour','{tag}');""")
        self.sql("\n".join(calls), write=True)
        for user, allowed in (("admin", {"a", "shared"}), ("viewer", {"b", "shared"})):
            st, raw, _ = self.call("GET", "/rest/v1/items?description=eq." + tag + "&select=id",
                                    token=s[user]["session"]["access_token"])
            require(st == 200 and {x["id"] for x in json.loads(raw)} == {s["items"][k] for k in allowed},
                    "real_scoped_membership_" + user)
            token = s[user]["session"]["access_token"]
            for table, col in (("properties", "id"), ("property_access_config", "property_id")):
                status, result, _ = self.call("GET", f"/rest/v1/{table}?select=id&{col}=eq." + s["props"]["shared"],
                                              token=token)
                require(status == 200 and json.loads(result) == [], "ordinary_" + table + "_projection")
            for key in ("a", "b", "shared"):
                status, result, _ = self.call("POST", "/rest/v1/rpc/offline_field_scope", token=token,
                                              body={"p_property_id": s["props"][key]})
                require(status == 200 and ((json.loads(result) or {}).get("canSave") is True) == (key in allowed),
                        "property_entitlement_" + user)
            cookie_file = self.directory / (".account-review-" + user + ".json")
            try:
                self.write_browser_state(s[user]["session"], cookie_file)
                cookie = "; ".join(c["name"] + "=" + c["value"] for c in json.loads(cookie_file.read_text())["cookies"])
                result, headers, body = self.fetch("/api/offline-capability", headers={"Cookie": cookie})
                require(result == 200, "capability_" + user + "_http_" + str(result))
                require("no-store" in headers.get("cache-control", ""), "capability_cache")
                envelope = json.loads(body)
                require(envelope["subject"] == s[user]["id"] and envelope["sessionFingerprint"] ==
                        hashlib.sha256(s[user]["session"]["access_token"].encode()).hexdigest(), "capability_binding_" + user)
                require({cap["propertyId"] for cap in envelope["capabilities"]} == {s["props"][k] for k in allowed},
                        "capability_scope_count_" + str(len(envelope["capabilities"])) + "_" + user)
            finally:
                cookie_file.unlink(missing_ok=True)

    def control(self, stage):
        s = self.state
        org, p, a, tag = map(uid, (s["org_id"], s["props"]["a"], s["admin"]["id"], s["run"]))
        item = uid(s["items"]["a"])
        allowed = {"arm_expiry", "still_unreplayed", "downgrade", "restore", "replayed", "expire_profile"}
        require(stage in allowed, "unknown_browser_gate")
        if stage == "arm_expiry":
            return self.sql(f"""UPDATE public.temporary_access_grants SET valid_until=now()+interval '55 seconds'
 WHERE id='{uid(s["grant"])}' AND user_id='{uid(s["viewer"]["id"])}' AND note='{tag}'
 RETURNING (extract(epoch FROM valid_until)*1000)::bigint;""", write=True)
        if stage in ("still_unreplayed", "replayed"):
            expect = "Authorized offline edit" if stage == "replayed" else "Review a"
            status = "damaged" if stage == "replayed" else "active"
            require(self.sql(f"""SELECT name={literal(expect)} AND status={literal(status)} FROM public.items
 WHERE id='{item}' AND property_id='{p}' AND org_id='{org}' AND description='{tag}';""") == "t", "server_record_" + stage)
        if stage in ("downgrade", "restore"):
            role = uid(s["roles"]["view" if stage == "downgrade" else "edit"])
            require(self.sql(f"""UPDATE public.property_memberships SET role_id='{role}'
 WHERE org_id='{org}' AND property_id='{p}' AND user_id='{a}' AND note='{tag}' RETURNING 1;""", write=True) == "1",
                    stage + "_membership")
        if stage == "expire_profile":
            require(self.sql(f"""UPDATE public.users u SET is_temporary=true,session_expires_at=now()-interval '1 minute'
 WHERE u.id='{a}' AND EXISTS(SELECT FROM auth.users g WHERE g.id=u.id AND g.raw_user_meta_data->>'cache_review'='{tag}')
 RETURNING 1;""", write=True) == "1", "profile_expiry")
        return "ok"

    def browser(self):
        with tempfile.TemporaryDirectory(dir=self.directory) as tmp:
            scratch = Path(tmp)
            for k in ("admin", "viewer"):
                self.write_browser_state(self.state[k]["session"], scratch / (k + ".json"))
            s = self.state
            atomic(scratch / "config.json", {"host": HOST, "api": API, "run": s["run"], "props": s["props"],
                  "items": s["items"], "org": s["org_id"], "a": s["admin"]["id"], "b": s["viewer"]["id"]})
            proc = subprocess.Popen(["node", str(Path(__file__).with_name("account-browser.mjs")), tmp],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                env={**os.environ, "TMPDIR": tmp})
            try:
                with selectors.DefaultSelector() as poll:
                    poll.register(proc.stdout, selectors.EVENT_READ)
                    deadline = time.monotonic() + 370
                    while time.monotonic() < deadline:
                        require(bool(poll.select(max(.05, deadline-time.monotonic()))), "browser_deadline")
                        line = proc.stdout.readline()
                        require(bool(line), "browser_exit")
                        message = json.loads(line)
                        if "gate" in message:
                            value = self.control(message["gate"])
                            proc.stdin.write(json.dumps(value)+"\n")
                            proc.stdin.flush()
                            continue
                        if "failed" in message:
                            name = message["failed"]
                            raise ReviewError(name if name.replace("_", "").isalpha() else "browser_check")
                        require(message.get("passed") is True, "browser_protocol")
                        require(proc.wait(timeout=15) == 0, "browser_closure")
                        return message
                    raise ReviewError("browser_deadline")
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try: proc.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()

    def cleanup(self):
        s = self.state
        require(s and s["host"] == HOST and s["api"] == API, "account_cleanup_target")
        tag, org = uid(s["run"]), uid(s["org_id"])
        for key in ("a", "b", "shared"):
            prop, item = uid(s["props"][key]), uid(s["items"][key])
            config = str(uuid.uuid5(uuid.UUID(tag), "config-" + key))
            self.sql(f"""
DELETE FROM public.items WHERE id='{item}' AND org_id='{org}' AND property_id='{prop}' AND description='{tag}';
DELETE FROM public.property_memberships WHERE property_id='{prop}' AND org_id='{org}' AND note='{tag}';
DELETE FROM public.temporary_access_grants WHERE property_id='{prop}' AND org_id='{org}'
 AND id='{uid(s["grant"])}' AND note='{tag}';
DELETE FROM public.property_access_config WHERE id='{config}' AND org_id='{org}' AND property_id='{prop}';
DO $$ DECLARE ref record; present boolean; BEGIN
 FOR ref IN SELECT c.conrelid::regclass child,a.attname col FROM pg_constraint c
 JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.contype='f'
 AND c.confrelid='public.properties'::regclass AND cardinality(c.conkey)=1 LOOP
 EXECUTE format('SELECT EXISTS(SELECT FROM %s WHERE %I=$1)',ref.child,ref.col) INTO present USING '{prop}'::uuid;
 IF present THEN RAISE EXCEPTION 'Unattributed property dependency'; END IF;
 END LOOP;
END $$;
DELETE FROM public.properties WHERE id='{prop}' AND org_id='{org}' AND slug='review-{key}-{tag}';
DO $$ BEGIN IF EXISTS(SELECT FROM public.properties WHERE id='{prop}') OR EXISTS(SELECT FROM public.items WHERE id='{item}')
 THEN RAISE EXCEPTION 'Fixture scope mismatch'; END IF; END $$;""", write=True)
        for k in ("viewer", "admin"):
            u = s[k]
            if u.get("removed"):
                continue
            # A failed creation may have stopped before GoTrue created this UUID.
            if self.sql(f"SELECT count(*) FROM auth.users WHERE id='{uid(u['id'])}';") == "1":
                self.remove_user(k)
        require(self.baseline() == s["baseline"], "account_cleanup_baseline")
        self.state_path.unlink()


if __name__ == "__main__":
    try:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--operator-dir", type=Path, required=True)
        parser.add_argument("--cleanup-only", action="store_true")
        args = parser.parse_args()
        review = Accounts(args.operator_dir)
        if args.cleanup_only:
            review.cleanup()
            result = {"fixture_cleanup": True}
        else:
            require(review.state is None, "prior_account_test_needs_cleanup")
            try:
                review.start()
                result = review.browser()
            finally:
                if review.state_path.exists():
                    review.cleanup()
            result["fixture_cleanup"] = True
        print(json.dumps(result, sort_keys=True))
    except Exception as exc:
        print(json.dumps({"failed": str(exc) if isinstance(exc, ReviewError) else type(exc).__name__}))
        sys.exit(1)
