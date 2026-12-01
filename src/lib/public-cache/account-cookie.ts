import { nativeApiForHost } from './site';

/** Cookie presence is only a hint to attempt live authentication after a public
 * denial. It never authenticates a user or authorizes a prepared response. */
export function hasNativeAccountCookie(request: Request, publicHost: string, apiOrigin: string | undefined): boolean {
  const url = new URL(request.url);
  const expectedApi = nativeApiForHost(publicHost);
  if (url.protocol !== 'https:' || url.host !== publicHost || !expectedApi || apiOrigin !== expectedApi) return false;
  const header = request.headers.get('cookie');
  if (!header || header.length > 65_536) return false;
  const base = 'sb-' + new URL(expectedApi).hostname.split('.')[0] + '-auth-token';
  const parts = new Map<string, string>();
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    if (at < 0) continue;
    const name = pair.slice(0, at).trim();
    if (name !== base && !name.startsWith(base + '.')) continue;
    if (parts.has(name)) return false;
    parts.set(name, pair.slice(at + 1).trim());
  }
  if (parts.has(base)) return parts.size === 1 && !!parts.get(base);
  if (!parts.size || parts.size > 12) return false;
  for (let index = 0; index < parts.size; index++) {
    if (!parts.get(base + '.' + index)) return false;
  }
  return true;
}
