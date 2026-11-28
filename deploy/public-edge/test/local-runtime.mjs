import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { input, id, mediaId } from "./fixtures.mjs";
import { assets } from "../dist/manifest.mts";
const fixtureHost = "fixture.invalid";
let scans = 0;
let scanSeen;
const firstScan = new Promise((resolve) => {
  scanSeen = resolve;
});
const mf = new Miniflare(
  convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: "dist/worker/index.js",
    compatibilityFlags: ["nodejs_compat"],
    compatibilityDate: "2026-11-27",
    d1Databases: ["DB"],
    r2Buckets: ["MEDIA"],
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (url.hostname.endsWith(".neon.tech")) {
        const { query, params } = await request.json();
        if (
          query === "SELECT edge.public_redirect($1) AS eligible" &&
          params[0] === "fixture-kiosk"
        )
          return Response.json({
            fields: [{ name: "eligible", dataTypeID: 16 }],
            rows: [["t"]],
          });
      }
      if (
        url.origin === "https://api-fixture.run.app" &&
        url.pathname === "/rest/v1/rpc/log_scan"
      ) {
        const payload = await request.json();
        if (
          request.method === "POST" &&
          payload.slug_param === "fixture-kiosk" &&
          /^[0-9a-f]{16}$/.test(payload.ip_hash_param)
        ) {
          scans++;
          scanSeen();
          return new Response(null, { status: 204 });
        }
      }
      return new Response("Outbound disabled", { status: 503 });
    },
    serviceBindings: {
      ASSETS: async (req) => {
        const file = new URL(req.url).pathname;
        return Object.values(assets).includes(file)
          ? new Response(readFileSync("dist/static" + file), {
              headers: {
                "content-type": file.endsWith(".js")
                  ? "text/javascript"
                  : "text/css",
              },
            })
          : new Response(null, { status: 404 });
      },
    },
    bindings: {
      PUBLIC_HOST: fixtureHost,
      CLOUD_RUN_ORIGIN: "https://fixture.run.app",
      EDGE_FENCE_SECRET: "F".repeat(40),
      PAGES_ORIGIN_SECRET: "P".repeat(40),
      EDGE_DATABASE_URL: "postgresql://test:test@fixture.neon.tech/test",
      COMPAT_API_URL: "https://api-fixture.run.app",
      PUBLIC_ANON_KEY: "fixture-anonymous",
    },
  }),
);
let browser;
try {
  const db = await mf.getD1Database("DB");
  for (const statement of readFileSync("schema.sql", "utf8")
    .split(";")
    .filter((v) => v.trim()))
    await db.prepare(statement).run();
  const fixture = input();
  fixture.media = [{ id: mediaId, contentType: "image/webp" }];
  fixture.landing.heroMediaId = mediaId;
  await db
    .prepare(
      "UPDATE publication SET snapshot=?,expires_ms=unixepoch('subsec')*1000+45000",
    )
    .bind(JSON.stringify(fixture))
    .run();
  assert.equal(
    (await mf.dispatchFetch("https://" + fixtureHost + "/map")).status,
    200,
  );
  const qrUrl = "https://" + fixtureHost + "/go/fixture-kiosk";
  const head = await mf.dispatchFetch(qrUrl, {
    method: "HEAD",
    redirect: "manual",
  });
  assert.equal(head.status, 302);
  assert.equal(scans, 0);
  const qr = await mf.dispatchFetch(qrUrl, { redirect: "manual" });
  assert.equal(qr.status, 302);
  assert.equal(qr.headers.get("location"), "https://" + fixtureHost + "/");
  let timer;
  try {
    await Promise.race([
      firstScan,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Missing scan")), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(scans, 1);
  const assetUrl = "https://" + fixtureHost + "/_edge/asset/" + mediaId;
  const webp = Buffer.from(
    "UklGRjIAAABXRUJQVlA4ICYAAABQAQCdASoBAAEAAUAmJQBOgCgAAP7tBy+hXrL76bH69Utcm4AAAA==",
    "base64",
  );
  const upload = () =>
    mf.dispatchFetch("https://" + fixtureHost + "/_edge/media/" + mediaId, {
      method: "POST",
      headers: {
        authorization: "Bearer " + "F".repeat(40),
        "content-type": "image/webp",
      },
      body: webp,
    });
  assert.equal((await upload()).status, 204);
  assert.equal((await upload()).status, 204);
  const file = await mf.dispatchFetch(assetUrl);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/webp");
  assert.match(file.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), webp);
  assert.equal(
    (await mf.dispatchFetch(assetUrl, { method: "HEAD" })).status,
    200,
  );
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  let outside = 0,
    warmRequests = 0;
  await page.route("**/*", async (route) => {
    const r = route.request(),
      url = new URL(r.url());
    if (url.host === "tile.openstreetmap.org") {
      assert.equal(
        await r.headerValue("referer"),
        "https://" + fixtureHost + "/",
      );
      return route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAOd2ZCsAAAAASUVORK5CYII=",
          "base64",
        ),
      });
    }
    if (url.host !== fixtureHost) {
      outside++;
      return route.abort();
    }
    if (url.pathname === "/_edge/warm") warmRequests++;
    const res = await mf.dispatchFetch(url.href, {
      method: r.method(),
      headers: r.headers(),
    });
    await route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()),
    });
  });
  await page.goto("https://" + fixtureHost + "/");
  assert.equal(await page.locator("h1").innerText(), "Published preserve");
  await page.locator("img.hero-photo").evaluate((img) => img.decode());
  assert.equal(warmRequests, 0);
  await page.locator('nav a[href="/login"]').hover();
  await page.locator('nav a[href="/login"]').focus();
  await page.waitForFunction(
    () =>
      performance.getEntriesByName(location.origin + "/_edge/warm").length > 0,
  );
  assert.equal(warmRequests, 1);
  await page.locator('nav a[href="/map"]').click();
  await page.waitForSelector(".leaflet-tile-loaded");
  await page.locator(".leaflet-marker-icon").click();
  assert.match(
    await page.locator(".leaflet-popup-content a").getAttribute("href"),
    /full=1&item=/,
  );
  assert.equal(await page.locator(".leaflet-marker-icon svg").count(), 1);
  assert.equal(outside, 0);
  // A real user can activate a visible link before the deferred intent module
  // arrives. Hold both that module and the downstream login document.
  const urgent = await browser.newPage();
  urgent.setDefaultTimeout(8000);
  let accept, finish, reportPaint;
  const painted = new Promise((resolve) => {
    reportPaint = resolve;
  });
  await urgent.exposeFunction("fixtureStatusPainted", reportPaint);
  await urgent.addInitScript(() => {
    new MutationObserver(() => {
      const status = document.getElementById("wake-status");
      if (!status?.textContent) return;
      requestAnimationFrame(() => {
        const rect = status.getBoundingClientRect();
        if (
          rect.width &&
          rect.height &&
          getComputedStyle(status).visibility === "visible"
        )
          void window.fixtureStatusPainted(status.innerText);
      });
    }).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  const started = new Promise((resolve) => {
    accept = resolve;
  });
  const held = new Promise((resolve) => {
    finish = resolve;
  });
  await urgent.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.host !== fixtureHost) return route.abort();
    if (url.pathname === assets.intent) {
      await held;
      return route.abort();
    }
    if (url.pathname === "/login") {
      accept();
      await held;
      return route.fulfill({
        contentType: "text/html",
        body: "<h1>Sign in fixture</h1>",
      });
    }
    const reply = await mf.dispatchFetch(url.href, {
      headers: route.request().headers(),
    });
    return route.fulfill({
      status: reply.status,
      headers: Object.fromEntries(reply.headers),
      body: Buffer.from(await reply.arrayBuffer()),
    });
  });
  try {
    await urgent.goto("https://" + fixtureHost + "/", { waitUntil: "commit" });
    const click = urgent
      .getByRole("link", { name: "Sign in", exact: true })
      .click({ noWaitAfter: true });
    await Promise.race([
      Promise.all([started, painted]),
      urgent.waitForTimeout(5000).then(() => {
        throw Error("Immediate sign-in did not navigate");
      }),
    ]);
    assert.match(await painted, /Opening the workspace/);
    finish();
    await click;
    await urgent.getByRole("heading", { name: "Sign in fixture" }).waitFor();
  } finally {
    finish();
    await urgent.close();
  }
  const res = await mf.dispatchFetch(
    "https://" + fixtureHost + "/_edge/fence",
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + "F".repeat(40),
        "x-fence-action": "begin",
        "x-fence-nonce": id,
      },
    },
  );
  assert.equal(res.status, 204);
  assert.equal((await mf.dispatchFetch(assetUrl)).status, 503);
  assert.equal(
    (await mf.dispatchFetch("https://" + fixtureHost + "/map")).status,
    503,
  );
  console.log(
    "Local workerd D1/R2 + Chromium published landing, navigation, marker, fixture tiles, popup, icon and fail-closed fence passed.",
  );
} finally {
  await browser?.close();
  await mf.dispose();
}
