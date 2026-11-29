// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { prepare, canonical } from '../src/publication.mts';
import { input } from './fixtures.mjs';
const source=(revision='1')=>({revision,snapshot:input(),geometry:[],redirects:[],openIntents:0});
describe('closed independently versioned public publication',()=>{
 it('reuses unchanged large/data components and changes only marker+manifest hashes',async()=>{
  const one=await prepare(source());const raw=source('2');raw.snapshot.markers[0].name='Canonical changed';const two=await prepare(raw);
  expect(one).not.toBeNull();expect(two).not.toBeNull();
  expect(two!.manifest.components.markers).not.toBe(one!.manifest.components.markers);
  for(const name of ['types','property','settings','branding','geometry','media','redirects'] as const)expect(two!.manifest.components[name]).toBe(one!.manifest.components[name]);
  expect(canonical(two)).not.toContain('source_filename');
 });
 it('refuses open intents, bad revision and missing body dependencies',async()=>{
  await expect(prepare({...source(),openIntents:1})).rejects.toThrow();
  await expect(prepare(source('01'))).rejects.toThrow();
 });
 it('strips private fields and rejects malformed or unbounded geometry before publication',async()=>{
  const base=source();Object.assign(base.snapshot.markers[0],{private_note:'private fixture'});
  const layer={id:'30000000-0000-4000-8000-000000000001',name:'Public layer',color:'#123456',opacity:.5,visible_default:true,
   source_filename:'private fixture',geojson:{type:'FeatureCollection',features:[{type:'Feature',properties:{private:'private fixture'},geometry:{type:'Point',coordinates:[12,34]}}]}};
  const good=await prepare({...base,geometry:[layer]});const body=good!.bodies.find(b=>b.kind==='geometry')!;
  expect(canonical(good)).not.toContain('private fixture');expect(JSON.parse(body.json)[0].geojson.features[0].properties).toEqual({});
  for(const coordinates of [[[1,2]],[190,0],[1],[0,0,Infinity]])await expect(prepare({...base,geometry:[{...layer,geojson:{...layer.geojson,features:[{geometry:{type:'Point',coordinates}}]}}]})).rejects.toThrow();
 });
});
