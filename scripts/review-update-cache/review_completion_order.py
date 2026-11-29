#!/usr/bin/env python3
"""One supported hosted reverse-completion case, never prepared-body injection."""
import argparse
import json
import os
from pathlib import Path
import sys
import time
import uuid
from review_cache import CacheReview
from review_edge import HOST,ReviewError,require


class CompletionOrder(CacheReview):
    def run(self):
        require(not self.path.exists(),'other_cache_fixture_manifest')
        s=self.status();require(not s['pending'] and s['jobs']==0,'settled_publisher')
        row=json.loads(self.sql(f"SELECT to_jsonb(i) FROM public.items i WHERE id='{self.marker}' AND org_id='{self.org}' AND property_id='{self.prop}' AND created_by='{self.actor}' AND description='update-cache-review-{self.root_run}';"))
        require(row and len(self.markers())==8,'leased_post_normal_fixture')
        self.m={'host':HOST,'root_run':self.root_run,'run':uuid.uuid4().hex,'original':row,'preserve':self.preserve(),
            'layer':str(uuid.uuid4()),'extra':str(uuid.uuid4()),'jobs':[],'phase':'reverse-completion-only'};self.save()
        try:
            _,initial=self.current();self.complete(initial);counter=self.counter()
            older,one=self.rename('Cache older completion '+self.m['run'][:8],hold=True)
            newest_name='Cache newest completion '+self.m['run'][:8]
            newer,two=self.rename(newest_name,hold=True)
            require(one=='1' and two=='1' and self.counter()==counter+2,'two_once_only_source_commits')
            self.end(newer)
            state=self.status();code,_=self.current()
            require(code==503 and state['pending'] and state['waitingJobs']==1,'newer_completion_waits_for_older_inflight_scope')
            self.end(older)
            highest=int(initial['revision']);published=None;deadline=time.monotonic()+30
            while time.monotonic()<deadline:
                code,p=self.current()
                if code==200:
                    require(int(p['revision'])>=highest,'published_pointer_regression');highest=int(p['revision'])
                    values=self.complete(p)
                    if highest==counter+2:
                        own=[m for m in values[p['components']['markers']] if m['id']==self.marker]
                        require(len(own)==1 and own[0]['name']==newest_name,'latest_canonical_name_published')
                        published=p;break
                else:require(code==503,'pending_current_only')
                time.sleep(.12)
            require(published is not None,'reverse_delivery_eventual_publication')
            a=self.wait_publication(older);b=self.wait_publication(newer)
            require(a['revision']==b['revision']==published['revision'] and self.counter()==counter+2,'both_receipts_reference_highest_commit')
            require(self.sql(f"SELECT count(*)=2 AND count(DISTINCT committed_xid)=2 FROM edge.publication_outbox WHERE revision BETWEEN {counter+1} AND {counter+2};")=='t','two_distinct_business_outbox_transactions')
            self.fence(older,'end')
            for _ in range(3):
                code,p=self.current();require(code==200 and p['revision']==published['revision'],'late_older_notification_cannot_regress')
                self.complete(p);time.sleep(.1)
            require(not self.status()['pending'] and self.status()['jobs']==0 and self.counter()==counter+2,'duplicate_does_not_reexecute_business')
            result={'supported_hosted_reverse_completion_delivery':True,'distinct_source_commits':2,'business_invocations':2,
                'business_retries':0,'newer_completion_delivered_first':True,'highest_committed_revision_published':True,
                'canonical_newest_name_verified':True,'complete_hash_verified_body_set':True,'both_receipts_highest_revision':True,
                'late_duplicate_older_completion_no_regression':True,'arbitrary_old_prepared_body_injection_attempted':False}
        finally:self.cleanup()
        return {**result,'root_post_normal_fields_restored':True,'original_records_preserved':True,'owned_fixture_manifest_removed':True,
            'pending':False,'jobs':0,'local_observed_colos':sorted(self.colos),'global_coverage_claimed':False}


if __name__=='__main__':
    os.umask(0o077)
    try:
        parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--operator-dir',required=True,type=Path)
        args=parser.parse_args();print(json.dumps(CompletionOrder(args.operator_dir).run(),sort_keys=True))
    except Exception as error:
        print(json.dumps({'failed':str(error) if isinstance(error,ReviewError) else type(error).__name__}));sys.exit(1)
