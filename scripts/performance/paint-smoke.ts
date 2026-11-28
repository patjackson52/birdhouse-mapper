// Local-only painted-visual fixture. No hosted traffic, credentials, page text or URLs in output.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import ts from 'typescript';

async function main() {
  const png = fs.readFileSync(path.join(__dirname, 'fixtures/css-hero.png'));
  let imageRequests = 0;
  const image = (_: http.IncomingMessage, res: http.ServerResponse) => {
    imageRequests++;
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      res.end(png);
    }, 180);
  };
  const media = http.createServer(image);
  media.listen(0, '127.0.0.1');
  await once(media, 'listening');
  const mediaAddress = media.address();
  assert.ok(mediaAddress && typeof mediaAddress === 'object');
  const cross = 'http://127.0.0.1:' + mediaAddress.port;
  const app = http.createServer((req, res) => {
    if (req.url === '/hero.png') return image(req, res);
    const kind = new URL(req.url || '/', 'http://localhost').searchParams.get('kind');
    const source = kind === 'cross' ? cross + '/hero.png' : '/hero.png';
    const small = kind === 'wrong-element' || kind === 'text-only';
    const primary = '<div id="hero" style="width:' + (small ? 10 : 600) + 'px;height:' +
      (small ? 10 : 300) + 'px;background-image:url(' + source + ');background-size:cover"></div>';
    const other = kind === 'wrong-element'
      ? '<div style="width:600px;height:300px;background-image:url(/hero.png);background-size:cover"></div>'
      : '';
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
    res.end('<!doctype html><main><h1>Local visual fixture</h1><a href="/map">Map</a>' + other + primary + '</main>');
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const appAddress = app.address();
  assert.ok(appAddress && typeof appAddress === 'object');
  const origin = 'http://127.0.0.1:' + appAddress.port;
  const sampler = ts.transpileModule(fs.readFileSync(path.join(__dirname, 'browser-sampler.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ['same', 'cross', 'text-only', 'wrong-element', 'zero-render', 'legacy']) {
      const before = imageRequests;
      const ctx = await browser.newContext({ viewport: { width: 800, height: 600 } });
      if (kind === 'zero-render') await ctx.addInitScript({ content: `{
        const Native=window.PerformanceObserver;
        window.PerformanceObserver=class {
          constructor(cb){this.inner=new Native(list=>cb({getEntries:()=>list.getEntries().map(e=>({element:e.element,url:e.url,renderTime:0,loadTime:e.loadTime}))}));}
          observe(options){this.inner.observe(options);}
        };
      }` });
      const settings = { expected: 7, member: '', headline: 'h1', visual: '#hero', nav: 'a[href="/map"]',
        ...(kind !== 'legacy' ? { visualCriterion: 'lcp-paint-v1' } : {}) };
      await ctx.addInitScript({ content: 'window.__perfSettings=' + JSON.stringify(settings) + ';\n' + sampler });
      const page = await ctx.newPage();
      await page.goto(origin + '/?kind=' + kind, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      const result = await page.evaluate<{ marks: Record<string, number>; visualPaint?: { supported: boolean; matchedPrimary: boolean; positiveRenderTime: boolean } }>('window.__perfRead()');
      const expected = ['same', 'cross', 'legacy'].includes(kind);
      assert.equal(!!result.marks.landing, expected, kind + ' primary paint readiness');
      if (kind !== 'legacy') {
        assert.equal(result.visualPaint?.supported, true);
        assert.equal(result.visualPaint?.matchedPrimary, expected);
        assert.equal(result.visualPaint?.positiveRenderTime, expected);
      }
      if (expected) assert.equal(imageRequests - before, 1, 'observer made no image request');
      await ctx.close();
      console.log(kind + ' primary-visual check passed');
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldmapper-paint-fixture-'));
    try {
      const conf = path.join(dir, 'input.json');
      fs.writeFileSync(conf, JSON.stringify({ target: 'fixture', origin, expectedMarkers: 7, series: 'update-cache-baseline',
        headlineSelector: 'h1', visualSelector: '#hero', mapNavSelector: 'a[href="/map"]' }), { mode: 0o600 });
      const child = spawn(process.execPath, ['--import', 'tsx', path.join(__dirname, 'measure.ts'),
        'scenario=landing', 'profile=desktop', 'infra=primer', 'runs=1', 'pair=no',
        'visualCriterion=lcp-paint-v1', 'sampleRole=primer'], {
        env: { ...process.env, PERF_CONFIG_FILE: conf, DEBUG: '', PWDEBUG: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.setEncoding('utf8').on('data', (s) => { output += s; });
      child.stderr.resume();
      const [exit] = await once(child, 'exit');
      assert.equal(exit, 0);
      const row = JSON.parse(output.trim());
      assert.equal(row.ready, true);
      assert.equal(row.visualCriterion, 'lcp-paint-v1');
      assert.equal(row.sampleRole, 'primer');
      assert.equal(row.infra, 'primer');
      assert.equal(row.series, 'update-cache-baseline');
      assert.deepEqual(row.visualPaint, { supported: true, matchedPrimary: true, positiveRenderTime: true });
      assert.ok(!output.includes(origin) && !output.includes('Local visual fixture') && !output.includes('hero.png'));
      console.log('CLI paint-method/primer labels and aggregate privacy check passed');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    await browser.close();
    app.close();
    media.close();
  }
}
main().catch(() => {
  console.error('Local painted-visual checks did not pass.');
  process.exitCode = 1;
});
