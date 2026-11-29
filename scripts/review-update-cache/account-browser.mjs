import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { chromium } from "@playwright/test";

const dir = process.argv[2], c = JSON.parse(await readFile(join(dir, "config.json")));
const origin = "https://fairbanks-eagle-update-cache.patjackson52.workers.dev";
const api = "https://fairbanks-compat-cache-89400879355.us-east1.run.app";
const inputs = createInterface({ input: process.stdin, terminal: false });
const lines = inputs[Symbol.asyncIterator]();
const aState = JSON.parse(await readFile(join(dir, "admin.json")));
const bState = JSON.parse(await readFile(join(dir, "viewer.json")));
let context, monitor, app, phase = "target";
let previousOrigin = 0;
const unknown = crypto.randomUUID(), legacyId = crypto.randomUUID();

function check(value) { if (!value) throw new Error("Declared check failed"); }
async function gate(name) {
  console.log(JSON.stringify({ gate: name }));
  const result = await lines.next();
  check(!result.done);
  return JSON.parse(result.value);
}
async function until(predicate, seconds = 35) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Check expired");
}
const urlFor = (scope, edit = false) => origin + "/p/review-" + scope + "-" + c.run +
  (edit ? "/edit/" + c.items[scope] : "");
async function appPage(url) {
  await app?.close();
  app = await context.newPage();
  await app.bringToFront();
  await app.goto(url, { waitUntil: "domcontentloaded", timeout: 40000 });
}
async function switchUser(state) {
  await app?.close();
  app = undefined;
  await context.clearCookies();
  if (state) await context.addCookies(state.cookies);
}

async function observed(subject, mode) {
  return monitor.evaluate(async ({ subject, mode, input, unknown, legacyId }) => {
    const name = mode === "legacy" ? "birdhousemapper-offline" : "birdhousemapper-account-" + subject;
    if (!(await indexedDB.databases()).some(db => db.name === name)) return null;
    const get = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(new Error("store")); });
    const db = await get(indexedDB.open(name));
    try {
      if (mode === "capabilities") {
        const data = await get(db.transaction("account_capabilities").objectStore("account_capabilities").getAll());
        return data.map(cap => ({ property: cap.propertyId, items: cap.items.map(i => i.id), edit: cap.permissions.canEditAny,
          expiry: cap.expiresAt, subject: cap.subject }));
      }
      const tx = db.transaction(["mutation_queue", "photo_blobs"]);
      const [rows, blobs] = await Promise.all([get(tx.objectStore("mutation_queue").getAll()),
        get(tx.objectStore("photo_blobs").getAll())]);
      return { pending: rows.filter(m => m.actor_user_id === subject && m.record_id === input.items.a).map(m =>
        ({ status: m.status, retries: m.retry_count, saved: m.payload.name === "Authorized offline edit",
          second: m.payload.status === "damaged", zeroRows: m.error === "Update was not permitted or the record is unavailable" })),
        unknown: rows.filter(m => m.id === (mode === "legacy" ? legacyId : unknown)).length,
        photo: blobs.filter(m => m.mutation_id === (mode === "legacy" ? legacyId : unknown)).length };
    } finally { db.close(); }
  }, { subject, mode, input: { items: c.items }, unknown, legacyId });
}

async function seedUnknown() {
  await monitor.evaluate(async ({ a, props, items, org, unknown, legacyId }) => {
    for (const [name, id] of [["birdhousemapper-offline", legacyId], ["birdhousemapper-account-" + a, unknown]]) {
      const opened = indexedDB.open(name);
      opened.onupgradeneeded = () => {
        for (const store of ["mutation_queue", "photo_blobs"]) {
          opened.result.createObjectStore(store, { keyPath: "id" });
        }
      };
      const db = await new Promise((resolve, reject) => { opened.onsuccess = () => resolve(opened.result); opened.onerror = () => reject(new Error("fixture")); });
      try {
        const tx = db.transaction(["mutation_queue", "photo_blobs"], "readwrite");
        tx.objectStore("mutation_queue").put({ id, table: "items", operation: "update", record_id: items.a,
          org_id: org, property_id: props.a, created_at: Date.now() - 10000, status: "pending",
          retry_count: 0, error: null, payload: { name: "Unattributed edit" } });
        tx.objectStore("photo_blobs").put({ id, mutation_id: id, item_id: items.a, update_id: null,
          is_primary: false, filename: "review.txt", blob: new Blob(["inert test fixture"]), created_at: Date.now() });
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(new Error("fixture transaction")); });
      } finally { db.close(); }
    }
  }, { a: c.a, props: c.props, items: c.items, org: c.org, unknown, legacyId });
}

async function caps(subject, keys) {
  await until(async () => {
    const rows = await observed(subject, "capabilities");
    return Array.isArray(rows) && keys.every(k => rows.some(r => r.property === c.props[k] && r.items.includes(c.items[k])));
  }, 60);
  const rows = await observed(subject, "capabilities");
  check(rows.every(r => r.subject === subject));
  for (const key of ["a", "b", "shared"]) {
    const visible = rows.some(r => r.items.includes(c.items[key]));
    check(visible === keys.includes(key));
  }
}
async function showOffline(key, edit = false) {
  await context.setOffline(true);
  await appPage(urlFor(key, edit));
  await app.locator("#workspace:not([hidden])").waitFor({ timeout: 30000 });
  check(await app.locator('[data-item-id="' + c.items[key] + '"]').count() === 1);
}
async function hiddenWorkspace() {
  await app.locator("#connection").waitFor({ timeout: 20000 });
  await until(async () => (await app.locator("#workspace").isHidden()) &&
    !(await app.locator("#connection").textContent()).includes("Opening"));
}
async function onlineApp(state) {
  await switchUser(state);
  await context.setOffline(false);
  await appPage(origin + "/map?full=1");
}

try {
  check("https://" + c.host === origin && c.api === api && aState.cookies.every(x => x.domain === c.host) &&
    bState.cookies.every(x => x.domain === c.host));
  phase = "browser_start";
  context = await chromium.launchPersistentContext(join(dir, "profile"), { headless: true,
    executablePath: process.env.REVIEW_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  // Count only directory selection; no row values or cookie material are intercepted.
  await context.addInitScript(({ a, b }) => {
    const original = IDBFactory.prototype.open;
    window.__reviewPrivateDbOpens = { a: 0, b: 0, other: 0 };
    IDBFactory.prototype.open = function(name, ...params) {
      if (name === "birdhousemapper-account-" + a) window.__reviewPrivateDbOpens.a++;
      else if (name === "birdhousemapper-account-" + b) window.__reviewPrivateDbOpens.b++;
      else if (name === "birdhousemapper-offline" || name.startsWith("birdhousemapper-account-"))
        window.__reviewPrivateDbOpens.other++;
      return original.call(this, name, ...params);
    };
  }, { a: c.a, b: c.b });
  function oldTarget(u) {
    const old = /(^|\.)supabase\.co$|fairbankseagle\.org$|fairbanks-eagle-(?:staging\.pages\.dev|performance\.patjackson52\.workers\.dev)$|fairbanks-(?:compat-)?(?:staging|perf)-.*\.run\.app$/i;
    if (old.test(u.hostname)) return true;
    if (u.pathname !== "/_next/image") return false;
    try { return old.test(new URL(u.searchParams.get("url") || "/", u).hostname); } catch { return true; }
  }
  context.on("request", req => { if (oldTarget(new URL(req.url()))) previousOrigin++; });
  await context.route("**/*", route => {
    const u = new URL(route.request().url());
    if (oldTarget(u)) return route.abort();
    if ([origin, api].includes(u.origin) || /(^|\.)(?:tile\.openstreetmap\.org|basemaps\.cartocdn\.com|arcgisonline\.com)$/.test(u.hostname)) return route.continue();
    return route.abort();
  });
  monitor = await context.newPage();
  const inert = origin + "/_edge/local-account-review";
  await monitor.route(inert, r => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Fixture observer</title>" }));
  await monitor.goto(inert);
  phase = "prepare_a_scope";
  await onlineApp(aState);
  await caps(c.a, ["a", "shared"]);
  phase = "property_staff_edit_capability";
  check((await observed(c.a, "capabilities")).find(r => r.property === c.props.a)?.edit === true);
  phase = "service_worker_claim_observer";
  await until(() => monitor.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated" &&
    Boolean(navigator.serviceWorker.controller)), 60);
  phase = "legacy_quarantine_seed";
  await seedUnknown();
  phase = "reopen_a_save";
  await showOffline("a", true);
  await app.locator("#item-name").fill("Authorized offline edit");
  await app.locator("#editor-save").click();
  await until(async () => (await observed(c.a, "queue"))?.pending.some(m => m.saved));
  await showOffline("a", true);
  check(await app.locator("#item-name").inputValue() === "Authorized offline edit");
  await app.locator("#item-status").selectOption("damaged");
  await app.locator("#editor-save").click();
  await until(async () => (await observed(c.a, "queue"))?.pending.filter(m => m.saved).length === 2);
  phase = "prepare_b_scope";
  await gate("arm_expiry");
  await onlineApp(bState);
  await caps(c.b, ["b", "shared"]);
  check((await observed(c.b, "capabilities")).every(r => !r.edit));
  await gate("still_unreplayed");
  phase = "disjoint_b_workspace";
  await showOffline("shared", true);
  check(await app.locator("#editor").isHidden());
  await appPage(urlFor("a", true));
  await hiddenWorkspace();
  check((await app.locator("#item-list").textContent()).trim() === "");
  check(await app.evaluate(() => window.__reviewPrivateDbOpens.a === 0));
  await showOffline("b");
  const deadline = (await observed(c.b, "capabilities")).find(r => r.property === c.props.b).expiry;
  check(deadline > Date.now() && deadline < Date.now() + 65000);
  await until(() => app.locator("#workspace").isHidden(), Math.max(10, (deadline - Date.now()) / 1000 + 8));
  check((await observed(c.a, "queue")).pending.some(m => m.saved));
  phase = "real_logout";
  await app.close(); app = undefined;
  await context.setOffline(false);
  await appPage(origin + "/login");
  await app.getByRole("button", { name: "Sign in as a different account" }).click();
  await until(async () => !(await context.cookies(origin)).some(x => /-auth-token(?:\.\d+)?$/.test(x.name)));
  const unauth = await monitor.evaluate(async () => {
    const res = await fetch("/api/offline-capability", { redirect: "manual", cache: "no-store" });
    return res.status;
  });
  check(unauth === 401);
  const logoutUrl = urlFor("a", true);
  await context.setOffline(true);
  await appPage(logoutUrl);
  await hiddenWorkspace();
  check((await app.locator("#item-list").textContent()).trim() === "");
  check(await app.evaluate(() => Object.values(window.__reviewPrivateDbOpens).every(n => n === 0)));
  phase = "reconnect_denied_edit";
  await gate("downgrade");
  await onlineApp(aState);
  await until(async () => {
    const rows = (await observed(c.a, "queue"))?.pending || [];
    return rows.some(m => !m.second && m.status === "failed" && m.saved && m.zeroRows) &&
      rows.some(m => m.second && m.status === "pending" && m.retries === 0);
  }, 55);
  await gate("still_unreplayed");
  phase = "restored_a_replays";
  await gate("restore");
  await appPage(origin + "/map?full=1");
  await until(async () => (await observed(c.a, "queue")).pending.length === 0, 55);
  await gate("replayed");
  const orphan = await observed(c.a, "queue"), legacy = await observed(c.a, "legacy");
  check(orphan.unknown === 1 && orphan.photo === 1 && legacy.unknown === 1 && legacy.photo === 1);
  phase = "expired_profile_authority";
  await gate("expire_profile");
  const denied = await monitor.evaluate(async () => (await fetch("/api/offline-capability", {
    redirect: "manual", cache: "no-store"
  })).status);
  check([401, 403].includes(denied));
  // Reload a full-app route to drive the application's actual online refresh
  // and durable revocation handling, then make a fresh offline navigation.
  await appPage(origin + "/map?full=1");
  await until(async () => (await observed(c.a, "capabilities"))?.length === 0);
  await context.setOffline(true);
  await appPage(urlFor("a", true));
  await hiddenWorkspace();
  phase = "old_origin";
  check(previousOrigin === 0);
  await context.close(); context = undefined;
  console.log(JSON.stringify({ passed: true, users: 2, membership_scopes: 3, offline_reopens: true,
    no_cross_account_replay: true, logged_out_shell_locked: true, temporary_grant_expired_offline: true,
    logged_out_private_db_opens: 0, revoked_manifest_cleared: true, denied_update_retained: true,
    following_edit_blocked_by_failure: true, restored_fifo_edits_replayed: 2, orphan_mutation_and_blob_pairs_preserved: 2,
    anonymous_capability_status: unauth, expired_profile_status: denied, previous_origin_requests: previousOrigin }));
} catch {
  console.log(JSON.stringify({ failed: phase }));
  process.exitCode = 1;
} finally {
  await context?.close();
  inputs.close();
}
