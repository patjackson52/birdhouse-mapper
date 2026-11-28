import { timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { relay } from "../../pages/site/_worker.js";
import { assets, navigationGate } from "../dist/manifest.mts";
import {
  claimWarm,
  currentSnapshot,
  currentPublication,
  stillPublished,
  fence,
} from "./state.mts";
import { opaque, uuid } from "./snapshot.mts";
import { readWebp } from "./media.mts";
import { logScan } from "./qr.mts";
import { offlineShell } from "../offline/shell.mts";
import { faviconSVG, render } from "./render.mts";

const headers = {
  "cache-control": "private, no-store",
  "cdn-cache-control": "no-store",
  "cloudflare-cdn-cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};
function result(
  status: number,
  body: BodyInit | null = null,
  extra: HeadersInit = {},
) {
  return new Response(body, { status, headers: { ...headers, ...extra } });
}
function privateRequest(r: Request, allowSetupMarker = false) {
  const cookie = r.headers.get("cookie");
  // Only this exact non-identifying middleware flag can share a public document.
  // Do not parse alternatives, duplicates, encoded values or another cookie.
  if (cookie !== null && !(allowSetupMarker && cookie === "setup_done=true"))
    return true;
  return (
    !["GET", "HEAD"].includes(r.method) ||
    [
      "authorization",
      "next-action",
      "rsc",
      "next-router-prefetch",
      "next-router-state-tree",
      "next-router-segment-prefetch",
      "next-url",
      "purpose",
      "sec-purpose",
      "x-middleware-prefetch",
    ].some((key) => r.headers.has(key)) ||
    (r.headers.get("accept") ?? "").toLowerCase().includes("text/x-component")
  );
}
async function isEmpty(request: Request) {
  if (!request.body) return true;
  const length = request.headers.get("content-length");
  if (length !== null && length !== "0") return false;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return true;
      if (chunk.value.byteLength) {
        await reader.cancel();
        return false;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
async function authorized(req: Request, secret: string) {
  if (!secret || secret.length < 32) return false;
  const supplied = req.headers.get("authorization") ?? "";
  const bytes = new TextEncoder();
  const [expected, actual] = await Promise.all(
    ["Bearer " + secret, supplied].map((v) =>
      crypto.subtle.digest("SHA-256", bytes.encode(v)),
    ),
  );
  return timingSafeEqual(new Uint8Array(expected), new Uint8Array(actual));
}
function next(
  request: Request,
  env: Env,
  observe?: (response: Response) => void,
) {
  return relay(
    request,
    {
      PUBLIC_HOSTS: env.PUBLIC_HOST,
      CLOUD_RUN_ORIGIN: env.CLOUD_RUN_ORIGIN,
      PAGES_ORIGIN_SECRET: env.PAGES_ORIGIN_SECRET,
    },
    async (url, init) => {
      const response = await fetch(url, { ...init, signal: request.signal });
      observe?.(response);
      return response;
    },
  );
}
// Next excludes /_next/static from tenant middleware. Only content-addressed
// JS/CSS with the origin's explicit public immutable policy enter this cache.
function nextAssetType(url: URL) {
  if (url.search) return null;
  if (/^\/_next\/static\/css\/[0-9a-f]{16,64}\.css$/.test(url.pathname))
    return "css";
  if (
    /^\/_next\/static\/chunks\/(?:(?:[a-z0-9_@.()~-]|%5[bBdD])+\/)*(?:[a-z0-9_-]+-)?[a-f0-9]{16,64}\.js$/i.test(
      url.pathname,
    )
  )
    return "js";
  return null;
}
async function serveNextAsset(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  kind: "js" | "css",
) {
  const publicKey = new Request(req.url);
  const cache = typeof caches === "undefined" ? undefined : caches.default;
  const cached = await cache?.match(publicKey);
  if (cached) return cached;
  let policy = "";
  const response = await next(publicKey, env, (upstream) => {
    const headers = upstream.headers;
    const type = headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    const expected =
      kind === "css"
        ? type === "text/css"
        : type === "application/javascript" || type === "text/javascript";
    const directives = (headers.get("cache-control") ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim());
    const privateCDN = [
      "cdn-cache-control",
      "cloudflare-cdn-cache-control",
    ].some((h) => /no-store|private|no-cache/i.test(headers.get(h) ?? ""));
    const vary = (headers.get("vary") ?? "")
      .split(",")
      .map((v) => v.trim().toLowerCase());
    if (
      upstream.status === 200 &&
      expected &&
      !headers.has("set-cookie") &&
      !privateCDN &&
      vary.every((v) => v === "" || v === "accept-encoding") &&
      directives.includes("public") &&
      directives.includes("immutable") &&
      !directives.some((v) =>
        /^(private|no-store|no-cache|s-maxage=0)(?:=|$)/.test(v),
      ) &&
      directives.some((v) => /^max-age=[1-9][0-9]*$/.test(v))
    ) {
      policy = directives.join(", ");
    }
  });
  if (policy) {
    response.headers.set("cache-control", policy);
    response.headers.set("cdn-cache-control", policy);
    response.headers.set("cloudflare-cdn-cache-control", policy);
    response.headers.set("x-content-type-options", "nosniff");
    if (cache)
      ctx.waitUntil(cache.put(publicKey, response.clone()).catch(() => {}));
  }
  return response;
}
function publisher(env: Env) {
  return neon(env.EDGE_DATABASE_URL, {
    fetchOptions: { signal: AbortSignal.timeout(10000), cache: "no-store" },
  });
}
async function source(env: Env) {
  const sql = publisher(env);
  const rows = await sql`SELECT edge.public_snapshot() AS snapshot`;
  if (rows.length !== 1 || !Object.hasOwn(rows[0], "snapshot"))
    throw new Error("Projection missing");
  return rows[0].snapshot;
}
const current = (env: Env) => currentSnapshot(env.DB, () => source(env));

export async function dispatch(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(req.url),
    path = url.pathname;
  if (url.protocol !== "https:" || url.host !== env.PUBLIC_HOST)
    return result(404);
  if (
    (path === "/_edge/offline/shell" || path === "/_edge/offline/ping") &&
    !url.search &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    return path.endsWith("/ping")
      ? result(204, null, { "x-offline-shell": "1" })
      : offlineShell(assets.offline, assets.workspace, req.method);
  }
  if (
    path === "/favicon.ico" &&
    (req.method === "GET" || req.method === "HEAD")
  ) {
    return result(200, req.method === "HEAD" ? null : faviconSVG, {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": url.search ? "no-store" : "public, max-age=3600",
    });
  }
  const qr = /^\/go\/([a-z0-9][a-z0-9-]{0,159})$/.exec(path);
  if (qr && !url.search && !privateRequest(req)) {
    const { snapshot, epoch } = await currentPublication(env.DB, () =>
      source(env),
    );
    if (
      !snapshot ||
      (!snapshot.landing.published && !snapshot.property.mapAllowed)
    )
      return next(req, env);
    const slug = qr[1];
    const sql = publisher(env);
    const rows = await sql`SELECT edge.public_redirect(${slug}) AS eligible`;
    if (rows.length !== 1 || typeof rows[0].eligible !== "boolean")
      throw new Error("Redirect authorization unavailable");
    if (!rows[0].eligible) return next(req, env);
    if (!(await stillPublished(env.DB, epoch))) return result(503);
    if (req.method === "GET")
      ctx.waitUntil(logScan(req, env, slug).catch(() => {}));
    return result(302, null, { location: url.origin + "/" });
  }
  const kind = nextAssetType(url);
  if (
    kind &&
    req.method === "GET" &&
    ![
      "range",
      "if-range",
      "if-modified-since",
      "if-none-match",
      "if-match",
      "if-unmodified-since",
      "next-action",
      "rsc",
      "next-router-state-tree",
    ].some((h) => req.headers.has(h))
  )
    return serveNextAsset(req, env, ctx, kind);
  if (path === "/_edge/fence") {
    if (
      req.method !== "POST" ||
      url.search ||
      !(await authorized(req, env.EDGE_FENCE_SECRET)) ||
      !(await isEmpty(req))
    )
      return result(404);
    const action = req.headers.get("x-fence-action"),
      nonce = req.headers.get("x-fence-nonce") ?? "";
    if (!uuid.test(nonce) || (action !== "begin" && action !== "end"))
      return result(400);
    await fence(env.DB, nonce, action);
    return result(204);
  }
  if (path.startsWith("/_edge/media/")) {
    const id = path.slice("/_edge/media/".length);
    if (
      req.method !== "POST" ||
      url.search ||
      !opaque.test(id) ||
      !(await authorized(req, env.EDGE_FENCE_SECRET))
    )
      return result(404);
    const data = await current(env);
    if (!data?.media.some((m) => m.id === id && m.contentType === "image/webp"))
      return result(404);
    const bytes = await readWebp(req);
    if (!bytes) return result(400);
    await env.MEDIA.put("edge-projected/" + id, bytes, {
      httpMetadata: { contentType: "image/webp" },
      onlyIf: { etagDoesNotMatch: "*" },
    });
    return result(204);
  }
  if (path === "/_edge/warm") {
    if (
      req.method !== "POST" ||
      url.search ||
      req.headers.get("origin") !== url.origin ||
      req.headers.has("authorization") ||
      req.headers.has("cookie") ||
      !(await isEmpty(req))
    )
      return result(404);
    if (await claimWarm(env.DB))
      ctx.waitUntil(
        next(
          new Request(url.origin + "/api/public-readiness", {
            signal: AbortSignal.timeout(45000),
          }),
          env,
        )
          .then((response) => response.body?.cancel())
          .catch(() => {}),
      );
    return result(204);
  }
  if (path === "/api/public-readiness") return result(404);
  if (path.startsWith("/_edge/static/")) {
    if (
      url.search ||
      !["GET", "HEAD"].includes(req.method) ||
      !(Object.values(assets) as string[]).includes(path)
    )
      return result(404);
    const asset = await env.ASSETS.fetch(
      new Request(url.href, { method: req.method }),
    );
    if (!asset.ok) return result(404);
    const response = new Response(asset.body, asset);
    response.headers.set(
      "cache-control",
      "public, max-age=31536000, immutable",
    );
    response.headers.set("x-content-type-options", "nosniff");
    return response;
  }
  if (path.startsWith("/_edge/asset/")) {
    const id = path.slice("/_edge/asset/".length);
    if (!opaque.test(id) || url.search || privateRequest(req, true))
      return result(404);
    const lookup = async () =>
      (await current(env))?.media.find((m) => m.id === id);
    if (!(await lookup())) return result(404);
    const key = "edge-projected/" + id;
    const file = req.method === "HEAD" ? null : await env.MEDIA.get(key);
    const asset = req.method === "HEAD" ? await env.MEDIA.head(key) : file;
    if (!asset || asset.size > 1048576) return result(404);
    const approved = await lookup();
    if (!approved || asset.httpMetadata?.contentType !== approved.contentType)
      return result(404);
    return result(200, file?.body ?? null, {
      "content-type": approved.contentType,
      "content-length": String(asset.size),
      "cross-origin-resource-policy": "same-origin",
    });
  }
  if (path.startsWith("/_edge/")) return result(404);
  if (
    req.method === "GET" &&
    (path === "/" || path === "/map") &&
    url.searchParams.get("full") === "1"
  ) {
    // The legacy root forwards every non-preview query to /map. Remove just
    // the display mode parameter when requesting a full published home page.
    if (path === "/") url.searchParams.delete("full");
    const response = await next(new Request(url.href, req), env);
    response.headers.append(
      "set-cookie",
      "fm_full_app=1; Max-Age=1800; Path=/; Secure; HttpOnly; SameSite=Lax",
    );
    return response;
  }
  if (
    url.search ||
    privateRequest(req, true) ||
    (path !== "/" && path !== "/map")
  )
    return next(req, env);
  const data = await current(env);
  if (!data) return result(404);
  const isMap = path === "/map" || !data.landing.published;
  if (isMap && !data.property.mapAllowed) return result(404);
  return result(200, req.method === "HEAD" ? null : render(data, isMap), {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy":
      "default-src 'none'; script-src 'self' '" +
      navigationGate.hash +
      "'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
}
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    try {
      return await dispatch(req, env, ctx);
    } catch {
      return result(503, "Published content is temporarily unavailable.");
    }
  },
} satisfies ExportedHandler<Env>;
