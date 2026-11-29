import { nativeServerOrigin } from './site';
import { request } from 'node:http';
import { Readable } from 'node:stream';

/** Node fetch discards an explicit Host header. The loopback render must keep
 * the validated public host so ordinary tenant middleware can accept it. */
export function fetchLoopbackRender(port: number, route: string, token: string): Promise<Response> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 ||
      !/^\/(?:[a-z0-9][a-z0-9/-]{0,319})?$/.test(route) || !/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid loopback render');
  const host = new URL(nativeServerOrigin()).hostname;
  return new Promise((resolve, reject) => {
    const outgoing = request({ hostname: '127.0.0.1', port, path: route, method: 'GET', signal: AbortSignal.timeout(45_000),
      headers: { host, accept: 'text/html', 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'x-fieldmapper-public-render': token } }, incoming => {
      const headers = new Headers();
      for (let at = 0; at < incoming.rawHeaders.length; at += 2) headers.append(incoming.rawHeaders[at], incoming.rawHeaders[at + 1]);
      const status = incoming.statusCode ?? 500;
      const noBody = [204,205,304].includes(status);
      if (noBody) incoming.resume();
      resolve(new Response(noBody ? null : Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers }));
    });
    outgoing.on('error', reject); outgoing.end();
  });
}
