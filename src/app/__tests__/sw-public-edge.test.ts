// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

type Rule = {
  matcher: (input: { url: URL; sameOrigin: boolean }) => boolean;
  handler: object;
};
type Config = {
  runtimeCaching: Rule[];
  precacheEntries: Array<string | { url: string }>;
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
  NetworkOnly: class NetworkOnly {},
  CacheFirst: class {},
  NetworkFirst: class {},
  StaleWhileRevalidate: class {},
  ExpirationPlugin: class {},
}));
const host = "https://fairbanks-eagle-performance.patjackson52.workers.dev";
async function install(origin = host) {
  vi.resetModules();
  const listeners: Record<
    string,
    (event: { waitUntil: (task: Promise<unknown>) => void }) => void
  > = {};
  vi.stubGlobal("self", {
    location: new URL(origin),
    __SW_MANIFEST: [
      "/",
      "/_edge/asset/opaque",
      "/_next/static/chunks/code.js",
      "/manage/add",
    ],
    addEventListener: (name: string, fn: (typeof listeners)[string]) => {
      listeners[name] = fn;
    },
  });
  await import("../sw");
  const config = state.config!;
  const rule = config.runtimeCaching[0];
  return {
    listeners,
    config,
    check(path: string) {
      const url = new URL(path, origin);
      return rule.matcher({ url, sameOrigin: url.origin === origin });
    },
    rule,
  };
}
afterEach(() => vi.unstubAllGlobals());
describe("public edge service worker", () => {
  it("routes mutable publications, sessions, private files and scoped APIs through NetworkOnly before the other handlers", async () => {
    const { check, config, rule } = await install();
    expect(rule.handler.constructor.name).toBe("NetworkOnly");
    for (const path of [
      "/",
      "/map?item=x",
      "/_edge/asset/x",
      "/_next/image?url=x",
      "/login",
      "/api/auth/callback",
      "/org/members",
      "/p/site/admin/settings",
      "/?preview=true",
      "https://api.invalid/storage/v1/object/authenticated/x",
      "https://api.invalid/auth/v1/user",
      "https://api.invalid/rest/v1/items",
      "https://blob.invalid/x?X-Goog-Signature=x",
    ])
      expect(check(path), path).toBe(true);
    for (const path of [
      "/manage/add",
      "/p/site/edit/item",
      "/p/site/update/item/type",
      "/_edge/static/map-HASH.js",
      "/_next/static/chunks/HASH.js",
      "https://tile.openstreetmap.org/1/1/1.png",
    ])
      expect(check(path), path).toBe(false);
    expect(config.precacheEntries).toEqual([
      "/_next/static/chunks/code.js",
      "/manage/add",
    ]);
  });
  it("removes earlier cached sensitive responses on activation and leaves tiles and editor routes intact", async () => {
    const { listeners } = await install();
    const cache = {
      keys: vi.fn(async () =>
        ["/map", "/manage/add", "/_edge/asset/x"].map(
          (p) => new Request(host + p),
        ),
      ),
      delete: vi.fn(async (_request: Request) => true),
    };
    const open = vi.fn(async () => cache);
    vi.stubGlobal("caches", {
      keys: async () => ["others", "map-tiles", "next-static-js-assets"],
      open,
    });
    let done: Promise<unknown> | undefined;
    listeners.activate({
      waitUntil: (task) => {
        done = task;
      },
    });
    await done;
    expect(open).toHaveBeenCalledTimes(1);
    expect(
      cache.delete.mock.calls.map(
        (call) => new URL(call[0].url).pathname,
      ),
    ).toEqual(["/map", "/_edge/asset/x"]);
  });
  it("preserves the existing service worker configuration on other hosts", async () => {
    const { listeners, check, config } = await install(
      "https://unrelated.invalid",
    );
    expect(check("/map")).toBe(false);
    expect(listeners.activate).toBeUndefined();
    expect(config.precacheEntries).toContain("/");
  });
});
