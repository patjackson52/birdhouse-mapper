#!/usr/bin/env python3
"""Focused pending deep-link popup regression; leased fixture NAME only."""
import argparse
import json
import os
from pathlib import Path
import selectors
import subprocess
import sys
import tempfile
import time
import uuid
from review_cache import CacheReview
from review_auth import atomic
from review_edge import HOST,ReviewError,require


class PendingDeep(CacheReview):
    def run(self):
        require(not self.path.exists(),'other_cache_fixture_manifest')
        s=self.status();require(not s['pending'] and s['jobs']==0,'settled_publisher')
        row=json.loads(self.sql(f"SELECT to_jsonb(i) FROM public.items i WHERE id='{self.marker}' AND org_id='{self.org}' AND property_id='{self.prop}' AND created_by='{self.actor}' AND description='update-cache-review-{self.root_run}';"))
        require(row and len(self.markers())==8,'post_normal_fixture')
        self.m={'host':HOST,'root_run':self.root_run,'run':uuid.uuid4().hex,'original':row,'preserve':self.preserve(),
            'layer':str(uuid.uuid4()),'extra':str(uuid.uuid4()),'jobs':[],'phase':'pending-deep-only'};self.save()
        try:
            with tempfile.TemporaryDirectory(dir=self.directory) as tmp:
                atomic(Path(tmp)/'config.json',{'host':HOST,'item':self.marker})
                p=subprocess.Popen(['node',str(Path(__file__).with_name('pending-deep-browser.mjs')),tmp],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'TMPDIR':tmp})
                try:
                    with selectors.DefaultSelector() as poll:
                        poll.register(p.stdout,selectors.EVENT_READ);deadline=time.monotonic()+120
                        while time.monotonic()<deadline:
                            require(bool(poll.select(max(.1,deadline-time.monotonic()))),'pending_browser_deadline')
                            line=p.stdout.readline();require(line,'pending_browser_exit');message=json.loads(line)
                            if 'gate' in message:
                                if message['gate']=='begin-held':
                                    name='Cache pending deep '+self.m['run'][:8];nonce,rows=self.rename(name,hold=True);require(rows=='1','held_row');reply={'name':name}
                                elif message['gate']=='finish-held':self.end(nonce);self.wait_publication(nonce);reply=True
                                elif message['gate']=='dismissed-edit':
                                    name='Cache dismissed deep '+self.m['run'][:8];self.rename(name);reply={'name':name}
                                else:raise ReviewError('unknown_pending_gate')
                                p.stdin.write(json.dumps(reply)+'\n');p.stdin.flush();continue
                            if 'failed' in message:raise ReviewError('pending_browser_'+message['failed'])
                            require(message.get('passed') is True and p.wait(timeout=15)==0,'pending_browser_complete')
                            self.colos.update(message.pop('observedColos',[]));result=message;break
                        else:raise ReviewError('pending_browser_deadline')
                finally:
                    if p.poll() is None:p.terminate();p.wait(timeout=15)
                    (self.directory/'pending-deep-browser.log').write_text(p.stderr.read())
        finally:self.cleanup()
        return {**result,'root_post_normal_fields_restored':True,'original_records_preserved':True,'owned_fixture_manifest_removed':True,
            'pending':False,'jobs':0,'local_observed_colos':sorted(self.colos),'global_coverage_claimed':False}


if __name__=='__main__':
    os.umask(0o077)
    try:
        parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--operator-dir',required=True,type=Path)
        args=parser.parse_args();print(json.dumps(PendingDeep(args.operator_dir).run(),sort_keys=True))
    except Exception as error:
        print(json.dumps({'failed':str(error) if isinstance(error,ReviewError) else type(error).__name__}));sys.exit(1)
