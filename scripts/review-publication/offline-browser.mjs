import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { seedLegacy, verifySW } from "./service-worker.mjs";

const dir = process.argv[2];
const input = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
const saved = JSON.parse(await readFile(join(dir, "session.json"), "utf8"));
const host = "fairbanks-eagle-performance.patjackson52.workers.dev";
const api = "fairbanks-compat-perf-89400879355.us-east1.run.app";
let phase = "configuration", context;
function setPhase(name) {
  phase = name;
  writeFileSync(join(dir, "phase"), name, { mode: 0o600 });
}

async function stored(page, mode) {
  return page.evaluate(async ({ item, mode, actor }) => {
    const name = "birdhousemapper-account-" + actor;
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return false;
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(new Error("DB"));
    });
    try {
      const tables = mode === "item" ? ["items"] : ["mutation_queue"];
      const tx = db.transaction(tables);
      const req = mode === "item" ? tx.objectStore("items").get(item) : tx.objectStore("mutation_queue").getAll();
      const data = await new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(new Error("Store"));
      });
      return mode === "item" ? Boolean(data) : data.some((m) => m.record_id === item && m.table === "items");
    } finally { db.close(); }
  }, { item: input.item, mode, actor: input.actor });
}

async function until(predicate, duration = 45000) {
  const deadline = Date.now() + duration;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("Timed out");
}

try {
  if (input.host !== host || new URL(input.api).hostname !== api ||
      !saved.cookies.every((cookie) => cookie.domain === host)) throw new Error();
  setPhase("browser_start");
  context = await chromium.launchPersistentContext(join(dir, "profile"), {
    executablePath: process.env.REVIEW_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true, viewport: { width: 1200, height: 850 },
  });
  context.setDefaultTimeout(25000);
  context.setDefaultNavigationTimeout(45000);
  let sourceAttempts = 0;
  const previous = (hostname) => /(^|\.)supabase\.co$|(^|\.)fairbankseagle\.org$|^fairbanks-eagle-staging\.pages\.dev$|^fairbanks-(?:compat-)?staging-[a-z0-9.-]+\.run\.app$/i.test(hostname);
  const referencesPrevious = (u) => {
    if (previous(u.hostname)) return true;
    if (u.pathname === "/_next/image") {
      try { return previous(new URL(u.searchParams.get("url"), u).hostname); } catch {}
    }
    return false;
  };
  context.on("request", (req) => { if (referencesPrevious(new URL(req.url()))) sourceAttempts++; });
  await context.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (referencesPrevious(u)) return route.abort();
    if (u.hostname === host || u.hostname === api || /(^|\.)(tile\.openstreetmap\.org|basemaps\.cartocdn\.com|arcgisonline\.com)$/.test(u.hostname))
      return route.continue();

    return route.abort();
  });
  setPhase("install_cookie");
  await context.addCookies(saved.cookies);
  const origin = "https://" + host;
  setPhase("open_monitor");
  const monitor = await context.newPage();
  // A blank local document on the same origin observes only this fixture's
  // IndexedDB transaction while the editor navigates. It runs no app, timers or fetches.
  const monitorUrl = origin + "/_edge/offline-review";
  await monitor.route(monitorUrl, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Storage observer</title>" }));
  await monitor.goto(monitorUrl, { waitUntil: "domcontentloaded" });
  if (input.sw) await seedLegacy(monitor, input);
  let swStats;
  const editor = await context.newPage();
  setPhase("full_map_sync");
  await editor.goto(origin + "/map?full=1", { waitUntil: "domcontentloaded", timeout: 65000 });
  await until(() => stored(monitor, "item"), 65000);
  if (input.sw) swStats = await verifySW(context, monitor, input, until, setPhase);
  setPhase("editor_ready");
  await editor.goto(origin + "/p/" + encodeURIComponent(input.slug) + "/edit/" + input.item, { waitUntil: "domcontentloaded" });
  await editor.locator("#name").waitFor({ state: "visible", timeout: 45000 });
  await until(async () => (await editor.locator("#type option").count()) > 1);
  if (await editor.locator("#name").inputValue() !== input.expectedBefore) throw new Error();
  setPhase("offline_form_queue");
  await context.setOffline(true);
  await editor.locator("#name").fill(input.expectedAfter);
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await until(() => stored(monitor, "queue"), 35000);
  await editor.close();
  setPhase("public_visit_preserves_queue");
  await context.clearCookies();
  await context.setOffline(false);
  const landing = await context.newPage();
  await landing.goto(origin + "/map", { waitUntil: "domcontentloaded" });
  const payload = JSON.parse(await landing.locator("#map-data").textContent({ timeout: 25000 }));
  if (payload.markers.find((m) => m.id === input.item)?.name !== input.expectedBefore ||
      !(await stored(monitor, "queue"))) throw new Error();
  await landing.close();
  setPhase("reconnect_queue_drain");
  await context.addCookies(saved.cookies);
  const resumed = await context.newPage();
  await resumed.goto(origin + "/map?full=1", { waitUntil: "domcontentloaded" });
  await until(async () => !(await stored(monitor, "queue")));
  setPhase("unexpected_source_traffic");
  if (sourceAttempts) throw new Error();
  setPhase("close_review_browser");
  console.log(JSON.stringify({ offline: true, sw: swStats, prior_origin_requests: sourceAttempts }));
} catch (err) {
  const detail = String(err);
  let reason = "";
  if (/AF_UNIX|socket path|SingletonSocket|too long/i.test(detail)) reason = "_socket";
  else if (/ERR_CERT/.test(detail)) reason = "_tls";
  else if (/ERR_/.test(detail)) reason = "_network";
  else if (/executable doesn't exist|not found/i.test(detail)) reason = "_executable";
  else if (/closed|terminated|crash/i.test(detail)) reason = "_closed";
  console.log(JSON.stringify({ failed: phase + reason }));
  process.exitCode = 1;
} finally {
  await context?.close();
}
