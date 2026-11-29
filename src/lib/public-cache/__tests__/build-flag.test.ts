// @vitest-environment node
import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';

it.each(['true','false'] as const)('preserves the %s build flag in a standalone browser without a Node process shim', async flag => {
  const result = await build({
    stdin: { contents: "export { nativeBrowserHost } from './src/lib/public-cache/site'; export { experimentalCookieName } from './src/lib/experimental-sites';", resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'NativeBuild', minify: true,
    define: { 'process.env.NEXT_PUBLIC_FAIRBANKS_NATIVE_CACHE': JSON.stringify(flag) },
  });
  const context: { NativeBuild?: { nativeBrowserHost(): string; experimentalCookieName(origin: string): string | null } } = {};
  runInNewContext(result.outputFiles[0].text, context);
  expect(context.NativeBuild!.nativeBrowserHost()).toBe(flag === 'true' ? 'www.fairbankseagle.org' : 'fairbanks-eagle-update-cache.patjackson52.workers.dev');
  expect(context.NativeBuild!.experimentalCookieName('https://www.fairbankseagle.org')).toBe(flag === 'true' ? 'sb-fairbanks-compat-production-89400879355-auth-token' : null);
});
