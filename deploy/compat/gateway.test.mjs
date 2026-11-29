import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeGatewayConfig,routeRequest,needsPublicationFence,createGateway} from './gateway.mjs';
const fake = role => 'header.' + Buffer.from(JSON.stringify({role, ref:'fairbanks-staging'})).toString('base64url') + '.fixture';
const env = {STAGING_API_URL:'https://compat.run.app', STAGING_SITE_URL:'https://staging.pages.dev',
  ANON_KEY:fake('anon'), SERVICE_KEY:fake('service_role')};
const config = makeGatewayConfig(env);
test('production uses its exact API and separate token scope', () => {
  const token = role => 'header.' + Buffer.from(JSON.stringify({role, ref:'fairbanks-production'})).toString('base64url') + '.fixture';
  const production = {...env, STAGING_SITE_URL:'https://www.fairbankseagle.org',
    STAGING_API_URL:'https://fairbanks-compat-production-89400879355.us-east1.run.app',
    ANON_KEY:token('anon'), SERVICE_KEY:token('service_role')};
  assert.equal(makeGatewayConfig(production).site, production.STAGING_SITE_URL);
  assert.throws(()=>makeGatewayConfig({...production, STAGING_API_URL:'https://compat.run.app'}));
  assert.throws(()=>makeGatewayConfig({...production, ANON_KEY:env.ANON_KEY}));
  assert.throws(()=>makeGatewayConfig({...production, STAGING_SITE_URL:'https://untrusted.example'}));
});
test('publication writes include offline REST, storage and RPC without warming auth/read paths', () => {
  for (const [path,method] of [['/rest/v1/items','PATCH'],['/rest/v1/properties?x=eq.1','DELETE'],
    ['/storage/v1/object/example','POST'],['/rest/v1/rpc/publish','GET']]) {
    assert.equal(needsPublicationFence(path,method),true);
  }
  for (const path of ['/rest/v1/properties?select=id','/auth/v1/token','/storage/v1/object/public/example/a']) {
    assert.equal(needsPublicationFence(path,'GET'),false);
  }
  assert.equal(needsPublicationFence('/rest/v1/rpc/log_scan','POST'),false);
  assert.equal(needsPublicationFence('/rest/v1/rpc/log_scan?other=1','POST'),true);
  const site='https://experiment.account.workers.dev';
  assert.equal(makeGatewayConfig({...env,STAGING_SITE_URL:site,
    PUBLIC_EDGE_FENCE_URL:site+'/_edge/fence',PUBLIC_EDGE_FENCE_SECRET:'x'.repeat(32)}).site,site);
  assert.throws(()=>makeGatewayConfig({...env,PUBLIC_EDGE_FENCE_URL:'https://other.example',
    PUBLIC_EDGE_FENCE_SECRET:'x'.repeat(32)}));
});

test('profile-producing auth operations acquire publication intents while refresh and reads remain independent', () => {
  for (const [path,method] of [
    ['/auth/v1/signup','POST'], ['/auth/v1/user','PUT'], ['/auth/v1/invite','POST'],
    ['/auth/v1/admin/users','POST'], ['/auth/v1/admin/users/fixture','PUT'],
    ['/auth/v1/admin/users/fixture?should_soft_delete=false','DELETE'],
    ['/auth/v1/callback?code=fixture','GET'], ['/auth/v1/verify?token_hash=fixture','GET'],
    ['/auth/v1/otp','POST'], ['/auth/v1/admin/generate_link','POST'],
    ['/auth/v1/token?grant_type=id_token','POST'], ['/auth/v1/token?grant_type=pkce','POST'],
    ['/auth/v1/token?grant_type=password&grant_type=id_token','POST'], ['/auth/v1/token','POST'],
  ]) assert.equal(needsPublicationFence(path,method),true);
  for (const [path,method] of [
    ['/auth/v1/token?grant_type=password','POST'], ['/auth/v1/token?grant_type=refresh_token','POST'],
    ['/auth/v1/logout','POST'], ['/auth/v1/user','GET'], ['/auth/v1/admin/users','GET'],
    ['/auth/v1/authorize?provider=google','GET'], ['/auth/v1/settings','GET'],
  ]) assert.equal(needsPublicationFence(path,method),false);
});

test('write remains fenced until full upstream completion; failed acquisition never forwards', async t => {
  const {default:http}=await import('node:http');
  const {Readable,Writable}=await import('node:stream');
  const {finished}=await import('node:stream/promises');
  const events=[];
  let failBegin=false;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const action=init.headers['x-fence-action'];events.push(action);
    assert.match(init.headers['x-fence-nonce'],/^[a-f0-9-]{36}$/);
    return new Response(null,{status:failBegin?503:204});
  });
  t.mock.method(http,'request',(_,response)=>new Writable({write(_c,_e,done){done();},final(done){
    events.push('forwarded');const incoming=Readable.from(['{}']);
    Object.assign(incoming,{statusCode:200,headers:{}});response(incoming);done();
  }}));
  const fenced=makeGatewayConfig({...env,PUBLIC_EDGE_FENCE_URL:env.STAGING_SITE_URL+'/_edge/fence',PUBLIC_EDGE_FENCE_SECRET:'x'.repeat(32)});
  const server=createGateway(fenced);
  async function invoke(){
    const req=Object.assign(Readable.from(['{}']),{method:'PATCH',url:'/rest/v1/items',headers:{host:'compat.run.app',apikey:env.ANON_KEY}});
    const res=new Writable({write(_c,_e,done){done();}});let status;
    res.writeHead=(s)=>{status=s;return res;};
    server.emit('request',req,res);await finished(res);return status;
  }
  assert.equal(await invoke(),200);assert.deepEqual(events,['begin','forwarded','end']);
  events.length=0;failBegin=true;
  assert.equal(await invoke(),503);assert.deepEqual(events,['begin']);
});

test('a fenced response cannot finish or redirect before durable end acknowledgement', async t => {
  const {default:http,createServer,request}=await import('node:http');
  const {once}=await import('node:events');
  const {setImmediate:tick}=await import('node:timers/promises');
  let active;
  const handler=(req,res)=>{req.resume();const headers={'content-length':String(Buffer.byteLength(active.body))};
    if(active.status===302)headers.location=env.STAGING_SITE_URL+'/';res.writeHead(active.status,headers);res.end(active.body);};
  const backend=createServer(handler).listen(0,'127.0.0.1');await once(backend,'listening');
  const fenced=makeGatewayConfig({...env,PUBLIC_EDGE_FENCE_URL:env.STAGING_SITE_URL+'/_edge/fence',PUBLIC_EDGE_FENCE_SECRET:'x'.repeat(32)});
  const gateway=createGateway(fenced).listen(0,'127.0.0.1');await once(gateway,'listening');
  t.after(()=>{gateway.closeAllConnections();gateway.close();backend.closeAllConnections();backend.close();});
  for(const scenario of [
    {method:'POST',path:'/auth/v1/signup',status:200,body:'{}'},
    {method:'DELETE',path:'/rest/v1/items',status:204,body:''},
    {method:'GET',path:'/auth/v1/callback?code=fixture',status:302,body:''},
  ]){
    active=scenario;let releaseEnd,started,complete=false,headersReceived=false;
    const endStarted=new Promise(resolve=>{started=resolve;});
    const endGate=new Promise(resolve=>{releaseEnd=resolve;});
    t.mock.method(http,'request',(options,callback)=>request({...options,port:backend.address().port},callback));
    t.mock.method(globalThis,'fetch',async(_url,init)=>{if(init.headers['x-fence-action']==='end'){started();await endGate;}return new Response(null,{status:204});});
    const finished=new Promise((resolve,reject)=>{
      const client=request({hostname:'127.0.0.1',port:gateway.address().port,path:scenario.path,method:scenario.method,agent:false,
        headers:{host:'compat.run.app',apikey:env.ANON_KEY}},res=>{
        headersReceived=true;const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>{complete=true;resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()});});
      });client.on('error',reject);client.end();
    });
    try{
      await endStarted;await tick();await tick();
      assert.equal(complete,false,'client completed before acknowledged publication job');
      if(scenario.status!==200)assert.equal(headersReceived,false,'bodyless/redirect headers completed the HTTP response early');
    }finally{releaseEnd();}
    const result=await finished;assert.equal(result.status,scenario.status);assert.equal(result.body,scenario.body);
    assert.equal(result.headers['x-publication-state'],'queued');
    t.mock.restoreAll();
  }
});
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

test('relays fixed-length and streamed request bodies byte-for-byte over HTTP', async t => {
  const {default: http} = await import('node:http');
  const {once} = await import('node:events');
  const {createGateway} = await import('./gateway.mjs');
  const received = [];
  const storage = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({method: req.method, headers: req.headers, body: Buffer.concat(chunks)});
    res.writeHead(200).end();
  });
  const gateway = createGateway(config);
  for (const server of [storage, gateway]) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
  }

  // Use a free port for the Storage fixture while exercising both real HTTP hops.
  const request = http.request;
  t.mock.method(http, 'request', (options, callback) => {
    assert.equal(options.hostname, '127.0.0.1');
    assert.equal(options.port, 5000);
    return request({...options, port: storage.address().port}, callback);
  });

  const json = Buffer.from('{"prefixes":["sample/é.jpg","sample/b.jpg"]}');
  const binary = Buffer.from([0, 255, 1, 127, 0, 128]);
  for (const [method, body, framedByLength] of [
    ['DELETE', json, true], ['DELETE', json, false],
    ['POST', binary, true], ['POST', binary, false],
  ]) {
    const framing = framedByLength ? {'content-length': String(body.length)} : {'transfer-encoding': 'chunked'};
    const client = request({
      hostname: '127.0.0.1', port: gateway.address().port, method,
      path: '/storage/v1/object/test-bucket', agent: false,
      headers: {
        host: 'compat.run.app', apikey: env.ANON_KEY,
        'content-type': method === 'DELETE' ? 'application/json' : 'application/octet-stream',
        ...framing,
      },
    });
    const response = once(client, 'response');
    client.write(body.subarray(0, 2));
    client.end(body.subarray(2));
    const [res] = await response;
    res.resume();
    await once(res, 'end');
    assert.equal(res.statusCode, 200);
    const actual = received.shift();
    assert.equal(actual.method, method);
    assert.deepEqual(actual.body, body);
    assert.equal(actual.headers['content-length'], framing['content-length']);
    assert.equal(actual.headers['transfer-encoding'], framing['transfer-encoding']);
  }
});
