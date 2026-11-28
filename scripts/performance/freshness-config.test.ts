import {describe,it,expect} from 'vitest';
import {freshnessConfig,mutationFor,canonicalMarker,reconcileObserverResume} from './freshness-config';
import {UPDATE_CACHE_ORIGIN} from './target-guards';
const id=(n:number)=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
function raw() {
  const markers=Array.from({length:8},(_,i)=>({id:id(i+10),name:'Synthetic '+i,status:'active',latitude:50+i/1000,longitude:-100}));
  const marker=markers[7];
  return {target:'update-cache',protocol:'durable-public-v1',origin:UPDATE_CACHE_ORIGIN,apiOrigin:'https://fairbanks-compat-cache-89400879355.us-east1.run.app',
    credentials:{anonKey:'synthetic-anon-key-value',accessToken:'synthetic-access-token',publicationSecret:'synthetic-publication-fence'},
    fixture:{runId:id(1),orgId:id(2),propertyId:id(3),itemId:marker.id,itemTypeId:id(4),
      initialRecord:{...marker,org_id:id(2),property_id:id(3),item_type_id:id(4)},expectedMarkers:markers,
      positions:[{latitude:50,longitude:-100},{latitude:50.002,longitude:-100.001}]},profile:'desktop',location:'local'};
}
describe('staging-only normal freshness plan',()=>{
  it('accepts only the supplied new origin/API and own guarded eight-marker fixture',()=>{
    expect(freshnessConfig(raw()).markerNames).toHaveLength(8);
    for(const patch of [{origin:'https://fairbanks-eagle-performance.patjackson52.workers.dev'},
      {apiOrigin:'https://fairbanks-compat-perf-89400879355.us-east1.run.app'}, {target:'production'}, {location:'remote'}])
      expect(()=>freshnessConfig({...raw(),...patch})).toThrow();
    const r=raw();r.fixture.initialRecord.org_id=id(999);expect(()=>freshnessConfig(r)).toThrow();
  });
  it('declares exactly fifty name, thirty status and twenty position changes with no no-op',()=>{
    const c=freshnessConfig(raw()),counts:Record<string,number>={};let marker=c.marker;
    for(let trial=1;trial<=100;trial++){const p=mutationFor(c,marker,trial);counts[p.operation]=(counts[p.operation]||0)+1;
      expect(p.expected).not.toEqual(marker);marker=p.expected;}
    expect(counts).toEqual({'marker-name':50,'marker-status':30,'marker-position':20});
  });
  it('rejects a missing, extra, cross-property or noncanonical write representation',()=>{
    const r=raw(),c=freshnessConfig(r);
    expect(canonicalMarker([r.fixture.initialRecord],c,c.marker)).toEqual(c.marker);
    for(const result of [[],[r.fixture.initialRecord,r.fixture.initialRecord],[{...r.fixture.initialRecord,status:'planned'}],
      [{...r.fixture.initialRecord,property_id:id(999)}]])expect(()=>canonicalMarker(result,c,c.marker)).toThrow();
  });
  it('allows only the predeclared known first-edit reconciliation and a unique edit101',()=>{
    const c=freshnessConfig(raw()),first=mutationFor(c,c.marker,1);
    const rows=[{trial:1,state:'intent',patch:first.patch,expected:first.expected},{trial:1,state:'committed',canonical:first.expected},
      {trial:1,state:'measured',receipt:{state:'published'}}];
    expect(reconcileObserverResume(c,rows)).toEqual(first.expected);
    expect(()=>reconcileObserverResume(c,[...rows,{trial:2,state:'intent'}])).toThrow();
    expect(()=>reconcileObserverResume(c,[rows[0],{...rows[1],state:'unknown'},rows[2]])).toThrow();
    const replacement=mutationFor(c,first.expected,101);expect(replacement.operation).toBe('marker-name');
    expect(replacement.expected.name).toMatch(/ 101$/);expect(replacement.expected.name).not.toBe(first.expected.name);
  });
  it('reconciles every known edit through48 and cannot replay or skip an intent',()=>{
    const c=freshnessConfig(raw()),rows:unknown[]=[];let marker=c.marker;
    for(let trial=1;trial<=48;trial++){const plan=mutationFor(c,marker,trial);rows.push(
      {trial,state:'intent',patch:plan.patch,expected:plan.expected},{trial,state:'committed',canonical:plan.expected},
      {trial,state:'measured',receipt:{state:'published'}});marker=plan.expected;}
    expect(reconcileObserverResume(c,rows)).toEqual(marker);
    expect(()=>reconcileObserverResume(c,rows.slice(3))).toThrow();
    expect(()=>reconcileObserverResume(c,[...rows,{trial:49,state:'unknown'}])).toThrow();
    expect(mutationFor(c,marker,49).expected).not.toEqual(marker);
  });
});
