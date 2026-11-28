#!/usr/bin/env python3
"""Focused automatic public-media withdrawal/restore; no manual encoder call."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import quote
import uuid

from review_auth import AuthReview, atomic, literal, uid
from review_edge import HOST, ReviewError, require


class AutomaticRestore(AuthReview):
    def __init__(self, directory):
        super().__init__(directory)
        require(self.state is None, "other_auth_fixture_present")
        self.path=self.directory/"automatic-media-restore-fixture.json"
        self.fixture=None
        self.r2_hashes={}

    def status(self):
        code,_,raw=self.fetch("/_edge/publication-status",post=True,
            headers={"Authorization":"Bearer "+self.credentials["fence"]})
        require(code==200,"publisher_diagnostics")
        return json.loads(raw)

    def r2_present(self, asset):
        require(re.fullmatch("[a-f0-9]{64}",asset),"opaque_media_identity")
        repo=Path(__file__).resolve().parents[2]
        output=self.directory/("r2-review-"+uuid.uuid4().hex+".webp")
        bound=json.loads((self.directory/"cloudflare.json").read_text())
        env={**os.environ,"CLOUDFLARE_ACCOUNT_ID":bound["account"],"WRANGLER_SEND_METRICS":"false",
            "WRANGLER_LOG_PATH":str(self.directory/"restore-r2-diagnostics")}
        try:
            result=subprocess.run([str(repo/"deploy/public-edge/node_modules/.bin/wrangler"),"r2","object","get",
                "fairbanks-edge-update-cache-media/edge-projected/"+asset,"--remote","--file",str(output)],
                cwd=repo/"deploy/public-edge",env=env,capture_output=True,text=True,timeout=45)
            with (self.directory/"restore-r2-probe.log").open("a") as log:
                log.write(result.stdout+result.stderr)
            if result.returncode==0:
                require(output.is_file() and output.stat().st_size>0,"r2_object_bytes")
                self.r2_hashes[asset]=hashlib.sha256(output.read_bytes()).hexdigest()
                return True
            require(re.search(r"does not exist|not found|NoSuchKey|404",result.stderr+result.stdout,re.I),"r2_read_probe_failed")
            return False
        finally:
            output.unlink(missing_ok=True)

    def record_phase(self,name):
        self.fixture["phase"]=name
        atomic(self.path,self.fixture)

    def public_image(self,asset):
        code,headers,body=self.fetch('/_edge/asset/'+asset,headers={"Cache-Control":"no-cache"})
        return code==200 and headers.get('content-type')=='image/webp' and body[:4]==b'RIFF' and body[8:12]==b'WEBP'

    def seed(self):
        require(not self.path.exists(),"prior_restore_fixture_needs_cleanup")
        status=self.status()
        require(status.get('runtime')=='publication-20261128-manual-v2' and status.get('environmentValid') is True
            and not status['pending'] and status['jobs']==0,'expected_settled_runtime')
        before=json.loads(self.sql("SELECT to_jsonb(s) FROM edge.site s;"))
        projection=json.loads(self.sql("SELECT edge.public_snapshot();"))
        require(len(projection["markers"])==7 and len(projection["media"])==2,"original_public_baseline")
        rows=json.loads(self.sql("SELECT json_agg(json_build_object('id',m->>'id','source',edge.public_media(m->>'id'))) FROM jsonb_array_elements(edge.public_snapshot()->'media') m;"))
        require(all(self.r2_present(m["id"]) for m in rows),"original_r2_durable")
        original=json.loads((self.directory/'baseline-snapshot.json').read_text())
        original=original.get('snapshot',original)
        retained={m['id']:hashlib.sha256((self.directory/f'public-media-{i}.webp').read_bytes()).hexdigest()
            for i,m in enumerate(original['media'])}
        require(set(retained)=={m['id'] for m in rows} and all(self.r2_hashes[key]==value for key,value in retained.items()),
            'retained_original_artifact_byte_baseline')
        self.fixture={"host":HOST,"run":uuid.uuid4().hex,"before":before,"baseline":self.baseline(),
            "original_property":projection["property"]["id"],"media":[m["id"] for m in rows],
            "pre_withdraw_hashes":{m["id"]:self.r2_hashes[m["id"]] for m in rows},
            **{name:str(uuid.uuid4()) for name in ("property","domain","access")},"phase":"prepared"}
        atomic(self.path,self.fixture)
        images=[]
        for row in rows:
            source=row["source"]
            require(source["bucket"] in ("landing-assets","vault-public"),"approved_source_bucket")
            path="/".join(quote(part,safe="") for part in source["path"].split("/"))
            images.append({"url":"https://"+before["media_hosts"][0]+"/storage/v1/object/public/"+source["bucket"]+"/"+path,
                "caption":"Approved restore fixture"})
        page={"/":{"content":[{"type":"Hero","props":{"title":"Automatic restore fixture","subtitle":"Isolated public cache check"}},
            {"type":"Gallery","props":{"images":images}}]}}
        f=self.fixture;org=uid(before["org_id"])
        self.record_phase("install_binding")
        self.sql(f"""
DO $$ BEGIN IF (SELECT to_jsonb(s) FROM edge.site s)<>{literal(json.dumps(before))}::jsonb THEN RAISE EXCEPTION 'Binding changed'; END IF; END $$;
INSERT INTO public.properties(id,org_id,name,slug,is_publicly_listed,map_default_lat,map_default_lng,map_default_zoom,puck_pages)
 VALUES('{uid(f['property'])}','{org}','Automatic restore fixture','restore-{f['run']}',true,0,0,10,{literal(json.dumps(page))}::jsonb);
INSERT INTO public.property_access_config(id,org_id,property_id,anon_access_enabled,anon_can_view_map,anon_can_view_items)
 VALUES('{uid(f['access'])}','{org}','{uid(f['property'])}',true,true,true);
INSERT INTO public.custom_domains(id,org_id,property_id,domain,status,is_primary)
 VALUES('{uid(f['domain'])}','{org}','{uid(f['property'])}','restore-{f['run']}.example.invalid','active',false);
UPDATE edge.site SET source_domain='restore-{f['run']}.example.invalid' WHERE host={literal(HOST)} AND org_id='{org}';
""",write=True)
        current=json.loads(self.sql("SELECT edge.public_snapshot();"))
        require({m["id"] for m in current["media"]}==set(f["media"]),"fixture_preserves_original_media_set")

    def restore(self):
        f=self.fixture;before=f["before"];org=uid(before["org_id"])
        self.record_phase("restore_original_binding")
        self.sql(f"""
DO $$ BEGIN IF NOT EXISTS(SELECT FROM edge.site s WHERE s.host={literal(HOST)} AND s.org_id='{org}'
 AND (to_jsonb(s)-'source_domain')=({literal(json.dumps(before))}::jsonb-'source_domain')
 AND s.source_domain IN ({literal(before['source_domain'])},'restore-{f['run']}.example.invalid')) THEN RAISE EXCEPTION 'Binding restore guard'; END IF; END $$;
UPDATE edge.site SET source_domain={literal(before['source_domain'])} WHERE host={literal(HOST)} AND org_id='{org}' AND source_domain='restore-{f['run']}.example.invalid';
DELETE FROM public.custom_domains WHERE id='{uid(f['domain'])}' AND org_id='{org}' AND property_id='{uid(f['property'])}' AND domain='restore-{f['run']}.example.invalid';
DELETE FROM public.property_access_config WHERE id='{uid(f['access'])}' AND org_id='{org}' AND property_id='{uid(f['property'])}';
DELETE FROM public.properties WHERE id='{uid(f['property'])}' AND org_id='{org}' AND slug='restore-{f['run']}';
""",write=True)
        require(self.sql("SELECT (SELECT to_jsonb(s) FROM edge.site s)="+literal(json.dumps(before))+"::jsonb;")=="t","exact_binding_restore")
        require(self.sql(f"SELECT NOT EXISTS(SELECT FROM public.properties WHERE id='{uid(f['property'])}') AND NOT EXISTS(SELECT FROM public.custom_domains WHERE id='{uid(f['domain'])}') AND NOT EXISTS(SELECT FROM public.property_access_config WHERE id='{uid(f['access'])}');")=="t","fixture_rows_removed")
        require(self.baseline()==f["baseline"],"exact_original_baseline_restore")
        require(len(self.markers())==7,"original_marker_restore")
        require(all(self.public_image(asset) for asset in f["media"]),"original_public_images_restored")
        require(all(self.r2_present(asset) for asset in f["media"]),"original_r2_images_restored")
        require(all(self.r2_hashes[asset]==f["pre_withdraw_hashes"][asset] for asset in f["media"]),"same_id_original_image_bytes_changed")
        require(not self.status()["pending"] and self.status()["jobs"]==0,"settled_publisher")
        self.path.unlink()

    def run(self):
        result=None
        started=time.monotonic()
        try:
            self.seed()
            f=self.fixture
            self.record_phase("withdraw_access")
            self.sql(f"UPDATE public.property_access_config SET anon_access_enabled=false WHERE id='{uid(f['access'])}' AND property_id='{uid(f['property'])}';",write=True)
            require(self.fetch('/')[0]==404,"withdrawn_public_document")
            denied=[self.fetch('/_edge/asset/'+asset)[0] for asset in f["media"]]
            require(all(status in (404,410) for status in denied),"future_asset_network_denial")
            deadline=time.monotonic()+30
            while any(self.r2_present(asset) for asset in f["media"]):
                require(time.monotonic()<deadline,"r2_withdrawal_cleanup_timeout")
                time.sleep(.5)
            self.record_phase("automatic_reapproval")
            submitted=time.monotonic()
            self.sql(f"UPDATE public.property_access_config SET anon_access_enabled=true WHERE id='{uid(f['access'])}' AND property_id='{uid(f['property'])}';",write=True)
            receipt_elapsed=time.monotonic()-submitted
            require(self.fetch('/')[0]==200,"automatically_restored_document")
            require(all(self.public_image(asset) for asset in f["media"]),"automatically_restored_images")
            require(all(self.r2_present(asset) for asset in f["media"]),"automatically_restored_r2_images")
            require(all(self.r2_hashes[asset]==f["pre_withdraw_hashes"][asset] for asset in f["media"]),"same_id_reapproval_image_bytes_changed")
            state=self.status()
            require(not state["pending"] and state["jobs"]==0 and state["recovery"]["last_http"]==200
                and state["recovery"]["media_failed"]==0,"automatic_encoder_success")
            result={"automatic_withdraw_restore":True,"future_asset_network_denials":len(denied),
                "r2_objects_removed":len(denied),"automatic_images_restored":len(denied),"manual_encoder_calls":0,
                "same_id_image_bytes_identical":True,"image_byte_hash_matches":len(denied),
                "reapproval_sql_submit_to_receipt_seconds":round(receipt_elapsed,3),
                "publisher_http":state["recovery"]["last_http"],"encoder_failed_images":0,"business_mutation_retries":0}
        finally:
            if self.fixture:self.restore()
        return {**result,"exact_original_binding_restored":True,"exact_original_baseline_restored":True,
            "functional_test_elapsed_seconds":round(time.monotonic()-started,3),
            "original_markers":7,"original_images":2,"fixture_cleanup":True,"pending":False,"jobs":0}


if __name__=="__main__":
    os.umask(0o077)
    try:
        parser=argparse.ArgumentParser(description=__doc__)
        parser.add_argument("--operator-dir",required=True,type=Path)
        args=parser.parse_args()
        print(json.dumps(AutomaticRestore(args.operator_dir).run(),sort_keys=True))
    except Exception as exc:
        print(json.dumps({"failed":str(exc) if isinstance(exc,ReviewError) else type(exc).__name__}))
        sys.exit(1)
