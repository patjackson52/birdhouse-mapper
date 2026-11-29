type CookieValue = { name: string; value: string };

function session(cookies: CookieValue[]) {
  const selected = cookies.filter((c) => /^sb-.+-auth-token(?:\.\d+)?$/.test(c.name));
  const groups = new Set(selected.map((c) => c.name.replace(/\.\d+$/, '')));
  if (groups.size !== 1) throw Error('retained-session-cookie');
  const raw = selected
    .sort((a, b) => Number(a.name.match(/\.(\d+)$/)?.[1] || 0) - Number(b.name.match(/\.(\d+)$/)?.[1] || 0))
    .map((c) => c.value)
    .join('');
  const value: unknown = JSON.parse(raw.startsWith('base64-') ? Buffer.from(raw.slice(7), 'base64url').toString() : raw);
  if (!value || typeof value !== 'object' || !('access_token' in value) || !('refresh_token' in value) ||
      typeof value.access_token !== 'string' || typeof value.refresh_token !== 'string')
    throw Error('retained-session-format');
  const parts = value.access_token.split('.');
  if (parts.length !== 3) throw Error('retained-session-format');
  const claims: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  if (!claims || typeof claims !== 'object' || !('sub' in claims) || typeof claims.sub !== 'string' ||
      !('exp' in claims) || typeof claims.exp !== 'number' || !Number.isFinite(claims.exp))
    throw Error('retained-session-claims');
  return { access: value.access_token, refresh: value.refresh_token, subject: claims.sub, expires: claims.exp * 1000 };
}

// Decode only for aggregate diagnostics. The actual protected route verifies the session server-side.
// Neither tokens, subjects, cookie names nor decoded claims leave this function.
export function retainedRefresh(before: CookieValue[], after: CookieValue[], start: number, end: number) {
  const a = session(before), b = session(after);
  const result = {
    incomingExpired: a.expires <= start,
    resultingUnexpired: b.expires > end,
    sameSubject: a.subject === b.subject,
    accessRotated: a.access !== b.access,
    refreshRotated: !!a.refresh && !!b.refresh && a.refresh !== b.refresh,
  };
  if (!Object.values(result).every(Boolean)) throw Error('retained-session-refresh-not-verified');
  return result;
}
