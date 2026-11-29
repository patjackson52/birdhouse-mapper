// @vitest-environment node
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {view} from './fixture';
import {prepareNativeMedia} from '../media-publisher';
import {prepareBuildAssets} from '../build-assets';
import {NativeArtifactWriter} from '../artifact-writer';
afterEach(()=>vi.restoreAllMocks());

it('joins the other photo-eligibility operations before surfacing a failed photo batch',async()=>{
  const source=view();source.rows.photos=Array.from({length:4},(_,at)=>({...source.rows.photos[0],id:'66666666-6666-4666-8666-66666666666'+at}));source.photoUrls={};
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let started=0,settled=false;
  const writer=new NativeArtifactWriter('F'.repeat(40),async()=>{throw Error('No artifact write expected');});
  const result=prepareNativeMedia(source,'https://api-fixture.run.app',async(_b,_p,id)=>{
    started++;if(id===source.rows.photos[0].id)throw Error('Fixture eligibility failure');await gate;return null;
  },writer).then(()=>{settled=true;},()=>{settled=true;});
  await vi.waitFor(()=>expect(started).toBe(4));expect(settled).toBe(false);release();await result;expect(settled).toBe(true);
});

it('joins already-started build uploads before returning an upload failure',async()=>{
  const root=await mkdtemp(join(tmpdir(),'native-build-work-'));let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});let uploads=0,settled=false;
  try{
    await mkdir(join(root,'.next/static/chunks'),{recursive:true});
    for(let at=0;at<4;at++)await writeFile(join(root,'.next/static/chunks/fixture-'+at+'.js'),'window.fixture='+at+';');
    vi.spyOn(process,'cwd').mockReturnValue(root);
    const writer=new NativeArtifactWriter('F'.repeat(40),async(input,init)=>{
      if(String(input).endsWith('/static'))return Response.json((JSON.parse(String(init?.body)) as {hash:string}[]).map(ref=>ref.hash));
      uploads++;if(uploads===1)throw Error('Fixture upload failure');await gate;return new Response(null,{status:204});
    });
    const result=prepareBuildAssets('fixture-upload-lifetime',writer).then(()=>{settled=true;},()=>{settled=true;});
    await vi.waitFor(()=>expect(uploads).toBe(4));expect(settled).toBe(false);release();await result;expect(settled).toBe(true);
  }finally{release?.();await rm(root,{recursive:true,force:true});}
});
