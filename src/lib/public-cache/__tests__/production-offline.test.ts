// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { view } from './fixture';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });

it('keeps production offline documents at the production origin and honors withdrawals', async () => {
  vi.stubEnv('NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE', 'true');
  const origin = 'https://www.fairbankseagle.org';
  vi.stubGlobal('location', new URL(origin));
  vi.stubGlobal('navigator', { locks: { request: (_name: string, work: () => unknown) => work() } });
  const buckets = new Map<string, Map<string, Response>>();
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      if (!buckets.has(name)) buckets.set(name, new Map());
      const entries = buckets.get(name)!;
      const key = (request: Request | string) => typeof request === 'string' ? new URL(request, origin).href : request.url;
      return {
        put: async (request: Request | string, response: Response) => { entries.set(key(request), response.clone()); },
        match: async (request: Request | string) => entries.get(key(request))?.clone(),
        delete: async (request: Request | string) => entries.delete(key(request)),
        keys: async () => Array.from(entries.keys()).map(url => new Request(url)),
      };
    },
    delete: async (name: string) => buckets.delete(name),
  });
  const offline = await import('../offline');
  const initial = view();
  await offline.acceptNativeOfflineView(initial);
  await offline.saveNativeDocument('/map', new Response('<!doctype html><html>Map</html>', { headers: {
    'content-type': 'text/html', 'x-public-prepared': 'native', 'x-public-revision': initial.revision, 'x-public-build': initial.build,
  } }));
  expect(await offline.savedNativeDocument('/map')).toBeDefined();
  expect(await offline.savedNativeDocument('https://fairbanks-eagle-update-cache.patjackson52.workers.dev/map')).toBeUndefined();
  expect(Array.from(buckets.values()).flatMap(entries => Array.from(entries.keys())).every(key => key.startsWith(origin + '/'))).toBe(true);
  await offline.blockNativeOfflineView({ ...initial, revision: '43' }, true);
  expect(await offline.savedNativeDocument('/map')).toBeUndefined();
  expect(await offline.acceptNativeOfflineView(initial)).toBe(false);
});
