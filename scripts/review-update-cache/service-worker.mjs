// The probe runs only in a disposable, encrypted Chromium profile. Its legacy
// entries contain inert fixture text and have no relationship to user content.
export async function seedLegacy(page, input) {
  await page.evaluate(async ({ secondary, active, retired }) => {
    const cache = await caches.open("review-legacy-private-responses");
    for (const path of ["/manage", secondary, "/account", active, retired,
      "/_next/static/chunks/review-aabbccddeeff0011.js"]) {
      await cache.put(location.origin + path, new Response("old inert review fixture", {
        headers: { "content-type": "text/plain", "cache-control": "private, no-store" },
      }));
    }
  }, input.sw);
}

async function networkDenied(page, path) {
  try {
    const response = await page.goto(path, { waitUntil: "domcontentloaded", timeout: 9000 });
    return response !== null && !response.ok();
  } catch (e) {
    return /net::ERR_(?:FAILED|INTERNET_DISCONNECTED|HTTP_RESPONSE_CODE_FAILURE|NETWORK_ACCESS_DENIED)/.test(String(e));
  }
}

export async function verifySW(context, monitor, input, until, stage) {
  const origin = "https://" + input.host;
  const routes = ["/manage", input.sw.secondary, "/p/" + encodeURIComponent(input.slug), "/account"];
  stage("service_worker_activation");
  await until(() => monitor.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.state === "activated" &&
      navigator.serviceWorker.controller?.scriptURL === location.origin + "/sw.js";
  }), 60000);
  stage("legacy_entries_swept");
  await until(() => monitor.evaluate(async () => (
    await (await caches.open("review-legacy-private-responses")).keys()
  ).length === 0), 20000);
  stage("warm_protected_navigation");
  for (const path of routes) {
    const p = await context.newPage();
    try {
      const response = await p.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 40000 });
      const final = new URL(p.url());
      if (response?.status() !== 200 || final.host !== input.host || final.pathname === "/login") throw new Error();
    } finally { await p.close(); }
  }
  stage("warm_revocable_media");
  const statuses = await monitor.evaluate(async ({ active, retired }) => {
    const reads = await Promise.all([active, retired].map((path) => fetch(path, { credentials: "omit" })));
    await Promise.all(reads.map((res) => res.arrayBuffer()));
    return reads.map((res) => res.status);
  }, input.sw);
  if (statuses[0] !== 200 || ![404,410].includes(statuses[1])) throw new Error();
  stage("cache_storage_allowlist");
  const counts = await monitor.evaluate(async () => {
    let code = 0, tiles = 0, forbidden = 0, shellMetadata = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        const u = new URL(req.url), path = u.pathname;
        if (name === "experiment-offline-workspace-v1" && u.origin === location.origin &&
            path === "/_edge/offline/shell" && !u.search) {
          const res = await cache.match(req);
          const allowed = ["x-offline-shell", "x-offline-script", "x-offline-style"];
          if (res?.status === 204 && res.headers.get("x-offline-shell") === "1" &&
              [...res.headers.keys()].every(h => allowed.includes(h)) &&
              /^\/_edge\/static\/offline-[A-Z0-9]{8}\.js$/.test(res.headers.get("x-offline-script") || "") &&
              /^\/_edge\/static\/workspace-[A-Z0-9]{8}\.css$/.test(res.headers.get("x-offline-style") || "") &&
              (await res.arrayBuffer()).byteLength === 0) shellMetadata++;
          else forbidden++;
          continue;
        }
        const hashed = /^\/_edge\/static\/(?:map|intent|offline|live)-[A-Z0-9]{8}\.js$|^\/_edge\/static\/(?:site|workspace)-[A-Z0-9]{8}\.css$/.test(path) ||
          /^\/_next\/static\/css\/[a-f0-9]{16,64}\.css$/.test(path) ||
          /^\/_next\/static\/chunks\/(?:[^/?#]+\/)*(?:[a-z0-9_-]+-)?[a-f0-9]{16,64}\.js$/i.test(path);
        if (u.origin === location.origin && !u.search && hashed) {
          const res = await cache.match(req);
          const policy = res?.headers.get("cache-control") || "";
          const mime = res?.headers.get("content-type")?.split(";")[0].trim() || "";
          if (!res || res.status !== 200 || res.redirected || !/\bpublic\b/i.test(policy) ||
              !/\bimmutable\b/i.test(policy) || /private|no-store|no-cache/i.test(policy) ||
              !(path.endsWith(".css") ? mime === "text/css" : /^(application|text)\/javascript$/.test(mime))) forbidden++;
          else code++;
          continue;
        }
        const tile = (/^(?:[abc]\.)?tile\.(?:openstreetmap|opentopomap)\.org$/.test(u.hostname) &&
          /^\/\d{1,2}\/\d+\/\d+\.png$/.test(path)) ||
          (/^(?:[abcd]\.)?basemaps\.cartocdn\.com$/.test(u.hostname) &&
            /^\/(?:rastertiles\/voyager|light_all|dark_all)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.png$/.test(path)) ||
          (u.hostname === "tiles.stadiamaps.com" &&
            /^\/tiles\/(?:outdoors|alidade_smooth|alidade_smooth_dark|stamen_watercolor)\/\d{1,2}\/\d+\/\d+(?:@2x)?\.(?:jpg|png)$/.test(path)) ||
          (u.hostname === "server.arcgisonline.com" &&
            /^\/ArcGIS\/rest\/services\/World_Imagery\/MapServer\/tile\/\d{1,2}\/\d+\/\d+$/.test(path));
        if (tile && u.protocol === "https:" && !u.port && !u.search) tiles++;
        else forbidden++;
      }
    }
    return { code, tiles, forbidden, shellMetadata };
  });
  if (!counts.code || counts.forbidden || counts.shellMetadata !== 1) throw new Error();
  stage("offline_navigation_privacy");
  await context.setOffline(true);
  try {
    for (const path of routes) {
      const p = await context.newPage();
      try {
        if (path.startsWith("/p/")) {
          const res = await p.goto(origin + path, { waitUntil: "domcontentloaded", timeout: 15000 });
          if (res?.status() !== 200 || res.headers()["x-offline-shell"] !== "1" ||
              !(await res.text()).includes("<title>Offline workspace</title>")) throw new Error();
        } else if (!(await networkDenied(p, origin + path))) throw new Error();
      } finally { await p.close(); }
    }
    const denied = await monitor.evaluate(async ({ active, retired }) => {
      return Promise.all([active, retired].map(async (p) => {
        try { return !(await fetch(p, { credentials: "omit" })).ok; }
        catch { return true; }
      }));
    }, input.sw);
    if (!denied.every(Boolean)) throw new Error();
  } finally { await context.setOffline(false); }
  return { activated: true, legacy_entries_swept: 6,
    protected_or_published_navigations_denied_offline: routes.length - 1, code_only_workspace_navigation: true, revocable_media_denied_offline: 2,
    verified_code_cache_entries: counts.code, approved_tiles: counts.tiles, forbidden_cache_entries: counts.forbidden };
}
