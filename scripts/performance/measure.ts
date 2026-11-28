import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices, type BrowserContext, type Cookie, type Page } from '@playwright/test';
import ts from 'typescript';
import { PageNetwork } from './network';
import { retainedRefresh } from './retained-session';
import { assertBrowserScope, blockedHostPatterns, type MeasurementSeries, type PerformanceTarget } from './target-guards';
import { preparedProbeScript, observePreparedNetwork } from './prepared-client';

const scenarios = [
  'landing',
  'direct-map',
  'pan-map',
  'qr',
  'protected',
  'immediate-map',
  'hover-map',
  'focus-map',
  'touch-map',
  'sign-in',
  'hover-sign-in',
  'focus-sign-in',
  'touch-sign-in',
] as const;
type Scenario = (typeof scenarios)[number];
type Config = {
  target: PerformanceTarget;
  series?: MeasurementSeries;
  minCU?: number;
  maxCU?: number;
  projectionVersion?: 'original' | 'deduplicated';
  origin: string;
  expectedMarkers: number;
  qrPath?: string;
  cookies?: Cookie[];
  memberText?: string;
  headlineSelector?: string;
  visualSelector?: string;
  mapNavSelector?: string;
  signinSelector?: string;
  additionalBlockedHosts?: string[];
  publicCriterion?: 'current-fields-v1';
  expectedProperty?: string;
};
type Readings = { marks: Record<string, number>; markerCount: number; tileCoverage: number; path: string;
  publicReadiness?: { currentChecked: boolean; versionMatched: boolean; bindingMatched: boolean; fieldsMatched: boolean; renderConfirmed: boolean };
  visualPaint?: { supported: boolean; matchedPrimary: boolean; positiveRenderTime: boolean } };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const options = Object.fromEntries(process.argv.slice(2).map((arg) => arg.split('=', 2)));
const scenario = options.scenario as Scenario;
const profile = options.profile;
const appCold = options.infra === 'app-cold-db-active';
// Repeated fresh/revisit reads may share one proven idle backend episode.
// They are not independent wake trials, and public readiness criteria stay fixed.
const preparedAsleep = options.infra === 'prepared-asleep';
const cold = options.infra === 'cold' || appCold;
const runs = Number(options.runs || (cold ? 1 : 5));
const pairOffset = Number(options.pairOffset || 0);
const cachePair = options.pair !== 'no';
const readyTimeout = 90000;
const sampler = ts.transpileModule(fs.readFileSync(path.join(__dirname, 'browser-sampler.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function configuration(): Config {
  const filename = process.env.PERF_CONFIG_FILE;
  if (!filename) throw Error('configuration');
  const c = JSON.parse(fs.readFileSync(filename, 'utf8')) as Config;
  if (
    !['production', 'migration', 'experiment', 'fixture', 'update-cache'].includes(c.target) ||
    !scenarios.includes(scenario) ||
    !['desktop', 'mobile4g'].includes(profile) ||
    !['warm', 'cold', 'app-cold-db-active', 'primer', 'prepared-asleep'].includes(options.infra) ||
    !Number.isInteger(runs) ||
    runs < 1 ||
    runs > 50 ||
    !Number.isInteger(c.expectedMarkers) ||
    c.expectedMarkers < 1
  )
    throw Error('options');
  if (
    (scenario.startsWith('touch-') && profile !== 'mobile4g') ||
    process.env.DEBUG ||
    (process.env.PWDEBUG && process.env.PWDEBUG !== '0')
  )
    throw Error('profile or diagnostics');
  const u = new URL(c.origin);
  if (u.origin !== c.origin || u.username || u.password) throw Error('origin');
  assertBrowserScope(c, scenario);
  if (options.pairOffset && (c.target !== 'update-cache' || c.series !== 'update-cache-final' ||
      !Number.isInteger(pairOffset) || pairOffset < 0 || pairOffset + runs > 5))
    throw Error('final pair continuation labels');
  if (preparedAsleep && (c.target !== 'update-cache' || c.series !== 'update-cache-final' ||
      !['landing','direct-map'].includes(scenario) || !Number.isInteger(Number(options.trial)) || Number(options.trial) < 1 ||
      !process.env.PERF_COLD_PROOF_FILE)) throw Error('shared asleep backend episode requires scoped provider proof');
  if (c.publicCriterion && (c.publicCriterion !== 'current-fields-v1' || !c.expectedProperty ||
      !['fixture','update-cache'].includes(c.target) || !['landing','direct-map'].includes(scenario) ||
      (scenario === 'landing' && options.visualCriterion !== 'lcp-paint-v1') || fs.statSync(filename).mode & 0o077))
    throw Error('prepared-public method scope');
  const production = ['fairbankseagle.org', 'www.fairbankseagle.org'].includes(u.hostname);
  if (
    production !== (c.target === 'production') ||
    (production &&
      (c.cookies ||
        c.memberText ||
        ['qr', 'protected', 'pan-map'].includes(scenario) ||
        scenario.endsWith('sign-in') ||
        cold))
  )
    throw Error('production scope');
  if (c.target === 'fixture' ? !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) : u.protocol !== 'https:')
    throw Error('transport');
  if (scenario === 'qr' && (!c.qrPath || !/^\/go\/[^/?#]+$/.test(c.qrPath))) throw Error('QR fixture');
  if (c.target === 'experiment' && (!(c.minCU === 0.25 || c.minCU === 1) || c.maxCU !== 2))
    throw Error('missing experimental capacity profile');
  if (c.target === 'experiment' && !['original', 'deduplicated'].includes(c.projectionVersion || ''))
    throw Error('missing experimental SQL implementation');
  if (appCold && (scenario !== 'sign-in' || c.target !== 'experiment')) throw Error('app-cold scenario');
  if (scenario === 'protected' && (!c.memberText || !c.cookies?.length || fs.statSync(filename).mode & 0o077))
    throw Error('protected fixture');
  if (options.verifyExpiredRefresh && (options.verifyExpiredRefresh !== 'yes' || scenario !== 'protected' || !cold))
    throw Error('expired refresh scenario');
  if (options.visualCriterion && (options.visualCriterion !== 'lcp-paint-v1' || scenario !== 'landing'))
    throw Error('visual criterion');
  if (options.sampleRole && (options.sampleRole !== 'primer' || options.visualCriterion !== 'lcp-paint-v1'))
    throw Error('sample role');
  if (options.infra === 'primer' && (options.sampleRole !== 'primer' || runs !== 1 || cachePair))
    throw Error('primer scenario');
  if (
    cold &&
    (runs !== 1 ||
      cachePair ||
      !Number.isInteger(Number(options.trial)) ||
      Number(options.trial) < 1 ||
      !process.env.PERF_COLD_PROOF_FILE)
  )
    throw Error('cold evidence');
  return c;
}

function coldProof(config: Config) {
  if (!cold && !preparedAsleep) return null;
  const p = JSON.parse(fs.readFileSync(process.env.PERF_COLD_PROOF_FILE!, 'utf8'));
  const measured = Date.parse(p.observedAtUtc);
  if (
    p.target !== config.target ||
    (config.target === 'update-cache' && (p.branchNameVerified !== true ||
      !p.routes?.web?.revision?.startsWith('fairbanks-cache-') ||
      !p.routes?.api?.revision?.startsWith('fairbanks-compat-cache-'))) ||
    (['experiment', 'update-cache'].includes(config.target) && (p.databaseMinCU !== config.minCU || p.databaseMaxCU !== config.maxCU)) ||
    p.trial !== Number(options.trial) ||
    p.appActive !== 0 ||
    p.appIdle !== 0 ||
    p.apiActive !== 0 ||
    p.apiIdle !== 0 ||
    p.databaseIdle !== !appCold ||
    (appCold ? p.servicesAtZero !== true || p.databaseActive !== true : p.coldReady !== true) ||
    p.otherRevisionsDrained !== true ||
    !Number.isFinite(measured) ||
    measured > Date.now() ||
    Date.now() - measured > 120000 ||
    !p.commonZeroUtc ||
    !p.suspendFinishedUtc ||
    !(Date.parse(p.commonZeroUtc) <= measured) ||
    !(Date.parse(p.suspendFinishedUtc) <= measured)
  )
    throw Error('unverified cold state');
  return {
    trial: p.trial,
    observedAtUtc: new Date(measured).toISOString(),
    commonZeroUtc: new Date(p.commonZeroUtc).toISOString(),
    suspendFinishedUtc: new Date(p.suspendFinishedUtc).toISOString(),
    databaseIdle: p.databaseIdle as boolean,
  };
}

async function reading(page: Page) {
  return page.evaluate<Readings>('window.__perfRead()');
}
async function waitMark(page: Page, key: string) {
  const deadline = Date.now() + readyTimeout;
  while (Date.now() < deadline) {
    // The application CSP forbids the inline eval used by Playwright's waitForFunction.
    // Read the page's recorded animation-frame timestamps without relaxing that policy.
    try {
      const r = await page.evaluate<Readings | null>('window.__perfRead?.() ?? null');
      if (r?.marks[key]) return r;
    } catch (error) {
      if (!(error instanceof Error && /execution context was destroyed|cannot find context/i.test(error.message)))
        throw error;
    }
    await wait(30);
  }
  throw Error('readiness timeout');
}
const rounded = (v: number) => Math.round(v);
const mapNav = 'a[href="/map"],a[href^="/map?"],[data-perf-map-link]';
const hero =
  '[data-perf-visual],main [style*="background-image"],main section[class*="hero"] img,main img[fetchpriority="high"]';

function blockedPatterns(c: Config) {
  return blockedHostPatterns(c.target, c.additionalBlockedHosts);
}
function forbiddenDependency(raw: string, patterns: RegExp[]) {
  try {
    const u = new URL(raw);
    if (patterns.some((p) => p.test(u.hostname))) return true;
    const nested = u.pathname === '/_next/image' ? u.searchParams.get('url') : null;
    return !!nested && patterns.some((p) => p.test(new URL(nested, u.origin).hostname));
  } catch {
    return false;
  }
}
async function contextFor(browser: Awaited<ReturnType<typeof chromium.launch>>, config: Config) {
  const mobile = profile === 'mobile4g';
  const globs = blockedPatterns(config);
  const matchers = globs.map(
    (s) =>
      new RegExp(
        '^' +
          s
            .split('*')
            .map((part) => part.replaceAll('.', '\\.'))
            .join('.*') +
          '$',
        'i',
      ),
  );
  const forbiddenTimes: number[] = [];
  const ctx: BrowserContext = await browser.newContext(
    mobile
      ? { ...devices['Pixel 7'], viewport: { width: 393, height: 851 }, acceptDownloads: false }
      : { viewport: { width: 1150, height: 850 }, deviceScaleFactor: 1, acceptDownloads: false },
  );
  ctx.on('request', (r) => {
    if (forbiddenDependency(r.url(), matchers)) forbiddenTimes.push(Date.now());
  });
  if (scenario === 'protected') await ctx.addCookies(config.cookies!);
  if (config.publicCriterion) await ctx.addInitScript({ content: preparedProbeScript(config.expectedProperty!) });
  const settings = {
    expected: config.expectedMarkers,
    member: scenario === 'protected' ? config.memberText : '',
    headline: config.headlineSelector || 'main h1,h1,[data-perf-headline]',
    visual: config.visualSelector || hero,
    nav: config.mapNavSelector || mapNav,
    ...(options.visualCriterion ? { visualCriterion: options.visualCriterion } : {}),
    ...(config.publicCriterion ? { publicCriterion: config.publicCriterion } : {}),
  };
  const feedbackTimes: { t: number; painted: boolean }[] = [];
  if (scenario.endsWith('sign-in')) {
    await ctx.exposeBinding('__perfFeedback', (source, t: number, painted: boolean) => {
      if (
        source.frame === source.page.mainFrame() &&
        new URL(source.frame.url()).origin === config.origin &&
        Number.isFinite(t)
      )
        feedbackTimes.push({ t, painted: painted === true });
    });
    await ctx.addInitScript({
      content: `if (window===window.top && location.origin===${JSON.stringify(config.origin)}) {
      const findStatus=new MutationObserver(() => {
        const status=document.querySelector('#wake-status,[data-perf-wake-feedback]');
        if(!status)return;
        findStatus.disconnect();
        const visible=()=>{
          const r=status.getBoundingClientRect();
          return status.textContent.trim() && status.checkVisibility({visibilityProperty:true,opacityProperty:true})
            && r.height>0 && r.width>0 && r.bottom>0 && r.right>0 && r.top<innerHeight && r.left<innerWidth;
        };
        const sample=()=>requestAnimationFrame(()=>{
          if(!visible())return;
          window.__perfFeedback(performance.timeOrigin+performance.now(),false);
          requestAnimationFrame(()=>{if(visible())window.__perfFeedback(performance.timeOrigin+performance.now(),true);});
        });
        new MutationObserver(sample).observe(status,{childList:true,subtree:true,characterData:true});
        if(status.textContent.trim())sample();
      });
      findStatus.observe(document,{childList:true,subtree:true});
    }`,
    });
  }
  await ctx.addInitScript({
    content:
      'if(window===window.top && location.origin===' +
      JSON.stringify(config.origin) +
      '){window.__perfSettings=' +
      JSON.stringify(settings) +
      ';\n' +
      sampler +
      '}',
  });
  const page = await ctx.newPage(),
    cdp = await ctx.newCDPSession(page);
  const net = new PageNetwork(cdp, ctx);
  if (config.publicCriterion) observePreparedNetwork(ctx,page,config.origin);
  await cdp.send('Network.enable');
  // CDP blocked URL patterns preserve the normal HTTP cache; Playwright route interception disables it.
  if (globs.length)
    await cdp.send('Network.setBlockedURLs', {
      urls: globs.flatMap((h) => ['*://' + h + '/*', '*/_next/image?*' + h + '*']),
    });
  if (mobile) {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: 1600000 / 8,
      uploadThroughput: 750000 / 8,
      connectionType: 'cellular4g',
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  return { ctx, page, net, cdp, feedbackTimes, forbiddenTimes, matchers };
}

async function navigate(page: Page, config: Config, route: string) {
  const r = await page.goto(new URL(route, config.origin).href, { waitUntil: 'commit', timeout: readyTimeout });
  if (!r || new URL(r.url()).origin !== config.origin || r.status() >= 400) throw Error('navigation');
}
function aggregateMarks(readings: Readings, start: number) {
  return Object.fromEntries(
    Object.entries(readings.marks)
      .filter(([, t]) => t >= start)
      .map(([k, t]) => [k, rounded(t - start)]),
  );
}

async function runScenario(instance: Awaited<ReturnType<typeof contextFor>>, c: Config, start: number) {
  const { net, page, cdp, feedbackTimes } = instance;
  let clickAt: number | null = null,
    landing: Record<string, number> | null = null,
    clickRead: Readings | undefined;
  const route = ['direct-map', 'pan-map'].includes(scenario)
    ? '/map'
    : scenario === 'qr'
      ? c.qrPath!
      : scenario === 'protected'
        ? '/org/members'
        : '/';
  await navigate(page, c, route);
  const target = () => new URL(page.url());
  if (scenario === 'qr' && !['/', '/map'].includes(target().pathname)) throw Error('QR route');
  const mapClick = scenario.endsWith('-map') && !['direct-map', 'pan-map'].includes(scenario);
  const qrClick = scenario === 'qr' && target().pathname !== '/map';
  const signin = scenario.endsWith('sign-in');
  if (mapClick || qrClick || signin) {
    const selector = signin
      ? c.signinSelector || 'a[href^="/login"],a[href^="/signin"]'
      : c.mapNavSelector || mapNav;
    const link = page.locator(selector).filter({ visible: true }).first();
    if (/^(focus|hover|touch)-/.test(scenario)) {
      const r = await waitMark(page, 'landing');
      landing = aggregateMarks(r, start);
      if (scenario.startsWith('focus-')) await link.focus();
      else if (scenario.startsWith('hover-')) await link.hover();
      await wait(2000);
    }
    await link.waitFor({ state: 'visible', timeout: readyTimeout });
    const href = await link.getAttribute('href');
    if (!href || new URL(href, page.url()).origin !== c.origin) throw Error('link scope');
    if (!landing) landing = aggregateMarks(await reading(page), start);
    clickAt = Date.now();
    if (scenario.startsWith('touch-')) {
      const box = await link.boundingBox();
      if (!box) throw Error('touch target');
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
      await wait(120);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else if (scenario.startsWith('focus-')) await link.press('Enter');
    else await link.click();
  }
  let read: Readings, end: number;
  if (signin) {
    await page.locator('input[type=email]').first().waitFor({ state: 'visible', timeout: readyTimeout });
    end = Date.now();
    read = await reading(page);
  } else {
    const goal = scenario === 'landing' ? 'landing' : scenario === 'protected' ? 'member' : 'mapReady';
    read = await waitMark(page, goal);
    end = read.marks[goal];
    if (
      (goal === 'mapReady' && target().pathname !== '/map') ||
      (goal === 'member' && target().pathname !== '/org/members')
    )
      throw Error('wrong final route');
  }
  if (clickAt) clickRead = read;
  const navigationResponse = await page.evaluate<number>(
    'performance.timeOrigin+(performance.getEntriesByType("navigation")[0]?.responseStart||0)',
  );
  if (options.visualCriterion && (!read.visualPaint?.supported || !read.visualPaint.matchedPrimary || !read.visualPaint.positiveRenderTime))
    throw Error('primary visual paint not verified');
  if (c.publicCriterion && (!read.publicReadiness || !Object.values(read.publicReadiness).every(Boolean)))
    throw Error('authoritative public readiness not verified');
  const first = net.report(start, end);
  if (navigationResponse >= start && navigationResponse <= end)
    first.documentTtfbMs = rounded(navigationResponse - start);
  let panResponseMs: number | null = null;
  if (scenario === 'pan-map') {
    const container = page.locator('[data-perf-map],.leaflet-container').first();
    const plane = container.locator('[data-perf-pan-plane],.leaflet-map-pane').first();
    const box = await container.boundingBox();
    if (!box) throw Error('missing interaction surface');
    const before = await plane.evaluate((el) => getComputedStyle(el).transform);
    const x = box.x + box.width * 0.42,
      y = box.y + box.height * 0.6;
    const t = Date.now();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 35, y + 8, { steps: 4 });
    try {
      const stop = t + 3000;
      while ((await plane.evaluate((el) => getComputedStyle(el).transform)) === before) {
        if (Date.now() >= stop) throw Error('pan response timeout');
        await wait(10);
      }
      panResponseMs = Date.now() - t;
    } finally {
      await page.mouse.up();
    }
  }
  // Capture a fixed trailing window on every scenario to expose deferred work.
  await wait(Math.max(0, end + 2000 - Date.now()));
  const forbiddenRequests = instance.forbiddenTimes.filter((t) => t >= start && t <= Date.now()).length;
  const forbiddenImageRefs =
    !['experiment', 'update-cache'].includes(c.target)
      ? 0
      : await page.evaluate<number>(`(()=>{
    const rules=${JSON.stringify(instance.matchers.map((r) => r.source))}.map(s=>new RegExp(s,'i'));
    const bad=raw=>{try{const u=new URL(raw,location.href);if(rules.some(r=>r.test(u.hostname)))return true;
      const nested=u.pathname==='/_next/image'?u.searchParams.get('url'):null;return !!nested&&rules.some(r=>r.test(new URL(nested,u.origin).hostname));}
      catch{return false;}};
    return Array.from(document.images).filter(img=>bad(img.currentSrc||img.src)).length;
  })()`);
  const feedbackAfterClick = (painted: boolean) => {
    if (clickAt === null) return null;
    const clickTime = clickAt;
    const record = feedbackTimes.find((f) => f.t >= clickTime && f.t <= end && f.painted === painted);
    return record ? rounded(record.t - clickTime) : null;
  };
  return {
    ready: true,
    ...(c.publicCriterion ? { publicReadiness: read.publicReadiness } : {}),
    ...(options.visualCriterion ? { visualPaint: read.visualPaint } : {}),
    ...(options.verifyExpiredRefresh === 'yes'
      ? { retainedSession: retainedRefresh(c.cookies!, await instance.ctx.cookies(), start, Date.now()) }
      : {}),
    scopeClean: !forbiddenRequests && !forbiddenImageRefs,
    forbiddenRequests,
    forbiddenImageRefs,
    panResponseMs,
    firstRequestUtc: new Date(start).toISOString(),
    readyMs: rounded(end - start),
    milestonesMs: aggregateMarks(read, start),
    landing,
    clickOffsetMs: clickAt === null ? null : clickAt - start,
    wakeFeedbackAfterClickMs: feedbackAfterClick(false),
    wakeFeedbackPaintOpportunityAfterClickMs: feedbackAfterClick(true),
    clickToReadyMs: clickAt === null ? null : rounded(end - clickAt),
    clickMilestonesMs: clickAt && clickRead ? aggregateMarks(clickRead, clickAt) : null,
    markerCount: read.markerCount,
    tileCoverageOf9: read.tileCoverage,
    atReady: first,
    clickNetwork: clickAt ? net.report(clickAt, end) : null,
    throughReadyPlus2s: net.report(start, end + 2000),
  };
}

async function main() {
  const c = configuration(),
    proof = coldProof(c);
  let failed = false;
  const args = ['--disable-breakpad'];
  const denied = blockedPatterns(c);
  if (denied.length) args.push('--host-resolver-rules=' + denied.map((h) => 'MAP ' + h + ' ~NOTFOUND').join(','));
  const browser = await chromium.launch({ headless: true, args });
  try {
    for (let i = 1; i <= runs; i++) {
      const instance = await contextFor(browser, c);
      try {
        for (const cache of cachePair ? ['fresh', 'cached'] : ['fresh']) {
          if (cache === 'cached') {
            await instance.page.goto('about:blank', { waitUntil: 'commit' });
          }
          const base = {
            schema: 1,
            target: c.target,
            ...(c.series ? { series: c.series } : {}),
            ...(c.publicCriterion ? { publicCriterion: c.publicCriterion } : {}),
            ...(c.publicCriterion ? { publicAuthorityObserver: 'native-current-nonce-v1' } : {}),
            ...(['experiment', 'update-cache'].includes(c.target)
              ? { databaseMinCU: c.minCU, databaseMaxCU: c.maxCU, projectionVersion: c.projectionVersion }
              : {}),
            profile,
            scenario,
            infra: options.infra,
            ...(preparedAsleep ? { backendEpisode: 'shared-natural-idle-prepared-reads', independentWakeTrial: false } : {}),
            cache,
            pairIndex: i + pairOffset,
            chromium: browser.version(),
            ...(options.visualCriterion ? { visualCriterion: options.visualCriterion } : {}),
            ...(options.sampleRole ? { sampleRole: options.sampleRole } : {}),
            proof,
          };
          const start = Date.now();
          try {
            const result = await runScenario(instance, c, start);
            console.log(JSON.stringify({ ...base, ...result }));
            if (!result.scopeClean) failed = true;
          } catch (error) {
            const visualPaint = options.visualCriterion
              ? await reading(instance.page).then((r) => r.visualPaint || null).catch(() => null)
              : undefined;
            const message = error instanceof Error ? error.message : '';
            const diagnostic = /unsafe-eval|content security policy/i.test(message) ? 'instrumentation-csp'
              : /timeout/i.test(message) ? 'timeout'
              : /__perfRead/i.test(message) ? 'readiness-instrumentation'
              : message === 'navigation' ? 'navigation-status-or-origin'
              : message === 'wrong final route' ? 'unexpected-route'
              : 'navigation-or-readiness-failed';
            console.log(JSON.stringify({
              ...base,
              firstRequestUtc: new Date(start).toISOString(),
              elapsedMs: Date.now() - start,
              ready: false,
              ...(options.visualCriterion ? { visualPaint } : {}),
              reason: diagnostic,
            }));
            failed = true;
            break;
          }
        }
      } finally {
        if (scenario === 'protected') c.cookies = await instance.ctx.cookies(c.origin);
        await instance.ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (failed) process.exitCode = 1;
}
main().catch(() => {
  process.stderr.write('Benchmark setup or browser execution failed. No private diagnostics were recorded.\n');
  process.exitCode = 1;
});
