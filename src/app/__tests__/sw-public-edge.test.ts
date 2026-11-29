// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

type CacheCheck = (input: {
  request: Request;
  response: Response;
}) => Response | null;
type Rule = {
  matcher: (input: {
    url: URL;
    sameOrigin: boolean;
    request: Request;
  }) => boolean;
  handler: object;
};
type Config = {
  runtimeCaching: Rule[];
  precacheEntries: Array<string | { url: string; revision?: string | null }>;
  precacheOptions?: { plugins: { cacheWillUpdate: CacheCheck }[] };
};
const state = vi.hoisted(() => ({ config: null as Config | null }));
vi.mock("@serwist/next/worker", () => ({ defaultCache: [] }));
vi.mock("serwist", () => ({
  Serwist: class {
    constructor(config: Config) {
      state.config = config;
    }
    addEventListeners() {}
  },
  NetworkOnly: class NetworkOnly { constructor(public options?: object) {} },
  CacheFirst: class {},
  CacheableResponsePlugin: class {},
  NetworkFirst: class {},
  StaleWhileRevalidate: class {},
  ExpirationPlugin: class {},
}));

const host = "https://fairbanks-eagle-performance.patjackson52.workers.dev";
const chunk = "/_next/static/chunks/app/manage/page-aabbccdd11223344.js";
const edgeBundle = "/_edge/static/map-ABCD2345.js";
const tile = "https://a.tile.openstreetmap.org/16/1/2.png";
async function install(origin = host) {
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("fixture offline")),
  );
  const listeners: Record<
    string,
    (event: { waitUntil: (task: Promise<unknown>) => void }) => void
  > = {};
  vi.stubGlobal("self", {
    location: new URL(origin),
    __SW_MANIFEST: [
      "/",
      { url: chunk, revision: "legacy-revision" },
      edgeBundle,
      "/manage/add",
      "/_edge/asset/opaque",
      "/published-page",
    ],
    addEventListener: (name: string, fn: (typeof listeners)[string]) => {
      listeners[name] = fn;
    },
  });
  await import("../sw");
  const config = state.config!;
  const rule = config.runtimeCaching[3];
  return {
    config,
    rule,
    listeners,
    check(path: string, headers?: HeadersInit) {
      const url = new URL(path, origin);
      return rule.matcher({
        url,
        sameOrigin: url.origin === origin,
        request: new Request(url, { headers }),
      });
    },
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("public edge service worker", () => {
  it("makes authoritative public pointers NetworkOnly ahead of every fallback on both isolated sites", async () => {
    for (const origin of [host, "https://fairbanks-eagle-update-cache.patjackson52.workers.dev"]) {
      const { config, check } = await install(origin);
      const pointer = config.runtimeCaching[0];
      expect(pointer.handler.constructor.name).toBe("NetworkOnly");
      expect(pointer.handler).toMatchObject({options:{fetchOptions:{cache:"no-store", credentials:"omit", redirect:"error"}}});
      for (const path of ["/public/map/current.json", "/public/ui/current.json", "/public/site/current.json?previous=1"]) {
        const url = new URL(path, origin);
        expect(pointer.matcher({url, sameOrigin:true, request:new Request(url)})).toBe(true);
      }
      expect(check("/manage")).toBe(true);
      expect(check("/api/offline-capability")).toBe(true);
      expect(config.precacheEntries).not.toContain("/manage/add");
    }
  });
  it("checks all other documents, legacy redirects, remote files and unknown future pages on the network", async () => {
    const { config, rule, check } = await install();
    expect(rule.handler.constructor.name).toBe("NetworkOnly");
    for (const path of [
      "/",
      "/map?item=x",
      "/manage",
      "/manage/add",
      "/p/site/edit/item",
      "/p/site/admin",
      "/arbitrary-published-page",
      "/future/new-route",
      "/_next/image?url=x",
      "/api/auth/callback",
      "/_edge/asset/file",
      "/_edge/static/secret.jpg",
      chunk + "?key=x",
      "https://api.invalid/storage/v1/object/public/img",
      "https://cdn.invalid/a.png",
      "https://tile.openstreetmap.org.evil.invalid/16/1/2.png",
      "https://evil-tile.openstreetmap.org/16/1/2.png",
      "https://tile.openstreetmap.org/profile.png",
      tile + "?token=x",
      "http://tile.openstreetmap.org/16/1/2.png",
      "https://a.tile.openstreetmap.org:8081/16/1/2.png",
    ])
      expect(check(path), path).toBe(true);
    for (const path of [
      chunk,
      edgeBundle,
      "/_edge/static/offline-ABCD2345.js",
      "/_edge/static/workspace-ABCD2345.css",
      "/_edge/static/site-ABCD2345.css",
      "/_next/static/css/aabbccdd11223344.css",
      "/_next/static/chunks/app/page.js",
      "/_next/static/media/font-fixture.woff2",
      tile,
      "https://tile.openstreetmap.org/16/1/2.png",
      "https://b.basemaps.cartocdn.com/dark_all/16/1/2@2x.png",
      "https://tiles.stadiamaps.com/tiles/stamen_watercolor/16/1/2.jpg",
      "https://c.tile.opentopomap.org/16/1/2.png",
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/16/1/2",
    ])
      expect(check(path), path).toBe(false);
    expect(check(chunk, { rsc: "1" })).toBe(true);
    expect(check(tile, { authorization: "Bearer fixture" })).toBe(true);
    expect(config.precacheEntries).toEqual([
      { url: chunk, revision: null },
      { url: edgeBundle, revision: null },
    ]);
  });
  it("checks the response MIME and cache policy before persisting content-addressed code", async () => {
    const { config } = await install();
    const validate = config.precacheOptions!.plugins[0].cacheWillUpdate;
    const request = new Request(host + chunk);
    const response = new Response("test", {
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
    expect(validate({ request, response })).toBe(response);
    for (const extra of [
      { "set-cookie": "fixture=1" },
      { vary: "Cookie" },
      { "cdn-cache-control": "private" },
      { "cloudflare-cdn-cache-control": "no-store" },
    ]) {
      const headers = new Headers(response.headers);
      Object.entries(extra).forEach(([k, v]) => headers.set(k, v));
      expect(
        validate({ request, response: new Response("code", { headers }) }),
      ).toBeNull();
    }
    for (const [type, policy] of [
      ["text/html", "public, immutable"],
      ["text/javascript", "private, no-store"],
      ["text/javascript", "public, immutable, private"],
    ]) {
      expect(
        validate({
          request,
          response: new Response("", {
            headers: { "content-type": type, "cache-control": policy },
          }),
        }),
      ).toBeNull();
    }
  });
  it("scrubs arbitrary legacy cache names and retains only public tiles and verified code", async () => {
    const { listeners } = await install();
    const kept = new Response("test", {
      headers: {
        "content-type": "text/javascript",
        "cache-control": "public, immutable",
      },
    });
    const cache = (paths: string[], response = kept) => ({
      keys: vi.fn(async () =>
        paths.map((path) => new Request(new URL(path, host))),
      ),
      match: vi.fn(async () => response),
      delete: vi.fn(async (_request: Request) => true),
    });
    const urls = cache(["/map", "/manage", "/published-page", chunk]);
    const images = cache([tile, "https://evil.invalid/private.png"]);
    const old = cache(
      [edgeBundle],
      new Response("<html>member page</html>", {
        headers: { "content-type": "text/html" },
      }),
    );
    const buckets: Record<string, ReturnType<typeof cache>> = {
      other: urls,
      "map-tiles": images,
      "previous-unknown-name": old,
    };
    const open = vi.fn(async (name: string) => buckets[name]);
    vi.stubGlobal("caches", { keys: async () => Object.keys(buckets), open });
    let done: Promise<unknown> | undefined;
    listeners.activate({
      waitUntil: (task) => {
        done = task;
      },
    });
    await done;
    expect(open).toHaveBeenCalledTimes(3);
    expect(
      urls.delete.mock.calls.map(([request]) => new URL(request.url).pathname),
    ).toEqual(["/map", "/manage", "/published-page"]);
    expect(images.delete.mock.calls.map(([request]) => request.url)).toEqual([
      "https://evil.invalid/private.png",
    ]);
    expect(old.delete).toHaveBeenCalledTimes(1);
  });
  it("leaves previous scope rules and install data on ordinary hosts untouched", async () => {
    const { config, check, listeners } = await install(
      "https://unrelated.invalid",
    );
    expect(check("/manage")).toBe(false);
    expect(config.precacheEntries).toContain("/manage/add");
    expect(config.precacheOptions).toBeUndefined();
    expect(listeners.activate).toBeUndefined();
  });
});
