// @vitest-environment node
import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { fetchLoopbackRender } from '../loopback-render';

it('renders over real loopback HTTP with the required tenant Host and distinct cookies intact', async () => {
  const host = 'fairbanks-eagle-update-cache.patjackson52.workers.dev';
  const server = createServer((req,res)=>{
    if(req.headers.host!==host||req.headers['x-forwarded-host']!==host||req.headers['x-fieldmapper-public-render']!=='a'.repeat(64)) {res.writeHead(404).end();return;}
    res.writeHead(200,{'content-type':'text/html','set-cookie':['one=fixture; Path=/','two=fixture; Path=/']});
    res.write('<!doctype html><html>');res.end('Original fixture</html>');
  });
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  try {
    const address = server.address();if(!address||typeof address==='string')throw Error('Missing fixture port');
    const response=await fetchLoopbackRender(address.port,'/map','a'.repeat(64));
    expect(response.status).toBe(200);expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(await response.text()).toBe('<!doctype html><html>Original fixture</html>');
  } finally { await new Promise<void>(done=>server.close(()=>done())); }
});
