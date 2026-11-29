import { timingSafeEqual } from "node:crypto";
import { relay } from "../../pages/site/_worker.js";
import { assets, navigationGate } from "../dist/manifest.mts";
import { opaque, uuid, type Snapshot } from "./snapshot.mts";
import { readWebp } from "./media.mts";
import { logScan } from "./qr.mts";
import { offlineShell } from "../offline/shell.mts";
import { faviconSVG, render, renderPending } from "./render.mts";
import { nativeArtifactAdmin, nativeStatic } from './native-artifacts.mts';
import { nativeRouting } from './native-routing.mts';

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
function directory(env: Env) { return env.DIRECTORY.get(env.DIRECTORY.idFromName(env.PUBLIC_HOST)); }
export async function dispatch(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(req.url),
    path = url.pathname;
  if (env.PUBLIC_HOST === 'www.fairbankseagle.org' && url.protocol === 'https:' && url.host === 'fairbankseagle.org' &&
      ['GET','HEAD'].includes(req.method)) return result(308, null, { location: 'https://' + env.PUBLIC_HOST + path + url.search });
  if (url.protocol !== "https:" || url.host !== env.PUBLIC_HOST)
    return result(404);
  if (path.startsWith('/_edge/native/')) {
    if (!(await authorized(req, env.EDGE_FENCE_SECRET))) return result(404);
    return nativeArtifactAdmin(req, env);
  }
  if (path.startsWith('/_next/static/') && (env.NATIVE_PUBLICATION_ENABLED === 'true' || env.PUBLIC_DOCUMENT_MODE === 'native')) {
    const native = await nativeStatic(req, env);
    if (native) return native;
  }
  const nativeResponse = await nativeRouting(req, env);
  if (nativeResponse) return nativeResponse;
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
  if(path === "/sw.js" && !url.search && ["GET","HEAD"].includes(req.method)) {
    const asset=await env.ASSETS.fetch(new Request(url.origin+assets.sw,{method:req.method}));
    return result(asset.status,asset.body,{"content-type":"text/javascript","service-worker-allowed":"/"});
  }
  if(path === "/public/site/document" && ["GET","HEAD"].includes(req.method) &&
    (!url.search || url.search === "?map=1")) {
    const view=await directory(env).view();if(!view)return result(404);
    const isMap=url.search === "?map=1" || !(JSON.parse(view.snapshotJson) as Snapshot).landing.published;
    if(isMap&&!(JSON.parse(view.snapshotJson) as Snapshot).property.mapAllowed)return result(404);
    return result(200,req.method==="HEAD"?null:render((JSON.parse(view.snapshotJson) as Snapshot),isMap,{...view.pointer,binding:view.binding}),
      {"content-type":"text/html; charset=utf-8","x-public-prepared":"1","x-public-revision":view.pointer.revision});
  }
  // Public protocol routes precede cookies/RSC/private routing. They never resume SQL.
  if (path === "/public/map/current.json" || path === "/public/site/current.json") {
    if (url.search || !["GET","HEAD"].includes(req.method)) return result(404);
    const pointer=await directory(env).current();
    if(!pointer)return result(404);
    return result(200,req.method === "HEAD"?null:JSON.stringify(pointer),{"content-type":"application/json","cache-control":"no-store"});
  }
  if(path === "/public/site/events" || path === "/public/map/events") {
    if(req.method!=="GET" || req.headers.get("upgrade")?.toLowerCase()!=="websocket" ||
      (req.headers.has("origin")&&req.headers.get("origin")!==url.origin) ||
      [...url.searchParams.keys()].some(k=>k!=="last"))return result(404);
    const internal=new URL(path.includes("/map/")?"https://directory.invalid/property-socket":"https://directory.invalid/socket");
    internal.search=url.search;
    return directory(env).fetch(new Request(internal,req));
  }
  const bodyMatch=/^\/public\/map\/body\/([a-f0-9]{64})\.json$/.exec(path);
  if(bodyMatch) {
    if(url.search||!["GET","HEAD"].includes(req.method))return result(404);
    const hash=bodyMatch[1];
    // Authorization/withdrawal checks happen BEFORE cache.match, on every POP.
    if(!(await directory(env).eligible(hash)))return result(410);
    const key=new Request(url.href);const cache=typeof caches==="undefined"?undefined:caches.default;
    let response=await cache?.match(key);let hit=!!response;
    if(!response){const body=await directory(env).body(hash);if(!body)return result(410);
      response=new Response(body.json,{headers:{"content-type":"application/json","cache-control":"public, max-age=31536000, immutable","etag":'"'+hash+'"',"x-content-type-options":"nosniff"}});
      if(cache)ctx.waitUntil(cache.put(key,response.clone()));
    }
    if(!(await directory(env).eligible(hash)))return result(410);
    const output=new Response(req.method==="HEAD"?null:response.body,response);
    output.headers.set("x-public-body-cache",hit?"HIT":"MISS");
    return output;
  }
  if(path.startsWith("/public/"))return result(404);
  const qr = /^\/go\/([a-z0-9][a-z0-9-]{0,159})$/.exec(path);
  if (qr && !url.search && !privateRequest(req)) {
    const view=await directory(env).view();
    if(!view || (!(JSON.parse(view.snapshotJson) as Snapshot).landing.published&&!(JSON.parse(view.snapshotJson) as Snapshot).property.mapAllowed))return next(req,env);
    const body=await directory(env).body(view.pointer.components.redirects);
    if(!body || !JSON.parse(body.json).includes(qr[1]))return next(req,env);
    if(req.method==="GET")ctx.waitUntil(logScan(req,env,qr[1]).catch(()=>{}));
    return result(302,null,{location:url.origin+"/"});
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
    if (!uuid.test(nonce) || !["begin","end","renew"].includes(action ?? ""))
      return result(400);
    const d=directory(env);
    if(action==="begin")await d.begin(nonce);
    else if(action==="renew")await d.renew(nonce);
    else await d.end(nonce);
    return result(204);
  }
  if(path === "/_edge/publication-test") {
    if(env.PUBLICATION_TESTS_ENABLED!=="true" || req.method!=="POST" || url.search || !(await authorized(req,env.EDGE_FENCE_SECRET)))return result(404);
    const action=req.headers.get("x-publication-test");
    if(["after-commit","body-storage","pointer-update","pointer-ack"].includes(action??"")) {await directory(env).testFault(action!);return result(204);}
    if(action==="evict-local-body") {
      const pointer=await directory(env).current();if(!pointer)return result(404);
      await caches.default.delete(new Request(url.origin+"/public/map/body/"+pointer.components.markers+".json"));return result(204);
    }
    return result(400);
  }
  if(path === "/_edge/publish" || path === "/_edge/publication-status") {
    if(req.method!=="POST"||url.search||!(await authorized(req,env.EDGE_FENCE_SECRET))||!(await isEmpty(req)))return result(404);
    if(path.endsWith("/publish"))await directory(env).bootstrap();
    const ticket=req.headers.get("x-publication-ticket");
    if(ticket&&!uuid.test(ticket))return result(400);
    const state=ticket?await directory(env).receipt(ticket):await directory(env).diagnostics();
    return result(200,JSON.stringify(state),{"content-type":"application/json"});
  }
  if (path.startsWith("/_edge/media/")) {
    const id = path.slice("/_edge/media/".length);
    if (
      !["POST","HEAD"].includes(req.method) ||
      url.search ||
      !opaque.test(id) ||
      !(await authorized(req, env.EDGE_FENCE_SECRET))
    )
      return result(404);
    if (!(await directory(env).preparedMedia(id)) && !(await directory(env).media(id).catch(()=>false)))
      return result(404);
    if(req.method==="HEAD")return result((await env.MEDIA.head("edge-projected/"+id))?204:404);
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
    if (await directory(env).claimWarm())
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
    const id=path.slice("/_edge/asset/".length);
    if(!opaque.test(id)||url.search||!["GET","HEAD"].includes(req.method))return result(404);
    if(!(await directory(env).media(id)))return result(410);
    const cache=typeof caches==="undefined"?undefined:caches.default,key=new Request(url.href);
    let response=await cache?.match(key);const hit=!!response;
    if(!response){
      const asset=await env.MEDIA.get("edge-projected/"+id);
      if(!asset||asset.size>1048576||asset.httpMetadata?.contentType!=="image/webp")return result(404);
      response=new Response(asset.body,{headers:{"content-type":"image/webp","content-length":String(asset.size),
        "cache-control":"public, max-age=31536000, immutable","cross-origin-resource-policy":"same-origin","x-content-type-options":"nosniff"}});
      if(cache)ctx.waitUntil(cache.put(key,response.clone()));
    }
    if(!(await directory(env).media(id)))return result(410);
    const output=new Response(req.method==="HEAD"?null:response.body,response);output.headers.set("x-public-body-cache",hit?"HIT":"MISS");return output;
  }
  if (path.startsWith("/_edge/")) return result(404);
  // Transitional version B baseline: show the real Next interface while its
  // complete public document/data cache is being prepared. Publication,
  // private routing and immutable asset safeguards above remain available.
  // Do not fall back to the reduced renderer when original UI mode is chosen.
  if (env.PUBLIC_DOCUMENT_MODE === "origin" || env.PUBLIC_DOCUMENT_MODE === "native") return next(req, env);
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
  const publicItem=path==="/map" && [...url.searchParams].length===1 && uuid.test(url.searchParams.get("item")??"");
  if (
    (url.search&&!publicItem) ||
    privateRequest(req, true) ||
    (path !== "/" && path !== "/map")
  )
    return next(req, env);
  let view;
  try{view=await directory(env).view();}catch{
    return result(503,req.method==='HEAD'?null:renderPending(path==='/map'),{'content-type':'text/html; charset=utf-8','retry-after':'1',
      'content-security-policy':"default-src 'none'; script-src 'self' '"+navigationGate.hash+"'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' wss://"+env.PUBLIC_HOST+"; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
  }
  if (!view) return result(404);
  const data=(JSON.parse(view.snapshotJson) as Snapshot);
  const isMap = path === "/map" || !data.landing.published;
  if (isMap && !data.property.mapAllowed) return result(404);
  return result(200, req.method === "HEAD" ? null : render(data, isMap, { ...view.pointer,binding:view.binding }), {
    "content-type": "text/html; charset=utf-8",
    "x-public-prepared":"1", "x-public-revision":view.pointer.revision,
    "content-security-policy":
      "default-src 'none'; script-src 'self' '" +
      navigationGate.hash +
      "'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' wss://" + env.PUBLIC_HOST + "; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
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
