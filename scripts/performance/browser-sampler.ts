// Compiled as an isolated browser script by measure.ts. All DOM values stay in Chromium.
(() => {
  type Marker =
    | 'headline'
    | 'navigation'
    | 'visual'
    | 'landing'
    | 'map'
    | 'markers'
    | 'tiles'
    | 'mapReady'
    | 'publicCurrent'
    | 'member';
  type Clock = Partial<Record<Marker, number>>;
  type VisualPaint = { supported: boolean; matchedPrimary: boolean; positiveRenderTime: boolean };
  type PublicReadiness = { currentChecked: boolean; versionMatched: boolean; bindingMatched: boolean; fieldsMatched: boolean; renderConfirmed: boolean };
  type Settings = { expected: number; member: string; headline: string; visual: string; nav: string; visualCriterion?: string; publicCriterion?: string };
  const w = window as unknown as Window & {
    __perfSettings: Settings;
    __perfRead: () => { marks: Clock; markerCount: number; tileCoverage: number; path: string; visualPaint?: VisualPaint; publicReadiness?: PublicReadiness };
    __perfReset: () => void;
    __perfPrepared?: { read: () => { ready: boolean; checks: PublicReadiness } };
  };
  const settings = w.__perfSettings;
  let marks: Clock = {};
  let markerCount = 0;
  let tileCoverage = 0;
  let generation = 0;
  const requirePaint = settings.visualCriterion === 'lcp-paint-v1';
  const painted: { element: Element | null; url: string; renderTime: number }[] = [];
  let paintSupported = false;
  if (requirePaint) {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const e = entry as PerformanceEntry & { element?: Element | null; url?: string; renderTime?: number };
          if (e.element && typeof e.url === 'string' && e.url && typeof e.renderTime === 'number' && Number.isFinite(e.renderTime) && e.renderTime > 0)
            painted.push({ element: e.element, url: e.url, renderTime: e.renderTime });
        }
      });
      observer.observe({ type: 'largest-contentful-paint', buffered: true });
      paintSupported = true;
    } catch {}
  }
  const mark = (name: Marker) => {
    marks[name] ??= performance.timeOrigin + performance.now();
  };
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.bottom > 0 &&
      r.right > 0 &&
      r.top < innerHeight &&
      r.left < innerWidth &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  const first = (selector: string) => Array.from(document.querySelectorAll(selector)).find(visible);
  const decodes = new WeakMap<HTMLImageElement, { src: string; done: boolean }>();
  const decodedImage = (img: HTMLImageElement) => {
    if (!img.complete || !img.naturalWidth) return false;
    const previous = decodes.get(img);
    if (previous?.src === img.currentSrc) return previous.done;
    const entry = { src: img.currentSrc, done: false };
    decodes.set(img, entry);
    void img.decode().then(
      () => {
        entry.done = true;
      },
      () => {},
    );
    return false;
  };
  const decodedVisual = (el: Element) => {
    if (el instanceof HTMLImageElement) return decodedImage(el);
    const bg = getComputedStyle(el).backgroundImage;
    const images = Array.from(bg.matchAll(/url\(["']?(.+?)["']?\)/g));
    if (images.length)
      return images.every((m) =>
        performance
          .getEntriesByName(new URL(m[1], document.baseURI).href)
          .some((e) => (e as PerformanceResourceTiming).responseEnd > 0),
      );
    return el.tagName.toLowerCase() === 'svg' || bg.includes('gradient(');
  };
  const paintedVisual = (el: Element) => {
    const sources = el instanceof HTMLImageElement
      ? [el.currentSrc]
      : Array.from(getComputedStyle(el).backgroundImage.matchAll(/url\(["']?(.+?)["']?\)/g), (m) => new URL(m[1], document.baseURI).href);
    // Element AND image URL must match. Text LCP, other pictures and loadTime are not substitutes.
    const entry = painted.find((e) => e.element === el && sources.includes(e.url));
    return entry ? performance.timeOrigin + entry.renderTime : null;
  };
  const mapSelector = '[data-perf-map],.leaflet-container';
  const frame = (token: number) => {
    if (token !== generation) return;
    const prepared = settings.publicCriterion ? w.__perfPrepared?.read() : undefined;
    const publicReady = !settings.publicCriterion || prepared?.ready === true;
    if (settings.publicCriterion && publicReady) mark('publicCurrent');
    if (!marks.landing && !marks.mapReady && location.pathname === '/') {
      if (!marks.headline && first(settings.headline)?.textContent?.trim()) mark('headline');
      if (!marks.navigation && first(settings.nav)) mark('navigation');
      if (!marks.visual || (settings.publicCriterion && requirePaint)) {
        const visuals = Array.from(document.querySelectorAll(settings.visual)).filter(visible);
        if (requirePaint) {
          const times = visuals.map(paintedVisual).filter((v): v is number => v !== null);
          if (times.length) marks.visual = Math.min(...times);
          else if (settings.publicCriterion) delete marks.visual;
        } else if (visuals.some(decodedVisual)) mark('visual');
      }
      if (marks.headline && marks.navigation && marks.visual && publicReady) {
        // LCP delivery is asynchronous; use the actual reported paint, not observer-delivery time.
        if (requirePaint && !settings.publicCriterion) marks.landing = Math.max(marks.headline, marks.navigation, marks.visual);
        else mark('landing');
      }
    }
    const map = document.querySelector(mapSelector);
    if (location.pathname === '/map' && map && visible(map) && !marks.mapReady) {
      mark('map');
      const markers = map.querySelectorAll('[data-perf-marker],.leaflet-marker-icon');
      markerCount = markers.length;
      if (markerCount === settings.expected) mark('markers');
      const r = map.getBoundingClientRect();
      const left = Math.max(0, r.left),
        top = Math.max(0, r.top);
      const width = Math.min(innerWidth, r.right) - left,
        height = Math.min(innerHeight, r.bottom) - top;
      const tiles = Array.from(
        map.querySelectorAll<HTMLImageElement>('img[data-perf-tile],img.leaflet-tile-loaded'),
      )
        .filter((el) => visible(el) && decodedImage(el))
        .map((el) => el.getBoundingClientRect());
      tileCoverage = 0;
      for (const x of [1 / 6, 1 / 2, 5 / 6])
        for (const y of [1 / 6, 1 / 2, 5 / 6]) {
          const px = left + width * x,
            py = top + height * y;
          if (tiles.some((t) => px >= t.left && px < t.right && py >= t.top && py < t.bottom)) tileCoverage++;
        }
      if (tileCoverage >= 6) mark('tiles');
      const interactive = map.querySelector(
        '.leaflet-interactive,a[data-perf-marker][href],[data-perf-marker] a[href],[data-perf-marker][tabindex],[data-perf-marker] button,button[data-perf-marker]',
      );
      if (markerCount === settings.expected && tileCoverage >= 6 && interactive && publicReady) mark('mapReady');
    }
    if (settings.member && !marks.member && location.pathname === '/org/members') {
      const memberRow = Array.from(document.querySelectorAll('table tbody tr,[data-perf-member-row]')).find(
        (row) =>
          row.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
          row.getClientRects().length > 0 &&
          Array.from(row.querySelectorAll('td,span,p,div')).some(
            (cell) => !cell.childElementCount && cell.textContent?.trim() === settings.member,
          ),
      );
      if (memberRow) mark('member');
    }
    if (!marks.mapReady && !marks.member) requestAnimationFrame(() => frame(token));
  };
  w.__perfReset = () => {
    generation++;
    marks = {};
    markerCount = 0;
    tileCoverage = 0;
    painted.length = 0;
    requestAnimationFrame(() => frame(generation));
  };
  w.__perfRead = () => ({ marks: { ...marks }, markerCount, tileCoverage, path: location.pathname,
    ...(settings.publicCriterion ? { publicReadiness: (()=>{const c=w.__perfPrepared?.read().checks;
      return { currentChecked:c?.currentChecked===true,versionMatched:c?.versionMatched===true,bindingMatched:c?.bindingMatched===true,
        fieldsMatched:c?.fieldsMatched===true,renderConfirmed:c?.renderConfirmed===true };})() } : {}),
    ...(requirePaint ? { visualPaint: { supported: paintSupported, matchedPrimary: !!marks.visual, positiveRenderTime: !!marks.visual } } : {}) });
  w.__perfReset();
})();
