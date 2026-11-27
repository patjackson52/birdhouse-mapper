import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeGatewayConfig,routeRequest} from './gateway.mjs';
const fake = role => 'header.' + Buffer.from(JSON.stringify({role, ref:'fairbanks-staging'})).toString('base64url') + '.fixture';
const env = {STAGING_API_URL:'https://compat.run.app', STAGING_SITE_URL:'https://staging.pages.dev',
  ANON_KEY:fake('anon'), SERVICE_KEY:fake('service_role')};
const config = makeGatewayConfig(env);
const route = (url, extra = {}, method = 'GET') => routeRequest({method,url,headers:{
  host:'compat.run.app',origin:env.STAGING_SITE_URL,...extra}},config);
test('fixed REST/Auth/Storage routes strip exactly one prefix, preserve filters, bearer identity and Range', () => {
  for(const [prefix,port] of [['rest',3000],['auth',9999],['storage',5000]]){
    const r=route('/'+prefix+'/v1/demo?col=eq.7',{apikey:env.ANON_KEY,authorization:'Bearer user',range:'0-4','x-forwarded-host':'other'});
    assert.equal(r.port,port);
    assert.equal(r.path,'/demo?col=eq.7');
    assert.equal(r.headers.authorization,'Bearer user');
    assert.equal(r.headers.range,'0-4');
    assert.equal(r.headers['x-forwarded-host'],'compat.run.app');
  }
});
test('wrong hosts, wrong origins, invalid keys and other prefixes fail closed', () => {
  assert.equal(route('/rest/v1/items', {origin:'https://other.example'}).status,403);
  assert.equal(route('/auth/v1/verify', {host:'other.example'}).status,404);
  assert.equal(route('/rest/v1/items',{apikey:'incorrect'}).status,401);
  assert.equal(route('/rest/v10/path',{apikey:env.ANON_KEY}).status,404);
  assert.equal(route('//other.example/postgrest').status,404);
  assert.equal(route('/storage/v1/object/private/item').status,401);
  assert.equal(route('/auth/v1/admin/users').status,401);
});
test('browser preflight, public images, signed URLs and auth landings work without an API key', () => {
  assert.equal(route('/rest/v1/items',{},'OPTIONS').status,204);
  assert.equal(route('/storage/v1/object/public/gallery/one.jpg').port,5000);
  assert.equal(route('/storage/v1/object/sign/vault/photo?token=fixture').port,5000);
  assert.equal(route('/auth/v1/verify?token=fixture').port,9999);
  assert.equal(route('/auth/v1/callback?code=fixture').port,9999);
  assert.equal(route('/auth/v1/authorize?provider=google').port,9999);
});

test('streams a credentialed SDK upload to the fixed sidecar and preserves response CORS, status and bytes', async t => {
  const {default:http} = await import('node:http');
  const {Readable, Writable} = await import('node:stream');
  const {finished} = await import('node:stream/promises');
  const {createGateway} = await import('./gateway.mjs');
  const upload = [];
  t.mock.method(http, 'request', (destination, onResponse) => {
    assert.equal(destination.hostname, '127.0.0.1');
    assert.equal(destination.port, 5000);
    assert.equal(destination.path, '/object/photos/picture');
    assert.equal(destination.headers.authorization, 'Bearer user');
    assert.equal(destination.headers['x-fieldmapper-origin-secret'], undefined);
    return new Writable({
      write(chunk, _, done) { upload.push(chunk); done(); },
      final(done) {
        const incoming = Readable.from(['{"ok":true}']);
        Object.assign(incoming, {statusCode:201, headers:{
          'access-control-allow-origin':'*','content-type':'application/json','transfer-encoding':'chunked'
        }});
        onResponse(incoming);
        done();
      }
    });
  });
  const req = Object.assign(Readable.from([Buffer.from([1,2]), Buffer.from([3])]), {
    url:'/storage/v1/object/photos/picture', method:'POST', headers:{
      host:'compat.run.app',origin:env.STAGING_SITE_URL,apikey:env.ANON_KEY,authorization:'Bearer user',
      'x-fieldmapper-origin-secret':'forged'
    }
  });
  const output=[];
  const res=new Writable({write(chunk, _, done){output.push(chunk);done();}});
  res.writeHead = (status, headers) => {
    assert.equal(status,201);
    assert.equal(headers['access-control-allow-origin'],env.STAGING_SITE_URL);
    assert.equal(headers['transfer-encoding'],undefined);
    assert.match(headers['cache-control'], /no-store/);
    return res;
  };
  const server = createGateway(config);
  server.emit('request',req,res);
  await finished(res);
  assert.deepEqual(Buffer.concat(upload),Buffer.from([1,2,3]));
  assert.equal(Buffer.concat(output).toString(),'{"ok":true}');
});
