import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { dispatch } from "../src/index.mts";
import { fence } from "../src/state.mts";
import { database, input, id } from "./fixtures.mjs";
const site = "https://fixture.invalid";
function setup(t, { eligible = true, onLookup, known = false } = {}) {
  const env = {
    DB: database(),
    PUBLIC_HOST: "fixture.invalid",
    CLOUD_RUN_ORIGIN: "https://web-fixture.run.app",
    PAGES_ORIGIN_SECRET: "F".repeat(40),
    EDGE_DATABASE_URL:
      "postgresql://fixture:fixture@unit-test.neon.tech/fixture",
    COMPAT_API_URL: "https://api-fixture.run.app",
    PUBLIC_ANON_KEY: "synthetic-anonymous-key",
  };
  env.DB.seed(input());
  const stub={view:async()=>({snapshotJson:JSON.stringify(input()),pointer:{components:{redirects:'fixture'}}}),
   body:async()=>{const before=env.DB.db.prepare('SELECT epoch FROM publication').get().epoch;
    await onLookup?.(env.DB);
    const after=env.DB.db.prepare('SELECT epoch FROM publication').get().epoch;
    if(before!==after)throw Error('Publication changed');
    return {json:JSON.stringify(eligible?['test-kiosk']:[])};}};
  env.DIRECTORY={idFromName:n=>n,get:()=>stub};
  const lookups = [],
    scans = [],
    full = [],
    background = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const target = new URL(url);
    if (target.hostname.endsWith(".neon.tech")) {
      const query = JSON.parse(init.body);
      if (query.query.includes("edge.public_snapshot()"))
        return Response.json({
          fields: [{ name: "snapshot", dataTypeID: 3802 }],
          rows: [[JSON.stringify(input())]],
        });
      lookups.push(query);
      await onLookup?.(env.DB);
      return Response.json({
        fields: [{ name: "eligible", dataTypeID: 16 }],
        rows: [[eligible ? "t" : "f"]],
      });
    }
    if (target.origin === env.COMPAT_API_URL) {
      scans.push({ target, init });
      return new Response(null, { status: 204 });
    }
    if (target.origin === env.CLOUD_RUN_ORIGIN) {
      full.push(target);
      return new Response(null, {
        status: 302,
        headers: { location: "/legacy" },
      });
    }
    throw Error("Unexpected fixture URL");
  });
  return {
    env,
    lookups,
    scans,
    full,
    background,
    run: (path, options) =>
      dispatch(new Request(site + path, options), env, {
        waitUntil: (p) => background.push(p),
      }),
  };
}
test("an eligible public QR returns the canonical landing and posts one source-compatible scan", async (t) => {
  const q = setup(t, { known: true });
  const response = await q.run("/go/test-kiosk", {
    headers: {
      "cf-connecting-ip": "192.0.2.1",
      "x-forwarded-for": "198.51.100.2",
      "user-agent": "fixture-agent",
    },
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), site + "/");
  assert.match(response.headers.get("cache-control"), /no-store/);
  await Promise.all(q.background);
  assert.equal(q.scans.length, 1);
  assert.equal(q.full.length, 0);
  assert.equal(q.lookups.length, 0); // Durable prepared eligibility, no SQL read.
  const { target, init } = q.scans[0];
  assert.equal(target.pathname, "/rest/v1/rpc/log_scan");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.deepEqual(Object.keys(init.headers).sort(), [
    "apikey",
    "content-type",
  ]);
  assert.equal(init.headers.apikey, q.env.PUBLIC_ANON_KEY);
  const body = JSON.parse(init.body);
  assert.deepEqual(body, {
    slug_param: "test-kiosk",
    user_agent_param: "fixture-agent",
    ip_hash_param: createHash("sha256")
      .update("192.0.2.1")
      .digest("hex")
      .slice(0, 16),
  });
  assert.ok(!init.body.includes("192.0.2.1"));
});
test("HEAD does not count; eligibility comes from durable prepared publication", async (t) => {
  const q = setup(t);
  assert.equal((await q.run("/go/test-kiosk", { method: "HEAD" })).status, 302);
  assert.equal(q.background.length, 0);
  assert.equal(q.scans.length, 0);
  await q.run("/go/test-kiosk");
  await q.run("/go/test-kiosk");
  await Promise.all(q.background);
  assert.equal(q.lookups.length, 0);
  assert.equal(q.scans.length, 2);
});
test("unknown, private, multiple-segment, prefetched or queried redirects remain with full Next", async (t) => {
  const q = setup(t, { eligible: false });
  for (const [path, opts] of [
    ["/go/test-kiosk", {}],
    ["/go/test-kiosk?preview=true", {}],
    ["/go/test-kiosk", { headers: { cookie: "session=test" } }],
    ["/go/test-kiosk", { headers: { authorization: "Bearer fixture" } }],
    ["/go/test-kiosk", { headers: { "sec-purpose": "prefetch" } }],
    ["/go/test-kiosk", { method: "POST" }],
    ["/go/a/b", {}],
    ["/go/a%2Fb", {}],
  ]) {
    const result = await q.run(path, opts);
    assert.equal(result.headers.get("location"), "/legacy");
  }
  assert.equal(q.full.length, 8);
  assert.equal(q.lookups.length, 0);
  assert.equal(q.background.length, 0);
});
test("a write crossing a positive lookup cannot return the old redirect or log a scan", async (t) => {
  const q = setup(t, {
    onLookup: async (db) => {
      await fence(db, id, "begin");
      await fence(db, id, "end");
      db.seed(input());
    },
  });
  await assert.rejects(q.run('/go/test-kiosk'),/Publication changed/);
  assert.equal(q.full.length, 0);
  assert.equal(q.background.length, 0);
});
