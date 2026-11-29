// Cloud Run is behind the Pages ingress, which validates Host before invoking Next.
export function usesPagesIngress(): boolean {
  return Boolean(process.env.FAIRBANKS_STAGING_HOST) || Boolean(process.env.K_SERVICE) || process.env.PUBLIC_HOSTS !== undefined;
}

export function getPublicOrigin(request: Request): string | null {
  if (!usesPagesIngress()) return new URL(request.url).origin;

  const host = request.headers.get('host')?.toLowerCase();
  const allowed = (process.env.PUBLIC_HOSTS ?? '').split(',').map(name => name.trim().toLowerCase());
  const stagingHost = process.env.FAIRBANKS_STAGING_HOST;
  if (stagingHost && host !== stagingHost) return null;
  if (!host || !/^[a-z0-9.-]+$/.test(host) || !allowed.includes(host)) return null;
  return `https://${host}`;
}

export function callbackDestination(value: string | null, origin: string): URL {
  try {
    const url = new URL(value ?? '/manage', origin);
    if (url.origin === origin && !url.username && !url.password) return url;
  } catch {
    // Malformed or off-site return paths go to the signed-in dashboard.
  }
  return new URL('/manage', origin);
}
