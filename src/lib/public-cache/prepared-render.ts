import { captureOriginalDocument } from './document';
import { publicRenderContextForToken } from './render-context';

function neutralCookie(line: string): boolean {
  const [pair, ...parts] = line.split(';').map(value => value.trim());
  const attributes = new Map<string, string>();
  for (const part of parts) {
    const index = part.indexOf('=');
    const name = (index < 0 ? part : part.slice(0, index)).toLowerCase();
    const value = index < 0 ? '' : part.slice(index + 1);
    if (attributes.has(name) || !['path', 'expires', 'max-age', 'secure', 'httponly', 'samesite'].includes(name)) return false;
    attributes.set(name, value);
  }
  if (attributes.get('path') !== '/') return false;
  if (pair === 'x-tenant-source=') return Date.parse(attributes.get('expires') ?? '') === 0 &&
    !attributes.has('max-age') && !attributes.has('samesite');
  if (pair !== 'setup_done=true' || attributes.get('max-age') !== '31536000' ||
      attributes.get('httponly') !== '' || attributes.get('secure') !== '' || attributes.get('samesite')?.toLowerCase() !== 'lax') return false;
  const expiry = Date.parse(attributes.get('expires') ?? '');
  return Number.isFinite(expiry) && Math.abs(expiry - Date.now() - 31536000_000) < 60_000;
}

/** This is a deliberate publisher render, never a visitor-response cache.
 * Its unguessable live ticket binds anonymous RootLayout and captured config.
 * Only the middleware's two exact nonidentifying flags may be suppressed. */
export async function capturePreparedRender(response: Response, token: string, route: string, publishedPaths: readonly string[]) {
  const context = publicRenderContextForToken(token);
  if (!context?.view || response.redirected || response.headers.has('x-middleware-set-cookie')) {
    await response.body?.cancel(); throw Error('Unattested public render');
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 2 || new Set(cookies.map(line => line.split('=', 1)[0])).size !== cookies.length || cookies.some(line => !neutralCookie(line))) {
    await response.body?.cancel(); throw Error('Stateful publisher render rejected');
  }
  const headers = new Headers(response.headers);
  headers.delete('set-cookie');
  const document = await captureOriginalDocument(new Response(response.body, { status: response.status, headers }), {
    route, revision: context.revision, build: context.build, publishedPaths,
  });
  if (!document.html.includes('data-native-public="' + context.build + '"') ||
      !publicRenderContextForToken(token)) throw Error('Public render ticket expired or unused');
  return document;
}
