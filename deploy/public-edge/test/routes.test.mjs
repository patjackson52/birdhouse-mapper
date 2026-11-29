import test from "node:test";
import assert from "node:assert/strict";
import { dispatch } from "../src/index.mts";
import { render } from "../src/render.mts";
import { project } from "../src/snapshot.mts";
import { readWebp } from "../src/media.mts";
import { database, input, id, mediaId } from "./fixtures.mjs";
const origin = "https://local.invalid";
// Routing unit fixture. Real SQLite DO persistence/races use the runtime suite.
const env = () => {
 const DB=database();
 const view=()=>{
  if(DB.db.prepare('SELECT count(*) n FROM pending_writes').get().n)throw Error('Publication pending');
  const raw=DB.db.prepare('SELECT snapshot FROM publication').get().snapshot;
  return raw?{snapshotJson:raw,pointer:{protocol:1,revision:'1'},binding:{epoch:1}}:null;
 };
 const stub={view,media:async id=>JSON.parse(view()?.snapshotJson??'null')?.media.some(m=>m.id===id)??false,
  preparedMedia:()=>false,
  begin:async nonce=>{const {fence}=await import('../src/state.mts');await fence(DB,nonce,'begin');},
  end:async nonce=>{const {fence}=await import('../src/state.mts');await fence(DB,nonce,'end');}};
 return {DB,DIRECTORY:{idFromName:n=>n,get:()=>stub},PUBLIC_HOST:'local.invalid',
  CLOUD_RUN_ORIGIN:'https://fixture.run.app',PAGES_ORIGIN_SECRET:'P'.repeat(40),EDGE_FENCE_SECRET:'F'.repeat(40)};
};
const req = (path, options) => new Request(origin + path, options);
const context = { waitUntil() {} };
test('the production apex redirects reads to the canonical host without forwarding writes or unrelated hosts', async () => {
  const production = {...env(), PUBLIC_HOST:'www.fairbankseagle.org'};
  for (const method of ['GET','HEAD']) {
    const response = await dispatch(new Request('https://fairbankseagle.org/map?item=fixture',{method}),production,context);
    assert.equal(response.status,308); assert.equal(response.headers.get('location'),'https://www.fairbankseagle.org/map?item=fixture');
  }
  for (const url of ['https://fairbankseagle.org/map','https://www.fairbankseagle.org.evil.example/map']) {
    assert.equal((await dispatch(new Request(url,{method:'POST'}),production,context)).status,404);
  }
});
test("original UI mode serves the unchanged Next application instead of a reduced map", async (t) => {
  const e = { ...env(), PUBLIC_DOCUMENT_MODE: 'origin' };
  e.DIRECTORY.get = () => { throw Error('Original document requests must not use reduced data'); };
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push({ url, init });
    return new Response(init.method === 'HEAD' ? null : '<!doctype html><html><body>Original application</body></html>', {
      headers: { 'content-type': 'text/html', 'set-cookie': 'fixture-session=preserved; Secure' },
    });
  });
  for (const [path, init] of [['/', {}], ['/map', {}], ['/map?item=' + id, {}],
    ['/map', { method: 'HEAD' }], ['/map', { headers: { cookie: 'account=fixture', rsc: '1' } }]]) {
    const response = await dispatch(req(path, init), e, context);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-public-prepared'), null);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.ok(response.headers.getSetCookie().includes('fixture-session=preserved; Secure'));
    assert.equal(seen.at(-1).url, 'https://fixture.run.app' + path);
    if (init.method === 'HEAD') assert.equal(response.body, null);
    else assert.match(await response.text(), /Original application/);
  }
  assert.equal(seen.at(-1).init.headers.get('cookie'), 'account=fixture');
  assert.equal(seen.at(-1).init.headers.get('rsc'), '1');
});
test("HTML and inline map JSON only include the closed, escaped projection", async () => {
  const e = env(),
    s = input();
  s.property.puck_root_draft = "not-for-clients";
  s.markers[0].private_note = "not-for-clients";
  s.markers[0].name = "</script><script>alert(1)</script>";
  s.landing.title = "<test>";
  s.landing.components = [
    {
      type: "ButtonGroup",
      buttons: [
        { label: "bad", href: "javascript:thing()" },
        { label: "Map", href: "/map" },
      ],
    },
  ];
  e.DB.seed(s);
  for (const path of ["/", "/map"]) {
    const res = await dispatch(req(path), e, context),
      html = await res.text();
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get("referrer-policy"),
      "strict-origin-when-cross-origin",
    );
    assert.match(res.headers.get("cache-control"), /no-store/);
    assert.doesNotMatch(html, /not-for-clients|javascript:thing|<script>alert/);
  }
  const map = await (await dispatch(req("/map"), e, context)).text();
  assert.match(map, /\\u003c\/script/);
  assert.equal(
    (await dispatch(req("/map", { method: "HEAD" }), e, context)).body,
    null,
  );
  assert.throws(() =>
    project({ ...s, markers: [{ ...s.markers[0], status: "removed" }] }),
  );
});
test("private, queried, non-document and RSC routes keep exact Next path, redirect and session cookies", async (t) => {
  const e = env();
  let seen;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    seen = { url, opts };
    return new Response(null, {
      status: 302,
      headers: {
        location: "https://fixture.run.app/login",
        "set-cookie": "fixture=1",
      },
    });
  });
  for (const [path, options] of [
    ["/?item=" + id, {}],
    ["/map?full=1&item=" + id, {}],
    ["/", { headers: { cookie: "setup_done=1" } }],
    ["/map", { headers: { rsc: "1" } }],
    ["/map", { headers: { authorization: "Bearer fixture" } }],
    ["/", { method: "POST", headers: { "next-action": "fixture" } }],
    ["/go/fixture?legacy=1", {}],
    ["/p/fixture", {}],
    ["/?preview=true", {}],
  ]) {
    const res = await dispatch(req(path, options), e, context);
    assert.equal(seen.url, "https://fixture.run.app" + path);
    assert.equal(seen.opts.redirect, "manual");
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), origin + "/login");
    assert.ok(res.headers.getSetCookie().includes("fixture=1"));
    if (path.includes("full=1"))
      assert.ok(
        res.headers.getSetCookie().some((v) => v.startsWith("fm_full_app=1;")),
      );
    assert.match(res.headers.get("cache-control"), /no-store/);
  }
});
test("metadata and scoped imagery are never served past a fence opened during object lookup", async () => {
  const e = env(),
    s = input();
  s.media = [{ id: mediaId, contentType: "image/webp" }];
  s.landing.heroMediaId = mediaId;
  e.DB.seed(s);
  const { fence } = await import("../src/state.mts");
  e.MEDIA = {
    async get() {
      await fence(e.DB, id, "begin");
      return {
        size: 2,
        httpMetadata: { contentType: "image/webp" },
        body: new Uint8Array([1, 2]),
      };
    },
  };
  await assert.rejects(dispatch(req("/_edge/asset/" + mediaId), e, context));
});
test("declared image, missing asset and projected hero timing select actual visual", async () => {
  const e = env(),
    s = input();
  s.media = [{ id: mediaId, contentType: "image/webp" }];
  s.landing.heroMediaId = mediaId;
  e.DB.seed(s);
  e.MEDIA = {
    async get() {
      return null;
    },
  };
  assert.equal(
    (await dispatch(req("/_edge/asset/" + mediaId), e, context)).status,
    404,
  );
  const html = render(project(s), false);
  assert.match(html, /<img[^>]+data-perf-visual/);
  assert.doesNotMatch(html, /<section[^>]+data-perf-visual/);
  assert.equal(
    (await dispatch(req("/_edge/asset/" + "cd".repeat(32)), e, context)).status,
    410,
  );
});
test("fence is only accessible with correct secret, nonce, method and no body", async () => {
  const e = env(),
    headers = { "x-fence-action": "begin", "x-fence-nonce": id };
  assert.equal(
    (
      await dispatch(
        req("/_edge/fence", { method: "POST", headers }),
        e,
        context,
      )
    ).status,
    404,
  );
  headers.authorization = "Bearer " + e.EDGE_FENCE_SECRET;
  assert.equal(
    (
      await dispatch(
        req("/_edge/fence", { method: "POST", headers }),
        e,
        context,
      )
    ).status,
    204,
  );
  assert.equal(
    e.DB.db.prepare("SELECT count(*) AS n FROM pending_writes").get().n,
    1,
  );
});
test("media ingestion rejects metadata and overlong binary before writing", async () => {
  const bmp = Buffer.alloc(24);
  bmp.write("RIFF");
  bmp.writeUInt32LE(16, 4);
  bmp.write("WEBP", 8);
  bmp.write("EXIF", 12);
  bmp.writeUInt32LE(4, 16);
  const r = (bytes) =>
    new Request(origin, {
      method: "POST",
      headers: { "content-type": "image/webp" },
      body: bytes,
    });
  assert.equal(await readWebp(r(bmp)), null);
  assert.equal(await readWebp(r(Buffer.alloc(1048577))), null);
});

test("unpublished landing falls back to permitted map, revoked map never renders coordinates", async () => {
  const e = env(),
    s = input();
  s.landing.published = false;
  e.DB.seed(s);
  assert.match(
    await (await dispatch(req("/"), e, context)).text(),
    /id="public-map"/,
  );
  s.property.mapAllowed = false;
  e.DB.seed(s);
  assert.equal((await dispatch(req("/map"), e, context)).status, 404);
  assert.equal((await dispatch(req("/"), e, context)).status, 404);
});

test("snapshot link projection keeps only public same-origin page paths", async () => {
  const { href } = await import("../src/snapshot.mts");
  for (const value of ["/", "/map", "/about", "/list"])
    assert.equal(href(value), value);
  for (const value of [
    "/preserve-news",
    "/map?item=private",
    "/signin",
    "/org",
    "/org/members",
    "/account",
    "/auth-token",
    "/invite",
    "/invite/secret",
    "/storage",
    "/signed-url",
    "/private",
    "/go/link",
    "/map#id",
    "//private.invalid",
    "/%2fsigned",
    "https://public.invalid/",
  ])
    assert.equal(href(value), "", value);
});

test("only explicit immutable content-hashed Next code may enter the shared cache, anonymously", async (t) => {
  const e = env(),
    path = "/_next/static/chunks/app/map/page-aabbccdd11223344.js";
  let headers = {
    "content-type": "text/javascript",
    "cache-control": "public, max-age=31536000, immutable",
  };
  let calls = 0,
    received;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls++;
    received = opts.headers;
    return new Response("fixture", { headers });
  });
  const saved = new Map();
  const cache = {
    match: async (req) => saved.get(req.url)?.clone(),
    put: async (req, res) => {
      saved.set(req.url, res);
    },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    value: { default: cache },
    configurable: true,
  });
  try {
    const ctx = { waitUntil() {} };
    let res = await dispatch(
      req(path, {
        headers: { cookie: "private=1", authorization: "Bearer private" },
      }),
      e,
      ctx,
    );
    assert.match(res.headers.get("cache-control"), /immutable/);
    assert.equal(received.has("cookie"), false);
    assert.equal(received.has("authorization"), false);
    res = await dispatch(req(path), e, ctx);
    assert.equal(calls, 1);
    assert.equal(await res.text(), "fixture");
    saved.clear();
    for (const extra of [
      { "set-cookie": "private=1" },
      { "cache-control": "private, no-store" },
      { "content-type": "text/html" },
      { vary: "Cookie" },
      { "cdn-cache-control": "private, no-store" },
    ]) {
      headers = {
        "content-type": "text/javascript",
        "cache-control": "public, max-age=31536000, immutable",
        ...extra,
      };
      const bad = await dispatch(req(path), e, ctx);
      assert.match(bad.headers.get("cache-control"), /no-store/);
      assert.equal(saved.size, 0);
    }
    headers = {
      "content-type": "text/javascript",
      "cache-control": "public, max-age=31536000, immutable",
    };
    for (const invalid of [
      "/_next/static/chunks/app/map/page.js",
      path + "?v=private",
      "/_next/static/data/aabbccdd11223344.json",
      "/_next/static/chunks/page-aabbccdd11223344.js.map",
    ]) {
      assert.match(
        (await dispatch(req(invalid), e, ctx)).headers.get("cache-control"),
        /no-store/,
      );
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "caches", previous);
    else delete globalThis.caches;
  }
});

test("browser icon is inline, and explicit favicon reads require no bindings or external requests", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => {
    throw Error("Unexpected origin or database read");
  });
  const local = { PUBLIC_HOST: "local.invalid" };
  for (const isMap of [false, true]) {
    const html = render(project(input()), isMap);
    const inline = html.match(
      /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,([^"]+)"/,
    );
    assert.ok(inline);
    const get = await dispatch(
      req("/favicon.ico", {
        headers: isMap ? { cookie: "private=fixture" } : {},
      }),
      local,
      context,
    );
    assert.equal(get.status, 200);
    assert.match(get.headers.get("content-type"), /^image\/svg\+xml/);
    assert.equal(get.headers.get("set-cookie"), null);
    assert.equal(await get.text(), decodeURIComponent(inline[1]));
  }
  const head = await dispatch(
    req("/favicon.ico?version=1", { method: "HEAD" }),
    local,
    context,
  );
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get("cache-control"), "no-store");
  assert.equal(fetch.mock.calls.length, 0);
});

test("only an exact setup flag can re-enter published landing and map without a session", async (t) => {
  const e = env();
  e.DB.seed(input());
  let relays = 0;
  t.mock.method(globalThis, "fetch", async () => {
    relays++;
    return new Response("full application", {
      headers: { "content-type": "text/html" },
    });
  });
  for (const path of ["/", "/map"]) {
    const publicPage = await dispatch(
      req(path, { headers: { cookie: "setup_done=true" } }),
      e,
      context,
    );
    assert.match(await publicPage.text(), /href="\/login"/);
  }
  assert.equal(relays, 0);
  for (const cookie of [
    "",
    "setup_done=true;",
    "setup_done=true; setup_done=true",
    "setup_done=true; fm_full_app=1",
    "setup_done=true; sb-session=x",
    "setup_done=false",
    "setup_done=TRUE",
    "foo=setup_done=true",
    "setup_done=%74rue",
    "setup_done=true,other=x",
  ]) {
    assert.equal(
      await (
        await dispatch(req("/", { headers: { cookie } }), e, context)
      ).text(),
      "full application",
    );
  }
  assert.equal(relays, 10);
});

test("offline preparation routes use only neutral code, and the HEAD click handler is CSP-hashed", async () => {
  const { createHash } = await import("node:crypto");
  const { assets } = await import("../dist/manifest.mts");
  const e = env();
  e.DB.seed(input());
  const landing = await dispatch(req("/"), e, context),
    html = await landing.text();
  const inline = html.match(
    /<head>[\s\S]*?<script>([\s\S]*?)<\/script><\/head>/,
  )?.[1];
  assert.ok(inline);
  const hash = createHash("sha256").update(inline).digest("base64");
  assert.match(
    landing.headers.get("content-security-policy"),
    new RegExp("script-src[^;]+sha256-"),
  );
  assert.ok(
    landing.headers
      .get("content-security-policy")
      .includes("'sha256-" + hash + "'"),
  );
  assert.ok(
    !landing.headers
      .get("content-security-policy")
      .match(/script-src[^;]*unsafe-inline/),
  );
  assert.ok(html.indexOf('id="wake-status"') < html.indexOf('href="/login"'));
  const local = { PUBLIC_HOST: "local.invalid" };
  const response = await dispatch(
    req("/_edge/offline/shell", { headers: { cookie: "fixture=secret" } }),
    local,
    context,
  );
  assert.equal(response.headers.get("x-offline-script"), assets.offline);
  assert.equal(response.headers.get("x-offline-style"), assets.workspace);
  const shell = await response.text();
  assert.doesNotMatch(shell, /fixture|Published preserve|private/);
  assert.match(shell, /id="workspace" hidden/);
  assert.equal(
    (
      await dispatch(
        req("/_edge/offline/ping", { method: "HEAD" }),
        local,
        context,
      )
    ).status,
    204,
  );
});
