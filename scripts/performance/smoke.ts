// Loopback-only browser fixture. No hosted credentials, records, analytics or external assets.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

async function main() {
  const syntheticMember = 'local-test@example.invalid';
  const server = http.createServer((req, res) => {
    const p = new URL(req.url || '/', 'http://localhost').pathname;
    if (p === '/go/test') {
      res.writeHead(302, { location: '/' });
      res.end();
      return;
    }
    if (p === '/gate.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end(`document.addEventListener('click', e => {
        if (!e.target.closest('a[href="/login"]')) return;
        e.preventDefault();
        document.getElementById('wake-status').textContent = 'Opening';
        setTimeout(() => location.assign('/login'), 120);
      });`);
      return;
    }
    if (p === '/tile.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400, immutable' });
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="250"><rect width="300" height="250" fill="green"/></svg>',
      );
      return;
    }
    const landing =
      '<script src="/gate.js"></script><main><div id="wake-status" role="status"></div><h1>Fixture map</h1><a href="/map">Map</a> <a href="/login">Sign in</a><img data-perf-visual src="/tile.svg"></main>';
    const map =
      '<div data-perf-map style="position:relative;width:300px;height:250px"><img data-perf-tile src="/tile.svg" style="position:absolute;width:100%;height:100%">' +
      '<button data-perf-marker tabindex="0" style="position:relative">Map point</button>'.repeat(7) +
      '<div data-perf-pan-plane></div></div>' +
      '<script>const surface=document.querySelector("[data-perf-map]");surface.onpointermove=e=>{if(e.buttons)surface.querySelector("[data-perf-pan-plane]").style.transform="translate(8px,0)";};</script>';
    const body =
      p === '/'
        ? landing
        : p === '/map'
          ? map
          : p === '/login'
            ? '<input type="email">'
            : p === '/org/members' && req.headers.cookie?.includes('fixture=valid')
              ? '<table><tbody><tr><td>' + syntheticMember + '</td></tr></tbody></table>'
              : 'unavailable';
    res.writeHead(200, {
      'content-type': 'text/html',
      'cache-control': 'no-store',
      ...(p === '/' ? { 'content-security-policy': "default-src 'self'; script-src 'self'" } : {}),
    });
    res.end('<!doctype html><meta name="viewport" content="width=device-width">' + body);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fieldmapper-perf-fixture-')),
    conf = path.join(dir, 'input.json');
  fs.writeFileSync(
    conf,
    JSON.stringify({
      target: 'fixture',
      origin,
      expectedMarkers: 7,
      qrPath: '/go/test',
      memberText: syntheticMember,
      cookies: [{ name: 'fixture', value: 'valid', url: origin }],
    }),
    { mode: 0o600 },
  );
  try {
    const cases = [
      ['landing', 'desktop'],
      ['direct-map', 'desktop'],
      ['immediate-map', 'desktop'],
      ['pan-map', 'desktop'],
      ['qr', 'desktop'],
      ['protected', 'desktop'],
      ['sign-in', 'desktop'],
      ['touch-map', 'mobile4g'],
    ];
    for (const [scenario, profile] of cases) {
      const paired = scenario === 'direct-map';
      const p = spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          path.join(__dirname, 'measure.ts'),
          'scenario=' + scenario,
          'profile=' + profile,
          'infra=warm',
          'runs=1',
          'pair=' + (paired ? 'yes' : 'no'),
        ],
        {
          env: { ...process.env, PERF_CONFIG_FILE: conf, DEBUG: '', PWDEBUG: '0' },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      let out = '';
      p.stdout.setEncoding('utf8').on('data', (s) => {
        out += s;
      });
      p.stderr.resume();
      const [exit] = await once(p, 'exit');
      assert.equal(exit, 0, 'fixture ' + scenario);
      const rows = out
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s));
      assert.equal(rows.length, paired ? 2 : 1);
      assert.ok(rows.every((r) => r.ready && r.atReady.documentTtfbMs !== null));
      assert.ok(!out.includes(syntheticMember) && !out.includes(origin) && !out.includes('/tile.svg'));
      if (scenario === 'direct-map') {
        assert.equal(rows[0].markerCount, 7);
        assert.equal(rows[0].tileCoverageOf9, 9);
        assert.ok(
          rows[1].atReady.groups['other']?.cache || rows[1].atReady.groups['image']?.cache,
          'cached bytes measured',
        );
      }
      if (scenario === 'sign-in') {
        console.log(JSON.stringify({ fixture: 'sign-in', firstFeedbackMs: rows[0].wakeFeedbackAfterClickMs,
          secondPaintOpportunityMs: rows[0].wakeFeedbackPaintOpportunityAfterClickMs }));
        assert.ok(Number.isFinite(rows[0].wakeFeedbackAfterClickMs));
        // Nested RAF callbacks can round to the same integer millisecond on a busy headless host.
        assert.ok(Number.isFinite(rows[0].wakeFeedbackPaintOpportunityAfterClickMs));
        assert.ok(rows[0].wakeFeedbackPaintOpportunityAfterClickMs >= rows[0].wakeFeedbackAfterClickMs);
      }
      console.log(scenario + ' ' + profile + ' passed');
    }
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((err) => {
  console.error('Local fixture did not pass:', err instanceof Error ? err.message : 'unknown');
  process.exitCode = 1;
});
