// The scan RPC is non-idempotent. A response loss must never trigger a retry.
export async function logScan(request: Request, env: Env, slug: string) {
  const api = new URL(env.COMPAT_API_URL);
  if (
    api.protocol !== "https:" ||
    !api.hostname.endsWith(".run.app") ||
    api.origin !== env.COMPAT_API_URL ||
    !env.PUBLIC_ANON_KEY
  )
    throw new Error("Scan destination unavailable");
  const ip = request.headers.get("cf-connecting-ip")?.trim() || "unknown";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ip),
  );
  const hash = Array.from(new Uint8Array(digest, 0, 8), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const response = await fetch(new URL("/rest/v1/rpc/log_scan", api), {
    method: "POST",
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
    headers: {
      "content-type": "application/json",
      apikey: env.PUBLIC_ANON_KEY,
    },
    body: JSON.stringify({
      slug_param: slug,
      user_agent_param: request.headers.get("user-agent") || null,
      ip_hash_param: hash,
    }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error("Scan not accepted");
}
