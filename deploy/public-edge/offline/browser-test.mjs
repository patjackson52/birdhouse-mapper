// Hermetic browser fixture. The experiment hostname resolves only to this TLS server.
import { createServer } from "node:https";
import { execFileSync } from "node:child_process";
import { X509Certificate, createHash } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { offlineShell } from "./shell.mts";
import { assets } from "../dist/manifest.mts";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = resolve(root, "../..");
const host = "fairbanks-eagle-performance.patjackson52.workers.dev",
  origin = "https://" + host;
const A = "10000000-0000-4000-8000-000000000001",
  B = "10000000-0000-4000-8000-000000000002",
  T = "10000000-0000-4000-8000-000000000003";
const prop = "20000000-0000-4000-8000-000000000001",
  org = "30000000-0000-4000-8000-000000000001",
  type = "40000000-0000-4000-8000-000000000001";
const marker = (i) =>
  "50000000-0000-4000-8000-" + String(i + 1).padStart(12, "0");
const onceListen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const json64 = (s) => Buffer.from(JSON.stringify(s)).toString("base64url");
function auth(subject, nonce = "fixed") {
  // Synthetic material for the locally seeded, fingerprint-bound fixture only.
  return (
    "base64-" +
    json64({
      access_token:
        json64({ alg: "none" }) +
        "." +
        json64({ sub: subject, nonce }) +
        ".fixture",
    })
  );
}
let brokenUpgrade = false,
  rejectedStylesheet;
const rejectedCode = new Promise((resolve) => {
  rejectedStylesheet = resolve;
});
let navStatus = 200;
let tileRequests = 0, tileCookies = 0;
const tileUrl = 'https://tile.openstreetmap.org/1/0/0.png';
const tileBytes = await readFile(join(repo, 'scripts/performance/fixtures/css-hero.png'));
let ordinary = true,
  context,
  server;
const dir = await mkdtemp(join(tmpdir(), "fairbanks-offline-fixture-"));
try {
  const key = join(dir, "key.pem"),
    cert = join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=" + host,
      "-addext",
      "subjectAltName=DNS:" + host + ',DNS:tile.openstreetmap.org',
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const pem = await readFile(cert),
    spki = createHash("sha256")
      .update(
        new X509Certificate(pem).publicKey.export({
          type: "spki",
          format: "der",
        }),
      )
      .digest("base64");
  const bundle = async (options) =>
    (
      await build({
        absWorkingDir: repo,
        bundle: true,
        minify: false,
        format: "iife",
        write: false,
        tsconfig: join(repo, "tsconfig.json"),
        define: { "process.env.NODE_ENV": '"production"' },
        ...options,
      })
    ).outputFiles[0].text;
  const sw = await bundle({
    entryPoints: [join(repo, "src/app/sw.ts")],
    define: {
      "process.env.NODE_ENV": '"production"',
      "self.__SW_MANIFEST": "[]",
    },
  });
  const seedJS = await bundle({
    stdin: {
      contents: `
    import {refreshOfflineCapabilities} from './src/lib/offline/account-capability';
    window.prepareGrant=refreshOfflineCapabilities;
  `,
      resolveDir: repo,
      loader: "ts",
    },
  });
  const grants = new Map();
  server = createServer(
    { key: await readFile(key), cert: pem },
    async (req, res) => {
      // No outside network fallback is permitted. Disconnect includes SW requests.
      if (!ordinary) {
        req.socket.destroy();
        return;
      }
      const url = new URL(req.url, origin);
      const send = (status, body, headers = {}) => {
        res.writeHead(status, { "cache-control": "no-store", ...headers });
        res.end(req.method === "HEAD" ? null : body);
      };
      if (req.headers.host === 'tile.openstreetmap.org' && url.pathname === '/1/0/0.png') {
        tileRequests++; if (req.headers.cookie) tileCookies++;
        return send(200, tileBytes, {'content-type':'image/png','cache-control':'public, max-age=3600'});
      }
      if (url.pathname === "/sw.js")
        return send(200, sw, {
          "content-type": "text/javascript",
          "service-worker-allowed": "/",
        });
      if (url.pathname === "/_edge/offline/shell") {
        assert.equal(req.method, "HEAD");
        assert.equal(req.headers.cookie, undefined);
        const shell = offlineShell(
          assets.offline,
          brokenUpgrade
            ? "/_edge/static/workspace-12345678.css"
            : assets.workspace,
          req.method,
        );
        return send(200, await shell.text(), Object.fromEntries(shell.headers));
      }
      if (url.pathname === "/_edge/offline/ping")
        return send(204, null, { "x-offline-shell": "1" });
      if (url.pathname === "/_edge/static/workspace-12345678.css") {
        rejectedStylesheet();
        return send(200, "<html>Fixture account page</html>", {
          "content-type": "text/html",
          "cache-control": "private, no-store",
        });
      }
      if (url.pathname === "/map" && navStatus !== 200)
        return send(navStatus, "<p>Network denied fixture</p>", {
          "content-type": "text/html",
        });
      if (Object.values(assets).includes(url.pathname))
        return send(
          200,
          await readFile(join(root, "dist/static", url.pathname)),
          {
            "content-type": url.pathname.endsWith(".js")
              ? "text/javascript"
              : "text/css",
            "cache-control": "public, max-age=31536000, immutable",
          },
        );
      if (url.pathname === "/api/offline-capability") {
        const cookie = req.headers.cookie
          ?.split("; ")
          .find((s) =>
            s.startsWith("sb-fairbanks-compat-perf-89400879355-auth-token="),
          )
          ?.split("=")[1];
        const record = grants.get(cookie);
        return send(
          record ? 200 : 401,
          JSON.stringify(
            record
              ? {
                  subject: record[0].subject,
                  sessionFingerprint: record[0].sessionFingerprint,
                  capabilities: record,
                }
              : {},
          ),
          {
            "content-type": "application/json",
          },
        );
      }
      if (url.pathname === "/seed.js")
        return send(200, seedJS, { "content-type": "text/javascript" });
      if (
        url.pathname === "/map" ||
        url.pathname === "/list" ||
        url.pathname === "/setup-fixture"
      )
        return send(
          200,
          '<!doctype html><title>Online fixture</title><script src="/seed.js"></script><p>Online fixture</p>',
          { "content-type": "text/html" },
        );
      return send(404, null);
    },
  );
  await onceListen(server);
  const port = server.address().port;
  async function launch() {
    return chromium.launchPersistentContext(join(dir, "profile"), {
      headless: true,
      args: [
        "--no-proxy-server",
        "--host-resolver-rules=MAP " +
          host +
          " 127.0.0.1:" +
          port +
          ", MAP tile.openstreetmap.org 127.0.0.1:" + port +
          ", MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        "--ignore-certificate-errors-spki-list=" + spki,
      ],
      serviceWorkers: "allow",
    });
  }
  const cookie = "sb-fairbanks-compat-perf-89400879355-auth-token";
  async function selectActor(subject, nonce) {
    await context.clearCookies();
    if (subject)
      await context.addCookies([
        {
          url: origin,
          name: cookie,
          value: auth(subject, nonce),
          expires: Date.now() / 1000 + 600,
          secure: true,
          sameSite: "Lax",
        },
      ]);
  }
  context = await launch();
  let page = await context.newPage();
  context.setDefaultTimeout(10000);
  await page.goto(origin + "/setup-fixture");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  // Real cross-origin no-cors images through the actual service worker. Browser
  // Exercise real controlled no-cors images, then replace the document and
  // revisit offline using the retained public tile bytes.
  await context.addCookies([{url:'https://tile.openstreetmap.org',name:'fixture_provider_cookie',value:'not-for-tile-fetch',secure:true,sameSite:'None'}]);
  const loadTile = () => page.evaluate(src => new Promise(resolve => {
    const image=document.createElement('img');
    image.onload=()=>{const width=image.naturalWidth;image.remove();resolve({loaded:true,width});};
    image.onerror=()=>{image.remove();resolve({loaded:false,width:0});};
    image.src=src;document.body.append(image);
  }),tileUrl);
  const firstTile = await loadTile(); assert.equal(firstTile.loaded,true); assert.ok(firstTile.width>0);
  let opaqueStored=false;
  for(let attempt=0;attempt<50;attempt++){
    opaqueStored=await page.evaluate(async src => (await (await caches.open('map-tiles')).match(src))?.type==='opaque',tileUrl);
    if(opaqueStored)break;
    await page.waitForTimeout(20);
  }
  assert.equal(opaqueStored,true);
  assert.equal(tileRequests,1); assert.equal(tileCookies,0);
  await page.goto(origin+'/setup-fixture?tile-revisit=1');
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await context.setOffline(true);
  const offlineTile=await page.evaluate(async src=>{
    try{const response=await fetch(src,{mode:'no-cors',cache:'no-store'});return {type:response.type,status:response.status};}
    catch{return {type:'network-error',status:null};}
  },tileUrl);
  assert.deepEqual(offlineTile,{type:'opaque',status:0});
  const secondTile = await loadTile(); assert.equal(secondTile.loaded,true); assert.ok(secondTile.width>0);
  assert.equal(tileRequests,1); assert.equal(tileCookies,0);
  await context.setOffline(false);
  async function seed(subject, label, editable, count, ttl) {
    await selectActor(subject);
    const now = Date.now();
    const data = {
      schema: 1,
      subject,
      site: origin,
      orgId: org,
      propertyId: prop,
      property: {
        name: label,
        slug: "saved-site",
        lat: 35,
        lng: -80,
        zoom: 16,
      },
      issuedAt: now,
      expiresAt: now + ttl,
      pendingCount: 0,
      permissions: {
        canEditAny: editable,
        canEditOwn: false,
        canCreate: false,
      },
      types: [
        { id: type, name: "Fixture type", icon: { set: "emoji", name: "📍" } },
      ],
      items: Array.from({ length: count }, (_, i) => ({
        id: marker(i),
        name: label + " item " + (i + 1),
        status: "active",
        latitude: 35 + i * 0.0001,
        longitude: -80,
        item_type_id: type,
        created_by: subject,
      })),
    };
    const issued = auth(subject);
    const token = JSON.parse(
      Buffer.from(issued.slice(7), "base64url"),
    ).access_token;
    const grant = {
      ...data,
      id: prop,
      sessionFingerprint: createHash("sha256").update(token).digest("hex"),
    };
    const otherProperty = {
      ...grant,
      id: "20000000-0000-4000-8000-000000000002",
      propertyId: "20000000-0000-4000-8000-000000000002",
      property: {
        ...grant.property,
        name: "Second editor property",
        slug: "second-saved-site",
      },
      issuedAt: now - 1000,
      items: [
        { ...grant.items[0], id: marker(50), name: "Second property item" },
      ],
    };
    grants.set(issued, subject === A ? [grant, otherProperty] : [grant]);
    await page.evaluate(() => window.prepareGrant());
  }
  await seed(B, "Viewer fixture", false, 1, 600000);
  await seed(T, "Expired fixture", true, 1, 1000);
  await seed(A, "Editor fixture", true, 7, 600000);
  brokenUpgrade = true;
  await page.evaluate(() => window.prepareGrant());
  await Promise.race([
    rejectedCode,
    new Promise((_, reject) => {
      const timer = setTimeout(
        () => reject(Error("Upgrade request missing")),
        5000,
      );
      timer.unref();
    }),
  ]);
  // Model one legitimate, previously viewed tile surviving in the existing map cache.
  await page.evaluate(async () => {
    const zoom = 16,
      lat = (35 * Math.PI) / 180;
    const x = Math.floor(((180 - 80) / 360) * 2 ** zoom);
    const y = Math.floor(
      ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * 2 ** zoom,
    );
    const url =
      "https://tile.openstreetmap.org/" + zoom + "/" + x + "/" + y + ".png";
    const png = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOd2ZCsAAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    await (
      await caches.open("map-tiles")
    ).put(url, new Response(png, { headers: { "content-type": "image/png" } }));
  });
  await context.close();
  context = null;
  ordinary = false;
  // A new browser process starts without a document or any live page state.
  context = await launch();
  context.setDefaultTimeout(10000);
  await context.addInitScript(() => {
    window.fixtureDbOpens = 0;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      window.fixtureDbOpens++;
      return open.apply(this, args);
    };
  });
  await context.setOffline(true);
  page = await context.newPage();
  await page.goto(origin + "/map");
  await page
    .getByRole("heading", { name: "Editor fixture", exact: true })
    .waitFor();
  assert.equal(await page.locator(".leaflet-marker-icon").count(), 7);
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("#offline-map img")).some(
      (img) => img.complete && img.naturalWidth > 0,
    ),
  );
  await page.locator("#property-choice").selectOption("second-saved-site");
  await page
    .getByRole("heading", { name: "Second editor property", exact: true })
    .waitFor();
  assert.equal(await page.locator(".leaflet-marker-icon").count(), 1);
  await page.locator("#property-choice").selectOption("saved-site");
  await page
    .getByRole("heading", { name: "Editor fixture", exact: true })
    .waitFor();
  await page.locator("#search").fill("item 1");
  assert.equal(await page.locator("#item-list button").count(), 1);
  await page.locator("#item-list button").first().click();
  await page.locator("#item-name").fill("Saved fixture edit");
  await page.locator("#editor-save").click();
  await page.waitForFunction(() =>
    document.querySelector("#pending")?.textContent?.includes("1 change"),
  );
  await page.close();
  page = await context.newPage();
  await page.goto(origin + "/manage/edit/" + marker(0));
  await page
    .getByRole("heading", { name: "Saved fixture edit", exact: true })
    .waitFor();
  await selectActor(B);
  // Match the grant bridge's cross-tab signal before any fresh navigation.
  await page.evaluate(() => {
    const channel = new BroadcastChannel("fairbanks-offline-capability");
    channel.postMessage("changed");
    channel.close();
  });
  await page
    .getByRole("heading", { name: "Viewer fixture", exact: true })
    .waitFor();
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /Editor fixture|Saved fixture edit/,
  );
  await page.goto(origin + "/list");
  await page
    .getByRole("heading", { name: "Viewer fixture", exact: true })
    .waitFor();
  await page.locator("#item-list button").first().click();
  assert.equal(await page.locator("#editor").isVisible(), false);
  assert.doesNotMatch(
    await page.locator("body").innerText(),
    /Editor fixture|Saved fixture edit/,
  );
  assert.match(await page.locator("#pending").innerText(), /No pending/);
  await page.goto(origin + "/p/second-saved-site");
  await page.waitForFunction(
    () =>
      document.querySelector("#connection").textContent !==
      "Opening offline workspace…",
  );
  assert.equal(await page.locator("#workspace").isVisible(), false);
  for (const [subject, nonce] of [[null], [T], [A, "unverified"]]) {
    if (subject === T)
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.max(0, grants.get(auth(T))[0].expiresAt - Date.now() + 5),
        ),
      );
    await selectActor(subject, nonce);
    await page.goto(origin + "/map");
    await page.getByText("Connect and sign in to prepare").waitFor();
    if (!subject)
      assert.equal(await page.evaluate(() => window.fixtureDbOpens), 0);
    assert.equal(await page.locator("#workspace").isVisible(), false);
    assert.doesNotMatch(
      await page.locator("body").innerText(),
      /Saved fixture edit|Editor fixture|Viewer fixture|Expired fixture/,
    );
  }
  await selectActor(A);
  await page.goto(origin + "/map");
  await page
    .getByRole("heading", { name: "Editor fixture", exact: true })
    .waitFor();
  assert.match(await page.locator("#pending").innerText(), /1 change/);
  assert.ok(
    await page.getByRole("button", { name: /Saved fixture edit/ }).count(),
  );
  const safe = await page.evaluate(
    async ({ script, style }) => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          const url = new URL(req.url);
          if (name === "map-tiles" && url.hostname === "tile.openstreetmap.org")
            continue;
          if (
            name === "experiment-immutable-code" &&
            [script, style].includes(url.pathname)
          )
            continue;
          if (
            name === "experiment-offline-workspace-v1" &&
            url.pathname === "/_edge/offline/shell" &&
            res.status === 204 &&
            res.headers.get("x-offline-script") === script &&
            res.headers.get("x-offline-style") === style &&
            (await res.text()) === ""
          )
            continue;
          return false;
        }
      }
      return true;
    },
    { script: assets.offline, style: assets.workspace },
  );
  assert.equal(safe, true);
  const denied = await context.newPage();
  for (const path of [
    "/login",
    "/org/members",
    "/go/fixture",
    "/map?preview=true",
    "/p/saved-site/admin",
    "/api/offline-capability",
  ]) {
    await assert.rejects(denied.goto(origin + path), /ERR_/);
  }
  for (const header of [
    "authorization",
    "rsc",
    "next-action",
    "next-router-prefetch",
    "next-router-state-tree",
  ]) {
    await denied.setExtraHTTPHeaders({ [header]: "fixture" });
    await assert.rejects(denied.goto(origin + "/map"), /ERR_/);
  }
  await denied.close();
  ordinary = true;
  await context.setOffline(false);
  await page.getByText("Online fixture", { exact: true }).waitFor();
  for (navStatus of [401, 403, 404, 503]) {
    const response = await page.goto(origin + "/map");
    assert.equal(response.status(), navStatus);
    assert.equal(await page.locator("#workspace").count(), 0);
    await page.getByText("Network denied fixture").waitFor();
  }
  console.log(
    "Opaque cross-origin tile decode/offline revisit without cookies, offline browser restart, seven markers, scoped edit, pending overlay, viewer isolation, logout, credential mismatch, expiry, code-only caches, failed asset upgrade, denied routes, 401/403/404/503 and reconnect passed.",
  );
} finally {
  await context?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
