// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
const query = vi.hoisted(()=>vi.fn());
vi.mock('@neondatabase/serverless',()=>({neon:()=>({query})}));
import { createPublicSqlReader } from '../sql-reader';
afterEach(()=>{vi.restoreAllMocks();query.mockReset();});
it('can make a final witness after the earlier query deadline expired',async()=>{
  const controllers:AbortController[]=[];
  vi.spyOn(AbortSignal,'timeout').mockImplementation(()=>{const controller=new AbortController();controllers.push(controller);return controller.signal;});
  query.mockImplementation(async(_q:string,_p:unknown,options:{fetchOptions:{signal:AbortSignal}})=>{
    options.fetchOptions.signal.throwIfAborted();return [{revision:'42'}];
  });
  const read=createPublicSqlReader('postgresql://fixture:fixture@fixture.invalid/fixture');
  await read('SELECT fixed_public_scope');controllers[0].abort();
  expect(await read('SELECT final_public_scope')).toEqual([{revision:'42'}]);
  expect(controllers).toHaveLength(2);expect(controllers[1].signal.aborted).toBe(false);
});
