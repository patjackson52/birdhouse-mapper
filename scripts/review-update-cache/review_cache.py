#!/usr/bin/env python3
"""Exclusive hosted cache/fault acceptance; never retry a business write."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import selectors
import subprocess
import sys
import tempfile
import time
import uuid

from review_auth import API, AuthReview, atomic, literal, uid
from review_edge import HOST, GUARD, ReviewError, require


class CacheReview(AuthReview):
    def __init__(self,directory):
        super().__init__(directory)
        self.c=json.loads((directory/'freshness-config.json').read_text())
        f=self.c['fixture']
        require(self.c['origin']=='https://'+HOST and self.c['apiOrigin']==API and self.state and
            f['runId']==self.state['run'] and f['itemId']==self.state['marker'],'freshness_fixture_lease')
        self.marker=uid(f['itemId']);self.org=uid(f['orgId']);self.prop=uid(f['propertyId'])
        self.actor=uid(self.state['admin']['id']);self.root_run=uid(f['runId'])
        self.path=directory/'cache-acceptance-fixtures.json';self.m=None;self.colos=set()

    def fetch(self,*args,**kwargs):
        result=super().fetch(*args,**kwargs)
        ray=result[1].get('cf-ray','');suffix=ray.rsplit('-',1)[-1]
        if re.fullmatch('[A-Z]{3}',suffix):self.colos.add(suffix)
        return result

    def status(self):
        code,_,body=self.fetch('/_edge/publication-status',post=True,headers={'Authorization':'Bearer '+self.credentials['fence']})
        require(code==200,'publication_diagnostics');return json.loads(body)

    def counter(self):return int(self.sql('SELECT revision FROM edge.publication_clock WHERE singleton;'))

    def preserve(self):
        return json.loads(self.sql(f"""SELECT json_build_object(
 'items_other', (SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM public.items i WHERE id<>'{self.marker}'),
 'identity_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM auth.identities i),
 'auth_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM auth.users i),
 'profile_rows',(SELECT md5(string_agg((to_jsonb(i)-CASE WHEN id='{self.actor}' THEN 'updated_at' ELSE '__none' END)::text,',' ORDER BY id)) FROM public.users i),
 'org_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM public.orgs i),
 'property_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM public.properties i),
 'access_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM public.property_access_config i),
 'layer_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY id)) FROM public.geo_layers i),
 'assignment_rows',(SELECT md5(string_agg(to_jsonb(i)::text,',' ORDER BY geo_layer_id,property_id)) FROM public.geo_layer_properties i),
 'site',(SELECT to_jsonb(s) FROM edge.site s));"""))

    def save(self):
        if self.m is not None:atomic(self.path,self.m)

    def write(self,query,hold=False,wait=True):
        nonce=str(uuid.uuid4());job={'nonce':nonce,'state':'intent'};self.m['jobs'].append(job);self.save()
        self.fence(nonce,'begin');job['state']='begun';self.save()
        try:
            result=self._sql_once(f"SELECT set_config('request.jwt.claim.sub','{self.actor}',true);\n"+query,write=True)
            if result.startswith(self.actor+'\n'):result=result[len(self.actor)+1:]
            job['state']='committed';self.save()
        except Exception:
            job['state']='unknown_or_rejected';self.save();raise
        if not hold:
            self.end(nonce)
            if wait:self.wait_publication(nonce)
        return nonce,result

    def end(self,nonce):
        self.fence(nonce,'end')
        for job in self.m['jobs']:
            if job['nonce']==nonce:job['state']='ended'
        self.save()

    def rename(self,name,hold=False,wait=True):
        return self.write(f"UPDATE public.items SET name={literal(name)} WHERE id='{self.marker}' AND org_id='{self.org}' AND property_id='{self.prop}' AND created_by='{self.actor}' AND description='update-cache-review-{self.root_run}' RETURNING 1;",hold,wait)

    def current(self):
        code,headers,raw=self.fetch('/public/map/current.json')
        if code!=200:return code,None
        require('no-store' in headers.get('cache-control',''),'current_no_store')
        return code,json.loads(raw)

    def complete(self,pointer):
        require(pointer['property']==self.prop,'current_property_lease')
        hashes=[pointer['manifest'],*pointer['components'].values()]
        values={}
        for value in set(hashes):
            code,headers,raw=self.fetch('/public/map/body/'+value+'.json')
            require(code==200 and hashlib.sha256(raw).hexdigest()==value,'complete_immutable_body_hash')
            require('immutable' in headers.get('cache-control',''),'immutable_response_policy')
            values[value]=json.loads(raw)
        manifest=values[pointer['manifest']]
        require(manifest['revision']==pointer['revision'] and manifest['property']==pointer['property'] and manifest['components']==pointer['components'],'manifest_pointer_match')
        return values

    def setup(self):
        require(not self.path.exists(),'prior_cache_manifest_requires_reconciliation')
        s=self.status();require(not s['pending'] and s['jobs']==0,'exclusive_settled_fixture')
        record=json.loads(self.sql(f"SELECT to_jsonb(i) FROM public.items i WHERE id='{self.marker}' AND org_id='{self.org}' AND property_id='{self.prop}' AND created_by='{self.actor}' AND description='update-cache-review-{self.root_run}';"))
        require(record and len(self.markers())==8,'live_post_normal_fixture')
        self.m={'host':HOST,'root_run':self.root_run,'run':uuid.uuid4().hex,'original':record,'preserve':self.preserve(),
            'layer':str(uuid.uuid4()),'extra':str(uuid.uuid4()),'jobs':[],'phase':'prepared'};self.save()
        points=[]
        for n in range(1600):
            angle=2*math.pi*n/1599
            points.append([record['longitude']+.003*math.cos(angle),record['latitude']+.003*math.sin(angle)])
        geometry={'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':{'type':'LineString','coordinates':points}}]}
        self.write(f"""INSERT INTO public.geo_layers(id,org_id,name,description,source_format,source_filename,geojson,feature_count,is_property_boundary,status,source,created_by)
 VALUES('{self.m['layer']}','{self.org}','Cache acceptance layer','cache-acceptance-{self.m['run']}','geojson','cache-acceptance.synthetic.geojson',{literal(json.dumps(geometry,separators=(',',':')))}::jsonb,1,false,'published','manual','{self.actor}');
INSERT INTO public.geo_layer_properties(geo_layer_id,property_id,org_id,visible_default) VALUES('{self.m['layer']}','{self.prop}','{self.org}',true);""")
        _,p=self.current();values=self.complete(p);g=values[p['components']['geometry']]
        require(any(l['id']==self.m['layer'] for l in g) and len(json.dumps(g).encode())>=32768,'large_geometry_fixture')

    def faults(self):
        result={}
        for stage in ['after-commit','body-storage','pointer-update','pointer-ack']:
            _,old=self.current();self.complete(old);before=self.counter()
            code,_,_=self.fetch('/_edge/publication-test',post=True,headers={'Authorization':'Bearer '+self.credentials['fence'],'x-publication-test':stage})
            require(code==204,'single_use_fault_arm')
            nonce,rows=self.rename('Cache fault '+stage+' '+self.m['run'][:8],wait=False)
            require(rows=='1','one_business_row')
            deadline=time.monotonic()+45;saw_failure=False;saw_block=False;pointer=None
            while time.monotonic()<deadline:
                s=self.status();saw_failure=saw_failure or s['recovery']['failures']>0
                code,p=self.current()
                if code==200:
                    self.complete(p)
                    if int(p['revision'])==before+1 and not s['pending'] and s['jobs']==0:pointer=p;break
                else:require(code==503,'only_pending_current_unavailability');saw_block=True
                time.sleep(.12)
            require(pointer is not None and saw_failure and saw_block,'fault_observed_and_automatically_recovered')
            receipt=self.wait_publication(nonce)
            require(receipt['revision']==pointer['revision'] and self.counter()==before+1,'exactly_one_business_revision')
            if stage=='pointer-ack':require(pointer.get('recovered') is True,'pointer_ack_recovery_witness')
            require(self.fetch('/public/map/body/'+old['manifest']+'.json')[0]==410,'retired_manifest_denied')
            self.fence(nonce,'end')
            require(self.fetch('/_edge/fence',post=True,headers={'Authorization':'Bearer '+self.credentials['fence'],'x-fence-action':'begin','x-fence-nonce':nonce})[0]==503,'completed_begin_rejected')
            require(not self.status()['pending'] and self.counter()==before+1,'duplicate_delivery_did_not_reblock_or_write')
            result[stage]={'automatic_retry':True,'complete_pointer_bodies':True,'business_revisions':1,'business_invocations':1,
                'pending_observed':True,'fault_observed':True,'completed_duplicate_safe':True,'pointer_ack_recovered':pointer.get('recovered') is True if stage=='pointer-ack' else None}
        return result

    def defaults(self):
        extra=self.m['extra'];old=json.loads(self.sql(f"SELECT to_jsonb(u) FROM public.users u WHERE id='{self.actor}';"))
        before=self.counter();require(self.sql('SELECT count(*) FROM edge.publication_intents WHERE NOT closed;')=='0','no_covering_intent_for_negative')
        prefix=f"""DO $$ BEGIN IF NOT EXISTS(SELECT FROM auth.users WHERE id='{self.actor}' AND raw_user_meta_data->>'cache_review'='{self.root_run}') THEN RAISE EXCEPTION 'Disposable actor scope'; END IF; END $$;
SELECT set_config('request.jwt.claim.sub','{self.actor}',true);
UPDATE public.users SET last_active_org_id='{self.org}' WHERE id='{self.actor}';
"""
        insert=f"""INSERT INTO public.items(id,property_id,item_type_id,latitude,longitude,name,description,status,created_by)
 VALUES('{extra}','{self.prop}','{uid(self.c['fixture']['itemTypeId'])}',{self.m['original']['latitude']},{self.m['original']['longitude']},'Cache defaults fixture','cache-acceptance-{self.m['run']}','planned','{self.actor}');"""
        rejected=False
        try:self._sql_once(prefix+insert,write=True,rollback=True)
        except ReviewError as error:rejected=str(error)=='database_55000'
        require(rejected and self.counter()==before and self.sql(f"SELECT count(*) FROM public.items WHERE id='{extra}';")=='0','unwrapped_default_guard_rolled_back')
        restored='NULL' if old['last_active_org_id'] is None else literal(uid(old['last_active_org_id']))+'::uuid'
        script=GUARD+prefix+insert+f"\nUPDATE public.users SET last_active_org_id={restored} WHERE id='{self.actor}';\n"
        sqlfile=self.directory/'cache-default-wrapper.sql'
        sqlfile.write_text(script);sqlfile.chmod(0o600)
        repo=Path(__file__).resolve().parents[2]
        process=subprocess.run([sys.executable,str(repo/'scripts/migration/publication_write.py'),'--operator',str(self.directory/'operator.json'),
            '--credentials',str(self.directory/'credentials.json'),'--sql-file',str(sqlfile)],cwd=repo,capture_output=True,text=True,timeout=180,
            env={**os.environ,'MIGRATION_CA_FILE':'/etc/ssl/cert.pem'})
        (self.directory/'cache-default-wrapper-result.log').write_text(process.stdout+process.stderr)
        require(process.returncode==0,'actual_guarded_writer_process')
        summary=json.loads(process.stdout.strip().splitlines()[-1]);require(summary['businessCommandSucceeded'] and summary['publicVersionPublished'] and not summary['businessCommandRetried'],'actual_writer_receipt')
        row=json.loads(self.sql(f"SELECT json_build_array(org_id,property_id) FROM public.items WHERE id='{extra}';"))
        require(row==[self.org,self.prop] and self.counter()==before+1 and extra in self.markers(),'defaults_captured_after_normalization')
        require(self.sql(f"SELECT (to_jsonb(u)-'updated_at')={literal(json.dumps({k:v for k,v in old.items() if k!='updated_at'}))}::jsonb FROM public.users u WHERE id='{self.actor}';")=='t','actor_profile_restored_in_transaction')
        self.write(f"DELETE FROM public.items WHERE id='{extra}' AND org_id='{self.org}' AND property_id='{self.prop}' AND description='cache-acceptance-{self.m['run']}';")
        sqlfile.unlink()
        return {'unwrapped_default_insert_rejected_55000':True,'negative_transaction_rolled_back':True,'actual_publication_write_process':True,
            'org_default_captured_after_before_trigger':True,'one_committed_insert':True,'fixture_profile_restored_same_transaction':True,'default_marker_removed':True}

    def browser(self):
        with tempfile.TemporaryDirectory(dir=self.directory) as tmp:
            directory=Path(tmp);atomic(directory/'config.json',{'host':HOST,'item':self.marker,'property':self.prop,'layer':self.m['layer']})
            process=subprocess.Popen(['node',str(Path(__file__).with_name('cache-browser.mjs')),tmp],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'TMPDIR':tmp})
            try:
                with selectors.DefaultSelector() as poll:
                    poll.register(process.stdout,selectors.EVENT_READ);deadline=time.monotonic()+240
                    while time.monotonic()<deadline:
                        require(bool(poll.select(max(.1,deadline-time.monotonic()))),'cache_browser_deadline')
                        line=process.stdout.readline();require(line,'cache_browser_exit');message=json.loads(line)
                        if 'gate' in message:
                            stage=message['gate']
                            if stage=='begin-held':
                                self.held,rows=self.rename('Cache acceptance arrival '+self.m['run'][:8],hold=True)
                                require(rows=='1','held_fixture_edit');reply={'name':'Cache acceptance arrival '+self.m['run'][:8]}
                            elif stage=='finish-held':self.end(self.held);self.wait_publication(self.held);reply=True
                            elif stage=='viewport-edit':
                                name='Cache acceptance display '+self.m['run'][:8];self.rename(name);reply={'name':name}
                            else:raise ReviewError('unknown_browser_gate')
                            process.stdin.write(json.dumps(reply)+'\n');process.stdin.flush();continue
                        if 'failed' in message:raise ReviewError('cache_browser_'+re.sub('[^a-z_]','',message['failed']))
                        require(message.get('completed') is True and process.wait(timeout=15)==0,'cache_browser_completion')
                        self.colos.update(message.pop('observedColos',[]));return message
                    raise ReviewError('cache_browser_deadline')
            finally:
                if process.poll() is None:process.terminate();process.wait(timeout=15)
                error=process.stderr.read();(self.directory/'cache-browser-diagnostic.log').write_text(error)

    def cleanup(self):
        unfinished=[]
        for job in self.m['jobs']:
            if job['state'] in ('begun','unknown_or_rejected','committed'):unfinished.append(job['nonce']);self.end(job['nonce'])
        for nonce in unfinished:self.wait_publication(nonce)
        old=self.m['original']
        self.write(f"""UPDATE public.items SET name={literal(old['name'])} WHERE id='{self.marker}' AND org_id='{self.org}' AND property_id='{self.prop}' AND created_by='{self.actor}' AND description='update-cache-review-{self.root_run}';
DELETE FROM public.geo_layer_properties WHERE geo_layer_id='{self.m['layer']}' AND property_id='{self.prop}' AND org_id='{self.org}';
DELETE FROM public.geo_layers WHERE id='{self.m['layer']}' AND org_id='{self.org}' AND description='cache-acceptance-{self.m['run']}';
DELETE FROM public.items WHERE id='{self.m['extra']}' AND org_id='{self.org}' AND property_id='{self.prop}' AND description='cache-acceptance-{self.m['run']}';""")
        row=json.loads(self.sql(f"SELECT to_jsonb(i) FROM public.items i WHERE id='{self.marker}';"))
        require(all(row[k]==old[k] for k in old if k!='updated_at'),'post_normal_fixture_values_restored')
        require(self.preserve()==self.m['preserve'],'exact_original_records_binding_and_layers_preserved')
        require(len(self.markers())==8 and not self.status()['pending'] and self.status()['jobs']==0,'settled_fixture_handoff')
        self.path.unlink()

    def run(self,remaining=False,browser_only=False):
        try:
            self.setup()
            if remaining or browser_only:
                witness=json.loads((self.directory/'cache-completed-faults.json').read_text())
                require(witness['root_run']==self.root_run and witness['marker']==self.marker and witness['four_faults_passed'] is True,'prior_fault_witness')
                result={'faults_previously_verified':True}
            else:
                result={'faults':self.faults()};self.m['completed']=result;self.save()
            if browser_only:
                witness=json.loads((self.directory/'cache-completed-capture.json').read_text())
                require(witness['root_run']==self.root_run and witness['marker']==self.marker and witness['capture_paths_passed'] is True,'prior_capture_witness')
                result['capture_paths_previously_verified']=True
            else:result['capture_paths']=self.defaults()
            self.m['completed']=result;self.save()
            result['browser']=self.browser();self.m['completed']=result;self.save()
        finally:
            if self.m is not None:self.cleanup()
        return {**result,'original_records_preserved':True,'root_fixture_restored_post_normal':True,'owned_fixtures_removed':True,
            'pending':False,'jobs':0,'local_observed_colos':sorted(self.colos),'global_coverage_claimed':False}


if __name__=='__main__':
    os.umask(0o077)
    try:
        parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--operator-dir',required=True,type=Path)
        parser.add_argument('--remaining-after-verified-faults',action='store_true')
        parser.add_argument('--browser-only-after-verified-capture',action='store_true')
        args=parser.parse_args();print(json.dumps(CacheReview(args.operator_dir).run(args.remaining_after_verified_faults,args.browser_only_after_verified_capture),sort_keys=True))
    except Exception as error:
        print(json.dumps({'failed':str(error) if isinstance(error,ReviewError) else type(error).__name__}));sys.exit(1)
