/** Node-only handoff from the authenticated publisher to a loopback Next render.
 * Entries contain public data only and live for one bounded render operation.
 * No visitor/session response can create an entry. External ingress strips
 * x-fieldmapper-* headers; an additional unpredictable token binds the lookup. */
import { headers } from 'next/headers';
import type { SiteConfig } from '@/lib/config/types';
import { assertPublicView, publicUuid, type PublicView } from './view';

export interface PublicRenderContext {
  revision: string;
  build: string;
  config: SiteConfig;
  view?: PublicView;
}

type Entry = { context: PublicRenderContext; expiresAt: number };
type RenderGlobal = typeof globalThis & {
  __fieldmapperPublicRendersV1?: Map<string, Entry>;
};
const lifetime = 60_000;
const capacity = 8;

function registry(): Map<string, Entry> {
  const scope = globalThis as RenderGlobal;
  return scope.__fieldmapperPublicRendersV1 ??= new Map();
}

function enabled(): boolean {
  return process.env.FAIRBANKS_ORIGINAL_UI_CACHE === 'true';
}

function expire(): void {
  for (const [token, entry] of Array.from(registry())) {
    if (entry.expiresAt <= Date.now()) registry().delete(token);
  }
}

export function publicRenderContextForToken(token: string | null): PublicRenderContext | null {
  if (!enabled() || !token || !/^[a-f0-9]{64}$/.test(token)) return null;
  expire();
  const entry = registry().get(token);
  return entry ? structuredClone(entry.context) : null;
}

export function getPublicRenderContext(): PublicRenderContext | null {
  if (!enabled()) return null;
  return publicRenderContextForToken(headers().get('x-fieldmapper-public-render'));
}

export async function withPublicRenderContext<T>(
  context: PublicRenderContext,
  render: (token: string) => Promise<T>,
): Promise<T> {
  if (!enabled() || !/^[1-9][0-9]{0,17}$/.test(context.revision) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(context.build) ||
      !publicUuid.test(context.config.propertyId ?? '')) {
    throw Error('Invalid public render context');
  }
  if (context.view) {
    assertPublicView(context.view, { property: context.config.propertyId!, build: context.build });
    if (context.view.revision !== context.revision || JSON.stringify(context.view.config) !== JSON.stringify(context.config)) throw Error('Public render revision/config mismatch');
  }
  expire();
  if (registry().size >= capacity) throw Error('Public render capacity reached');
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  registry().set(token, { context: structuredClone(context), expiresAt: Date.now() + lifetime });
  try {
    return await render(token);
  } finally {
    registry().delete(token);
  }
}
