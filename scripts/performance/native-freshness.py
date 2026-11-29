import os,sys,json,subprocess,time,uuid,statistics
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'migration'))
from publication_write import PublicationIntent
from stage_database import connection,PSQL
os.umask(0o077);trials=int(os.environ.get('NATIVE_TIMING_TRIALS','5'));
if trials not in (1,5):raise RuntimeError('Invalid trial count')
volume=Path('/Volumes/FairbanksMigration');out=volume/'ui-cache';cfg=volume/'update-cache';operator=json.loads((cfg/'operator.json').read_text());env=connection(operator['ownerDsn'],False);env['PGSSLROOTCERT']='/etc/ssl/cert.pem'
lease=out/'native-timing-lease.json';lease_fd=os.open(lease,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.write(lease_fd,json.dumps({'pid':os.getpid()}).encode());os.close(lease_fd)
id=str(uuid.uuid4());fixture={'id':id,'name':'Native cache timing fixture 0'};(out/'native-timing-fixture.json').write_text(json.dumps(fixture));rows=[];child=None;created=False;clean=False
# IDs/names are generated fixture values; no imported record is modified.
def write(sql,label):
 with PublicationIntent(cfg/'operator.json',cfg/'credentials.json') as intent:
  sent=time.time()*1000;r=subprocess.run(PSQL,input='BEGIN;'+sql+'COMMIT;',env=env,text=True,capture_output=True);confirmed=time.time()*1000
  (out/('native-timing-'+label+'.log')).write_text(r.stdout+r.stderr)
  if r.returncode:raise RuntimeError('Once-only fixture command failed')
 return intent,sent,confirmed
def exchange(value):
 child.stdin.write(json.dumps(value)+'\n');child.stdin.flush();line=child.stdout.readline()
 if not line:raise RuntimeError('Native browser stopped')
 return json.loads(line)
try:
 created=True;intent,_,_=write("INSERT INTO public.items(id,org_id,property_id,item_type_id,name,latitude,longitude,status,custom_field_values) SELECT '"+id+"'::uuid,s.org_id,o.default_property_id,(SELECT id FROM public.item_types WHERE org_id=s.org_id ORDER BY id LIMIT 1),'Native cache timing fixture 0',p.map_default_lat+0.0001,p.map_default_lng+0.0001,'active','{}'::jsonb FROM edge.site s JOIN public.orgs o ON o.id=s.org_id JOIN public.properties p ON p.id=o.default_property_id;",'create')
 if not intent.wait_published(150):raise RuntimeError('Fixture create publication not confirmed')
 stderr=(out/'native-timing-browser.log').open('w');child=subprocess.Popen(['node','scripts/performance/native-freshness-browser.mjs'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=stderr,text=True)
 if json.loads(child.stdout.readline())!={'ready':True}:raise RuntimeError('Initial original detail was not ready')
 for trial in range(1,trials+1):
  name='Native cache timing fixture '+str(trial)
  if exchange({'action':'arm','name':name})!={'armed':True}:raise RuntimeError('Browser not armed')
  intent,sent,confirmed=write("UPDATE public.items SET name='"+name+"' WHERE id='"+id+"'::uuid AND org_id=(SELECT org_id FROM edge.site);",'update-'+str(trial))
  value=exchange({'action':'observe'});published=intent.wait_published(60)
  row={'trial':trial,'commitConfirmedAt':confirmed,'businessRoundTripMs':confirmed-sent,'clientVisibleAt':value['visibleAt'],'confirmedToVisibleMs':value['visibleAt']-confirmed,'socketEstablished':value['socketReady'] and value['handshaken'],'currentMatched':value['currentMatched'],'pushObserved':value['pushObserved'],'publicationReceipt':published,'revision':value['revision'],'businessRetried':False};rows.append(row)
  (out/'native-timing-observations.json').write_text(json.dumps(rows))
  if not published or not row['currentMatched'] or not row['pushObserved']:raise RuntimeError('Required publication/client evidence missing')
except Exception as e:(out/'native-timing-error.log').write_text(str(e))
finally:
 if child:
  try:exchange({'action':'close'})
  except Exception:pass
  try:child.wait(timeout=15)
  except subprocess.TimeoutExpired:child.terminate();child.wait(timeout=15)
 if created:
  intent,_,_=write("DELETE FROM public.items WHERE id='"+id+"'::uuid AND org_id=(SELECT org_id FROM edge.site);",'cleanup');clean=intent.wait_published(150)
  r=subprocess.run(PSQL,input="SELECT count(*) FROM public.items WHERE id='"+id+"'::uuid;",env=env,text=True,capture_output=True);clean=clean and r.returncode==0 and r.stdout.strip()=='0'
 values=sorted(r['confirmedToVisibleMs'] for r in rows);summary={'method':'same-host-confirmed-SQL-ack-to-original-visible-detail-v2','trials':len(rows),'connectedClients':True,'freshAndReconnectingMeasured':False,'providerWarmthControlled':False,'fixtureClean':clean,'allChecks':len(rows)==trials and clean and all(r['socketEstablished'] and r['currentMatched'] and r['pushObserved'] and r['publicationReceipt'] for r in rows),'p50Ms':round(statistics.median(values)) if values else None,'p95Ms':round(values[-1]) if values else None,'maxMs':round(values[-1]) if values else None,'businessWritesRetried':False}
 (out/'native-timing-summary.json').write_text(json.dumps(summary));print(json.dumps(summary))
 if clean:lease.unlink()
if not summary['allChecks']:raise SystemExit(1)
