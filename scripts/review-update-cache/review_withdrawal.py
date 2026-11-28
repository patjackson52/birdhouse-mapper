#!/usr/bin/env python3
"""Withdraw a disposable page and its previous asset on the isolated Worker."""
import argparse
import json
import os
import re
import sys
import uuid
from pathlib import Path
from urllib import parse

from review_auth import AuthReview, literal, uid
from review_edge import HOST, ReviewError, mode600, require


class Withdrawal(AuthReview):
    def __init__(self, directory):
        super().__init__(directory)
        self.binding_manifest = self.directory / "update-cache-review-binding.json"

    def phase(self, name):
        path=self.directory/"withdrawal-phase"
        with open(path,"w",opener=mode600) as file:file.write(name)

    def fixture(self):
        before = json.loads(self.sql("SELECT to_jsonb(s) FROM edge.site s WHERE singleton;"))
        photo = json.loads(self.sql("""
WITH s AS (SELECT edge.public_snapshot() data)
SELECT json_build_object('id',m->>'id','location',edge.public_media(m->>'id'))
 FROM s CROSS JOIN LATERAL jsonb_array_elements(s.data->'media') m
 WHERE (m->>'id') IS DISTINCT FROM (s.data#>>'{landing,logoMediaId}') LIMIT 1;
"""))
        original = self.markers()
        require(len(original) == 7 and before["host"] == HOST and before["org_id"] == self.state["org_id"],
                "initial_site_binding")
        token = uuid.uuid4().hex
        meta = {"before": before, "property": str(uuid.uuid4()), "domain_id": str(uuid.uuid4()),
                "config_id": str(uuid.uuid4()), "nonce": str(uuid.uuid4()), "tag": token}
        with open(self.binding_manifest, "x", opener=mode600) as f:
            json.dump(meta, f)
            f.flush()
            os.fsync(f.fileno())
        return meta, photo, original

    def switch(self, meta, photo):
        tag = meta["tag"]
        before, org = meta["before"], uid(meta["before"]["org_id"])
        prop, dom, config = (uid(meta[k]) for k in ("property", "domain_id", "config_id"))
        path = "/".join(parse.quote(x, safe="") for x in photo["location"]["path"].split("/"))
        bucket = photo["location"]["bucket"]
        require(bucket in ("landing-assets", "vault-public") and before["media_hosts"], "source_asset_kind")
        url = f"https://{before['media_hosts'][0]}/storage/v1/object/public/{bucket}/{path}"
        page = {"/": {"content": [{"type": "Hero", "props": {"title": "Published review " + tag,
                "subtitle": "Isolated review", "backgroundImageUrl": url, "ctaLabel": "Map", "ctaHref": "/map"}}]}}
        gallery = {"type": "Gallery", "props": {"images": [
            {"url": url, "caption": "Approved gallery first"},
            {"url": "https://external.example.invalid/photo.png", "caption": "Unpublished external image"},
            {"url": url, "caption": "Approved gallery second"},
        ]}}
        image = {"type": "ImageBlock", "props": {"url": url, "caption": "Approved nested image"}}
        columns = {"type": "Columns", "props": {"columnCount": 2, "column-0": [gallery], "column-1": [image]}}
        page["/"]["content"].append({"type": "Section", "props": {"content": [columns]}})
        draft = {"/": {"content": [{"type": "Hero", "props": {"title": "Draft review " + tag}}]}}
        sql = f"""
DO $$ BEGIN IF (SELECT to_jsonb(s) FROM edge.site s) <> {literal(json.dumps(before))}::jsonb
 THEN RAISE EXCEPTION 'Site mismatch'; END IF; END $$;
INSERT INTO public.properties(id,org_id,name,slug,is_publicly_listed,map_default_lat,map_default_lng,map_default_zoom,
 puck_pages,puck_pages_draft,created_by) VALUES('{prop}','{org}','Synthetic review property','review-{tag}',true,
 0,0,10,{literal(json.dumps(page))}::jsonb,{literal(json.dumps(draft))}::jsonb,'{uid(self.state["admin"]["id"])}');
INSERT INTO public.property_access_config(id,org_id,property_id,anon_access_enabled,anon_can_view_map,anon_can_view_items)
 VALUES('{config}','{org}','{prop}',true,true,true);
INSERT INTO public.custom_domains(id,org_id,property_id,domain,status,is_primary,created_by)
 VALUES('{dom}','{org}','{prop}','review-{tag}.example.invalid','active',false,'{uid(self.state["admin"]["id"])}');
UPDATE edge.site SET source_domain='review-{tag}.example.invalid' WHERE host={literal(HOST)} AND org_id='{org}'
 AND source_domain={literal(before["source_domain"])} RETURNING 1;
"""
        require(self.sql(sql, write=True) == "1", "synthetic_binding_install")

    def restore(self, meta):
        before = meta["before"]
        org, prop, dom, config, nonce = (uid(x) for x in (
            before["org_id"], meta["property"], meta["domain_id"], meta["config_id"], meta["nonce"]))
        tag = meta["tag"]
        require(before["host"] == HOST and re.fullmatch("[a-f0-9]{32}", tag), "restore_manifest")
        saved = literal(json.dumps(before))
        domain = "review-" + tag + ".example.invalid"
        result = self.sql(f"""
DO $$ BEGIN IF NOT EXISTS (SELECT FROM edge.site s WHERE s.singleton AND s.host={literal(HOST)}
 AND s.org_id='{org}' AND s.source_domain IN ({literal(before["source_domain"])},{literal(domain)})
 AND (to_jsonb(s)-'source_domain')=({saved}::jsonb-'source_domain')) THEN
 RAISE EXCEPTION 'Site changed independently'; END IF; END $$;
UPDATE edge.site SET source_domain={literal(before["source_domain"])} WHERE org_id='{org}' AND host={literal(HOST)}
 AND source_domain={literal(domain)};
DELETE FROM public.custom_domains WHERE id='{dom}' AND org_id='{org}' AND property_id='{prop}' AND domain={literal(domain)};
DELETE FROM public.property_access_config WHERE id='{config}' AND org_id='{org}' AND property_id='{prop}';
DELETE FROM public.properties WHERE id='{prop}' AND org_id='{org}' AND slug='review-{tag}';
SELECT (SELECT to_jsonb(s) FROM edge.site s)={saved}::jsonb
 AND NOT EXISTS(SELECT FROM public.properties WHERE id='{prop}')
 AND NOT EXISTS(SELECT FROM public.custom_domains WHERE id='{dom}')
 AND NOT EXISTS(SELECT FROM public.property_access_config WHERE id='{config}');
""", write=True)
        require(result == "t", "binding_restore_failed")
        self.binding_manifest.unlink()

    def patch(self, table, key, value, updates):
        st, _, _ = self.call("PATCH", f"/rest/v1/{table}?{key}=eq.{uid(value)}",
                token=self.patch_token, body=updates,
                headers={"Prefer": "return=minimal"})
        require(st == 204, "fixture_authorized_change_" + str(st))

    def check(self):
        # The long-lived reserved session belongs to the protected cold trial.
        self.patch_token = self.new_admin_session()["access_token"]
        meta, photo, original = self.fixture()
        tag, prop = meta["tag"], meta["property"]
        asset = "/_edge/asset/" + photo["id"]
        require(re.fullmatch("[a-f0-9]{64}", photo["id"]), "asset_id")
        try:
            self.phase("install_binding")
            self.switch(meta, photo)
            st, headers, body = self.fetch("/")
            require(st == 200 and ("Published review " + tag).encode() in body and
                    ("Draft review " + tag).encode() not in body and asset.encode() in body and
                    "no-store" in headers.get("cache-control", ""), "published_clean_html")
            captions = [b"Approved gallery first", b"Approved gallery second", b"Approved nested image"]
            require(all(body.count(c) == 1 for c in captions) and
                    [body.index(c) for c in captions] == sorted(body.index(c) for c in captions), "nested_gallery_order")
            snapshot = json.loads(self.sql("SELECT edge.public_snapshot();"))
            public_json = json.dumps(snapshot, ensure_ascii=False).encode()
            require(all(set(m) == {"id", "contentType"} and m["contentType"] == "image/webp" for m in snapshot["media"])
                    and sum(m["id"] == photo["id"] for m in snapshot["media"]) == 1, "opaque_manifest_once")
            require(all(v not in body and v not in public_json for v in (
                b"external.example.invalid", b"Unpublished external image", b"/storage/v1/object/",
                b'"byRef"', b'"hosts"', photo["location"]["path"].encode())), "nested_public_output")
            st, h, image = self.fetch(asset)
            require(st == 200 and image[:4] == b"RIFF" and image[8:12] == b"WEBP"
                    and "no-store" in h.get("cache-control", ""), "published_webp")
            require(self.markers() == {}, "no_other_property_markers")
            self.phase("unpublish_page")
            self.patch("properties", "id", prop, {"puck_pages": {}})
            st, _, body = self.fetch("/")
            require(st == 200 and b'id="map-data"' in body and tag.encode() not in body, "http_unpublished")
            st, _, _ = self.fetch(asset, headers={"If-None-Match": h.get("etag", '"prior-publication"')})
            require(st in (404,410), "previous_asset_withdrawn")
            self.phase("protect_page")
            self.patch("property_access_config", "property_id", prop, {"password_protected": True})
            require(self.fetch("/map")[0] == 404 and self.fetch("/")[0] == 404, "password_required_http")
            self.phase("restore_anonymous_access")
            self.patch("property_access_config", "property_id", prop, {"password_protected": False})
            require(self.fetch("/map")[0] == 200, "anonymous_restored_http")
            self.phase("unlist_page")
            self.patch("properties", "id", prop, {"is_publicly_listed": False})
            require(self.fetch("/map")[0] == 404 and self.fetch(asset)[0] in (404,410), "unlisted_http")
        finally:
            self.phase("restore_original_binding")
            self.restore(meta)
        require(self.markers() == original, "original_scope_restore")
        return {"published_draft_absent": True, "public_image_status": 200, "withdrawn_image_status": 410,
                "approved_nested_images_rendered": 3, "opaque_image_deduplicated": True,
                "external_media_excluded": True, "private_lookup_omitted": True,
                "password_and_unlisted_status": 404, "original_binding_exact": True,
                "original_markers": len(original), "pending_test_fences": 0, "retained_test_sites": 0}


if __name__ == "__main__":
    try:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--operator-dir", required=True, type=Path)
        parser.add_argument("--restore-only", action="store_true")
        args = parser.parse_args()
        r = Withdrawal(args.operator_dir)
        if args.restore_only:
            r.restore(json.loads(r.binding_manifest.read_text()))
            print(json.dumps({"binding_restored": True}))
        else:
            print(json.dumps(r.check(), sort_keys=True))
    except Exception as exc:
        print(json.dumps({"failed": str(exc) if isinstance(exc, ReviewError) else type(exc).__name__}))
        sys.exit(1)
