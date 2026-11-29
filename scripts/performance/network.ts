import type { BrowserContext, CDPSession } from '@playwright/test';

type Transfer = {
  componentHash?: string;
  category: string;
  initiator: string;
  start: number;
  end?: number;
  headersAt?: number;
  status?: number;
  transportFailure?: 'canceled' | 'blocked' | 'other';
  optionalPlatformTelemetry?: boolean;
  fromCache?: boolean;
  fromWorker?: boolean;
  compression?: string;
  cachePolicy?: string;
  edgeCache?: string;
  bytes: { at: number; count: number }[];
  transferred?: number;
};
type Totals = {
  count: number;
  bytes: number;
  pending: number;
  cache: number;
  worker: number;
  firstMs: number;
  lastMs: number;
};
function componentHash(raw: string) {
  if (!URL.canParse(raw)) return undefined;
  return /^\/public\/map\/body\/([a-f0-9]{64})\.json$/.exec(new URL(raw).pathname)?.[1];
}

function classify(raw: string, type = '', action = false) {
  if (!raw || !URL.canParse(raw)) return 'unknown';
  const u = new URL(raw),
    p = u.pathname;
  if (action) return 'server-action';
  if (type === 'Document') return 'document';
  if (
    /(^|\.)(openstreetmap\.org|cartocdn\.com|stadiamaps\.com|arcgisonline\.com|opentopomap\.org)$/.test(
      u.hostname,
    ) ||
    /\/(?:tiles?|tile-cache)\/|\/\d+\/\d+\/\d+\.(png|webp|jpg|avif)$/.test(p)
  )
    return 'map-tile';
  if (/\/auth\/v1\//.test(p)) return 'auth';
  if (/\/rest\/v1\/(items|item_types|properties)$/.test(p)) return 'map-data';
  if (/\/rest\/v1\//.test(p)) return 'other-database';
  if (/bootstrap|snapshot/.test(p)) return 'public-bootstrap';
  if (/ready|warm|health/.test(p)) return 'readiness';
  if (type === 'Stylesheet' || /\.css$/.test(p)) return 'css';
  if (type === 'Script' || /\.m?js$/.test(p)) return 'javascript';
  if (type === 'Font') return 'font';
  if (type === 'Image') return 'image';
  return 'other';
}

export class PageNetwork {
  private readonly transfers: Transfer[] = [];
  private readonly active = new Map<string, Transfer>();
  private offset = 0;
  private readonly docs: { started: number; response?: number; status?: number }[] = [];
  private readonly encodings = new Set(['gzip', 'br', 'deflate', 'zstd']);
  private readonly workerTransfers: { category: string; componentHash?: string; start: number; end?: number; responseBytes?: number }[] =
    [];
  constructor(cdp: CDPSession, ctx: BrowserContext) {
    ctx.on('request', (request) => {
      if (!request.serviceWorker()) return;
      const started = Date.now();
      const transfer = {
        category: classify(request.url(), request.resourceType()),
        componentHash: componentHash(request.url()),
        start: started,
        end: undefined as number | undefined,
        responseBytes: undefined as number | undefined,
      };
      this.workerTransfers.push(transfer);
      void request
        .response()
        .then(async (response) => {
          if (!response) return;
          await response.finished();
          const timing = request.timing(),
            sizes = await request.sizes();
          transfer.end = timing.responseEnd >= 0 ? timing.startTime + timing.responseEnd : Date.now();
          transfer.responseBytes = sizes.responseBodySize + sizes.responseHeadersSize;
        })
        .catch(() => {});
    });
    cdp.on('Network.requestWillBeSent', (e) => {
      this.offset = e.wallTime * 1000 - e.timestamp * 1000;
      const start = e.wallTime * 1000;
      const previous = this.active.get(e.requestId);
      if (previous && e.redirectResponse) {
        previous.end = start;
        previous.headersAt = start;
        previous.status = e.redirectResponse.status;
        previous.transferred = e.redirectResponse.encodedDataLength;
        if (previous.category === 'document') {
          const doc = this.docs.findLast((d) => d.started === previous.start);
          if (doc) {
            doc.response = start;
            doc.status = e.redirectResponse.status;
          }
        }
      }
      const initiatorURL = e.initiator.url || e.initiator.stack?.callFrames?.[0]?.url;
      const action = Object.keys(e.request.headers).some((k) => k.toLowerCase() === 'next-action');
      const transfer: Transfer = {
        componentHash: componentHash(e.request.url),
        category: classify(e.request.url, e.type, action),
        optionalPlatformTelemetry:
          URL.canParse(e.request.url) && new URL(e.request.url).pathname === '/_vercel/speed-insights/script.js',
        initiator: initiatorURL ? classify(initiatorURL) : e.initiator.type,
        start,
        bytes: [],
      };
      this.active.set(e.requestId, transfer);
      this.transfers.push(transfer);
      if (e.type === 'Document') this.docs.push({ started: start });
    });
    cdp.on('Network.responseReceived', (e) => {
      const t = this.active.get(e.requestId);
      if (!t) return;
      t.headersAt = this.offset + e.timestamp * 1000;
      t.fromCache ||= e.response.fromDiskCache || e.response.fromPrefetchCache;
      t.fromWorker = e.response.fromServiceWorker;
      t.status = e.response.status;
      const responseHeader = (name: string) =>
        Object.entries(e.response.headers)
          .find(([key]) => key.toLowerCase() === name)?.[1]
          ?.toLowerCase() || '';
      const cc = responseHeader('cache-control');
      t.cachePolicy = cc.includes('no-store')
        ? 'no-store'
        : cc.includes('immutable')
          ? 'immutable'
          : cc.includes('private')
            ? 'private'
            : cc.includes('public')
              ? 'public'
              : 'other';
      const cf = responseHeader('cf-cache-status');
      t.edgeCache = ['hit', 'miss', 'expired', 'stale', 'bypass', 'dynamic', 'revalidated', 'updating'].includes(
        cf,
      )
        ? cf
        : 'unspecified';
      const encoding = responseHeader('content-encoding');
      t.compression = encoding && this.encodings.has(encoding) ? encoding : 'identity-or-unknown';
      if (t.category === 'document') {
        const doc = this.docs.findLast((x) => x.started === t.start);
        if (doc) {
          doc.response = this.offset + e.timestamp * 1000;
          doc.status = e.response.status;
        }
      }
    });
    cdp.on('Network.requestServedFromCache', (e) => {
      const t = this.active.get(e.requestId);
      if (t) t.fromCache = true;
    });
    cdp.on('Network.dataReceived', (e) => {
      const t = this.active.get(e.requestId);
      if (t && e.encodedDataLength)
        t.bytes.push({ at: this.offset + e.timestamp * 1000, count: e.encodedDataLength });
    });
    cdp.on('Network.loadingFinished', (e) => {
      const t = this.active.get(e.requestId);
      if (t) {
        t.end = this.offset + e.timestamp * 1000;
        t.transferred = e.encodedDataLength;
        this.active.delete(e.requestId);
      }
    });
    cdp.on('Network.loadingFailed', (e) => {
      const t = this.active.get(e.requestId);
      if (t) {
        t.end = this.offset + e.timestamp * 1000;
        t.transportFailure = e.canceled ? 'canceled' : e.blockedReason ? 'blocked' : 'other';
      }
      this.active.delete(e.requestId);
    });
  }
  unchangedPublicBytes(hashes: ReadonlySet<string>, start: number, stop: number) {
    // Hashes are kept in memory only. Count actual encoded page-network bytes, excluding
    // a service-worker response envelope so its underlying fetch is not double counted.
    const page = this.transfers.reduce((sum,t) => sum + (t.componentHash && hashes.has(t.componentHash) &&
      t.start >= start && t.start <= stop && !t.fromCache && !t.fromWorker
      ? t.end !== undefined && t.end <= stop && t.transferred !== undefined ? t.transferred
        : t.bytes.reduce((n,b) => n + (b.at <= stop ? b.count : 0),0)
      : 0),0);
    return page + this.workerTransfers.reduce((sum,t) => sum + (t.componentHash && hashes.has(t.componentHash) &&
      t.start >= start && t.start <= stop && t.end !== undefined && t.end <= stop ? t.responseBytes || 0 : 0),0);
  }
  report(start: number, stop: number) {
    const cachePolicies: Record<string, number> = {},
      edgeResponses: Record<string, number> = {};
    const groups: Record<string, Totals> = {},
      dependencies: Record<string, number> = {},
      failuresByCategory: Record<string, number> = {},
      optionalTelemetryFailures: Record<string, number> = {},
      encoded: Record<string, number> = {};
    let requests = 0,
      transferredBytes = 0,
      failures = 0;
    for (const t of this.transfers) {
      if (t.start < start || t.start > stop) continue;
      requests++;
      const done = t.end !== undefined && t.end <= stop;
      const headersReceived = t.headersAt !== undefined && t.headersAt <= stop;
      const bytes =
        done && t.transferred !== undefined
          ? t.transferred
          : t.bytes.reduce((s, b) => s + (b.at <= stop ? b.count : 0), 0);
      transferredBytes += bytes;
      const group = (groups[t.category] ??= {
        count: 0,
        bytes: 0,
        pending: 0,
        cache: 0,
        worker: 0,
        firstMs: Math.round(t.start - start),
        lastMs: 0,
      });
      group.count++;
      group.bytes += bytes;
      group.pending += Number(!done);
      group.cache += Number(headersReceived && !!t.fromCache);
      group.worker += Number(headersReceived && !!t.fromWorker);
      group.lastMs = Math.max(group.lastMs, Math.round(Math.min(t.end ?? stop, stop) - start));
      const dependency = t.initiator + ' → ' + t.category;
      dependencies[dependency] = (dependencies[dependency] || 0) + 1;
      if (headersReceived && t.cachePolicy) {
        const key = t.category + ' ' + t.cachePolicy;
        cachePolicies[key] = (cachePolicies[key] || 0) + 1;
      }
      if (headersReceived && t.edgeCache) {
        const key = t.category + ' ' + t.edgeCache;
        edgeResponses[key] = (edgeResponses[key] || 0) + 1;
      }
      if (headersReceived && t.compression) encoded[t.compression] = (encoded[t.compression] || 0) + 1;
      if (headersReceived && t.status && t.status >= 400) {
        failures++;
        const key = t.category + ' ' + Math.floor(t.status / 100) + 'xx';
        failuresByCategory[key] = (failuresByCategory[key] || 0) + 1;
        if (t.optionalPlatformTelemetry) {
          const code = String(t.status);
          optionalTelemetryFailures[code] = (optionalTelemetryFailures[code] || 0) + 1;
        }
      }
      if (done && t.transportFailure) {
        const key = t.category + ' ' + t.transportFailure;
        failuresByCategory[key] = (failuresByCategory[key] || 0) + 1;
      }
    }
    const docs = this.docs.filter((d) => d.started >= start && d.response !== undefined && d.response <= stop);
    const first = docs[0], last = docs.at(-1);
    const sw = this.workerTransfers.filter((w) => w.start >= start && w.start <= stop);
    const serviceWorker = {
      requests: sw.length,
      completedResponseBytes: sw.reduce(
        (a, w) => a + (w.end !== undefined && w.end <= stop ? w.responseBytes || 0 : 0),
        0,
      ),
    };
    return {
      requests,
      transferredBytes,
      serviceWorker,
      failures,
      failuresByCategory,
      optionalTelemetryFailures,
      documentStatus: last?.status ?? null,
      documentTtfbMs: last?.response !== undefined ? Math.round(last.response - start) : null,
      firstDocumentRequestTtfbMs:
        first?.response !== undefined ? Math.round(first.response - first.started) : null,
      lastDocumentRequestTtfbMs:
        last?.response !== undefined ? Math.round(last.response - last.started) : null,
      groups,
      dependencies,
      encodings: encoded,
      cachePolicies,
      edgeResponses,
    };
  }
}
