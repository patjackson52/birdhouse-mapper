// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG } from '@/lib/config/defaults';
import { getPublicRenderContext, publicRenderContextForToken, withPublicRenderContext } from '../render-context';

const requestHeaders = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({ headers: () => ({ get: (name: string) => requestHeaders.get(name) ?? null }) }));
const makeContext = (revision: string) => ({
  revision, build: 'native-build', config: {
    ...DEFAULT_CONFIG, propertyId: '11111111-1111-4111-8111-111111111111', siteName: 'Public fixture ' + revision,
  },
});

beforeEach(() => { vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'true'); requestHeaders.clear(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); requestHeaders.clear(); });

describe('bounded original Next render handoff', () => {
  it('binds concurrent requests to separate immutable copies and removes each token after completion', async () => {
    let firstToken = '';
    await withPublicRenderContext(makeContext('1'), async first => {
      firstToken = first;
      await withPublicRenderContext(makeContext('2'), async second => {
        expect(second).not.toBe(first);
        requestHeaders.set('x-fieldmapper-public-render', first);
        expect(getPublicRenderContext()?.revision).toBe('1');
        requestHeaders.set('x-fieldmapper-public-render', second);
        const returned = getPublicRenderContext()!;
        expect(returned.revision).toBe('2');
        returned.config.siteName = 'Changed by a renderer';
        expect(getPublicRenderContext()?.config.siteName).toBe('Public fixture 2');
      });
      expect(publicRenderContextForToken(first)?.revision).toBe('1');
    });
    expect(publicRenderContextForToken(firstToken)).toBeNull();
  });

  it('does not accept guessed, expired, failed or disabled handoffs', async () => {
    expect(publicRenderContextForToken('a'.repeat(64))).toBeNull();
    expect(publicRenderContextForToken('invalid')).toBeNull();
    let failedToken = '';
    await expect(withPublicRenderContext(makeContext('3'), async token => {
      failedToken = token; throw Error('Render failed');
    })).rejects.toThrow('Render failed');
    expect(publicRenderContextForToken(failedToken)).toBeNull();
    vi.useFakeTimers();
    await withPublicRenderContext(makeContext('4'), async token => {
      vi.setSystemTime(Date.now() + 60_001);
      expect(publicRenderContextForToken(token)).toBeNull();
    });
    vi.stubEnv('FAIRBANKS_ORIGINAL_UI_CACHE', 'false');
    expect(getPublicRenderContext()).toBeNull();
    await expect(withPublicRenderContext(makeContext('5'), async () => null)).rejects.toThrow();
  });

  it('bounds in-flight operations without evicting a live render', async () => {
    const tokens: string[] = [];
    async function fill(depth: number): Promise<void> {
      if (depth === 8) {
        await expect(withPublicRenderContext(makeContext('9'), async () => null)).rejects.toThrow('capacity');
        for (const token of tokens) expect(publicRenderContextForToken(token)).not.toBeNull();
        return;
      }
      await withPublicRenderContext(makeContext(String(depth + 1)), async token => {
        tokens.push(token); await fill(depth + 1);
      });
    }
    await fill(0);
    for (const token of tokens) expect(publicRenderContextForToken(token)).toBeNull();
  });
});
