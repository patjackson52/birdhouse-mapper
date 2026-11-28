// A single read-only control-plane observation. This program has no application or SQL endpoint.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assertProviderScope, assertResolvedUpdateBranch } from './target-guards';

type Role = 'web' | 'api';
type Target = { service: string; revision: string; ingress?: string };
type Config = {
  target: 'migration' | 'experiment' | 'update-cache';
  project: string;
  region: string;
  web: Target;
  api: Target;
  neonProject: string;
  neonBranch: string;
  neonBranchName?: string;
  expectedMinCU?: number;
  expectedMaxCU?: number;
  sinceUtc: string;
  trial: number;
  firstRequestUtc?: string;
};
type MetricSeries = {
  metricKind: string;
  valueType: string;
  metric: { labels: { state?: string } };
  resource: { labels: { revision_name: string } };
  points: { interval: { endTime: string; startTime?: string }; value: { int64Value: string } }[];
};
type LogEntry = {
  timestamp: string;
  textPayload?: string;
  resource?: { labels?: { service_name?: string } };
  protoPayload?: { methodName?: string; resourceName?: string };
};
const args = {
  encoding: 'utf8' as const,
  timeout: 20000,
  stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'],
};
const roles: Role[] = ['web', 'api'];
const gbinary = process.env.PERF_GCLOUD_BIN || 'gcloud';

async function api<T>(url: URL | string, token: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Error('control-plane read failed');
  return r.json() as Promise<T>;
}
const date = (s: string) => {
  const n = Date.parse(s);
  if (!Number.isFinite(n)) throw Error('invalid timestamp');
  return n;
};
const stamp = (n: number) => (n > 0 ? new Date(n).toISOString() : null);

async function metric(c: Config, t: Target, metric: string, end: string, token: string) {
  const u = new URL(
    'https://monitoring.googleapis.com/v3/projects/' + encodeURIComponent(c.project) + '/timeSeries',
  );
  u.search = new URLSearchParams({
    filter:
      'resource.type="cloud_run_revision" AND resource.labels.location="' +
      c.region +
      '" AND resource.labels.service_name="' +
      t.service +
      '" AND metric.type="run.googleapis.com/' +
      metric +
      '"',
    'interval.startTime': c.sinceUtc,
    'interval.endTime': end,
    pageSize: '10000',
  }).toString();
  const out: MetricSeries[] = [];
  do {
    const p = await api<{ timeSeries?: MetricSeries[]; nextPageToken?: string }>(u, token);
    out.push(...(p.timeSeries || []));
    if (!p.nextPageToken) break;
    u.searchParams.set('pageToken', p.nextPageToken);
  } while (true);
  return out;
}
async function service(c: Config, t: Target, token: string) {
  const s = await api<{
    ingress: string;
    latestReadyRevision: string;
    latestCreatedRevision: string;
    reconciling?: boolean;
    generation: string;
    observedGeneration: string;
    terminalCondition?: { state: string };
    trafficStatuses?: { revision: string; percent: number }[];
  }>(
    'https://run.googleapis.com/v2/projects/' + c.project + '/locations/' + c.region + '/services/' + t.service,
    token,
  );
  return {
    revision: t.revision,
    ingress: s.ingress,
    expectedIngress: t.ingress ? s.ingress === t.ingress : true,
    ready:
      s.terminalCondition?.state === 'CONDITION_SUCCEEDED' &&
      s.generation === s.observedGeneration &&
      !s.reconciling &&
      s.latestReadyRevision?.endsWith('/' + t.revision) &&
      s.latestCreatedRevision?.endsWith('/' + t.revision) &&
      s.trafficStatuses?.length === 1 &&
      s.trafficStatuses[0].revision === t.revision &&
      s.trafficStatuses[0].percent === 100,
  };
}

async function logs(c: Config, token: string, end: string, filter: string) {
  const entries: LogEntry[] = [];
  let pageToken: string | undefined;
  do {
    const p: { entries?: LogEntry[]; nextPageToken?: string } = await api(
      'https://logging.googleapis.com/v2/entries:list',
      token,
      {
        resourceNames: ['projects/' + c.project],
        filter: 'timestamp>="' + c.sinceUtc + '" AND timestamp<="' + end + '" AND ' + filter,
        pageSize: 1000,
        orderBy: 'timestamp asc',
        pageToken,
      },
    );
    entries.push(...(p.entries || []));
    pageToken = p.nextPageToken;
  } while (pageToken);
  return entries;
}
async function database(c: Config) {
  if (c.target === 'update-cache') {
    const branch: unknown = JSON.parse(execFileSync('neonctl', ['branches', 'get', c.neonBranch,
      '--project-id', c.neonProject, '--output', 'json', '--no-analytics'], args));
    assertResolvedUpdateBranch(branch, c.neonBranch);
  }
  let tokens = [process.env.NEON_API_KEY].filter((v): v is string => !!v);
  if (!tokens.length) {
    const cf = path.join(os.homedir(), '.config/neonctl/credentials.json');
    const read = () =>
      JSON.parse(fs.readFileSync(cf, 'utf8')) as { access_token: string; id_token: string; expires_at: number };
    let auth = read();
    if ((auth.expires_at > 1e12 ? auth.expires_at : auth.expires_at * 1000) < Date.now() + 45000) {
      execFileSync(
        'neonctl',
        ['branches', 'get', c.neonBranch, '--project-id', c.neonProject, '--output', 'json', '--no-analytics'],
        args,
      );
      auth = read();
    }
    tokens = [auth.access_token, auth.id_token];
  }
  const base = 'https://console.neon.tech/api/v2/projects/' + encodeURIComponent(c.neonProject);
  type Endpoint = { id: string; branch_id: string; type: string; current_state: string; autoscaling_limit_min_cu: number; autoscaling_limit_max_cu: number };
  let token = '',
    endpoint: Endpoint | undefined;
  for (const candidate of tokens) {
    try {
      const r = await api<{ endpoints: Endpoint[] }>(base + '/endpoints', candidate);
      const selected = r.endpoints.filter((e) => e.branch_id === c.neonBranch && e.type === 'read_write');
      if (selected.length === 1) {
        endpoint = selected[0];
        token = candidate;
        break;
      }
    } catch {}
  }
  if (!endpoint) throw Error('endpoint unavailable');
  type Op = { endpoint_id: string; action: string; status: string; created_at: string; updated_at: string };
  const operations: { action: string; status: string; start: string; finish: string }[] = [];
  const u = new URL(base + '/operations?limit=100');
  do {
    const r = await api<{ operations: Op[]; pagination?: { cursor?: string } }>(u, token);
    for (const o of r.operations)
      if (
        o.endpoint_id === endpoint.id &&
        date(o.updated_at) >= date(c.sinceUtc) &&
        ['start_compute', 'suspend_compute'].includes(o.action)
      )
        operations.push({ action: o.action, status: o.status, start: o.created_at, finish: o.updated_at });
    if (
      !r.pagination?.cursor ||
      !r.operations.length ||
      date(r.operations[r.operations.length - 1].created_at) < date(c.sinceUtc)
    )
      break;
    u.searchParams.set('cursor', r.pagination.cursor);
  } while (true);
  operations.sort((a, b) => date(a.start) - date(b.start));
  if ((c.expectedMinCU !== undefined && endpoint.autoscaling_limit_min_cu !== c.expectedMinCU) ||
      (c.expectedMaxCU !== undefined && endpoint.autoscaling_limit_max_cu !== c.expectedMaxCU))
    throw Error('compute size differs from the trial configuration');
  return { idle: endpoint.current_state === 'idle', active: endpoint.current_state === 'active',
    minCU: endpoint.autoscaling_limit_min_cu, maxCU: endpoint.autoscaling_limit_max_cu, operations };
}

async function main() {
  const c = JSON.parse(fs.readFileSync(process.env.PERF_PROVIDER_FILE!, 'utf8')) as Config;
  if (
    !['migration', 'experiment', 'update-cache'].includes(c.target) ||
    !Number.isInteger(c.trial) ||
    c.trial < 1 ||
    date(c.sinceUtc) >= Date.now()
  )
    throw Error('invalid window');
  assertProviderScope(c);
  for (const name of [
    c.project,
    c.region,
    c.web.service,
    c.api.service,
    c.web.revision,
    c.api.revision,
    c.neonProject,
    c.neonBranch,
  ])
    if (!/^[a-z0-9][a-z0-9-]+$/.test(name)) throw Error('invalid provider identifier');
  const token = execFileSync(gbinary, ['auth', 'print-access-token'], args).trim(),
    end = new Date().toISOString();
  const resource =
    'resource.type="cloud_run_revision" AND resource.labels.location="' +
    c.region +
    '" AND (resource.labels.service_name="' +
    c.web.service +
    '" OR resource.labels.service_name="' +
    c.api.service +
    '")';
  const [neon, system, audit, services] = await Promise.all([
    database(c),
    logs(c, token, end, resource + ' AND log_id("run.googleapis.com/varlog/system")'),
    logs(
      c,
      token,
      end,
      'log_id("cloudaudit.googleapis.com/activity") AND protoPayload.serviceName="run.googleapis.com"',
    ),
    Promise.all(
      roles.map(async (role) => ({
        role,
        route: await service(c, c[role], token),
        gauge: await metric(c, c[role], 'container/instance_count', end, token),
        requests: await metric(c, c[role], 'request_count', end, token),
      })),
    ),
  ]);
  const starts = system
    .filter((x) => /starting new instance/i.test(x.textPayload || ''))
    .map((x) => ({
      at: x.timestamp,
      role: roles.find((r) => c[r].service === x.resource?.labels?.service_name),
      reason: x.textPayload?.includes('AUTOSCALING') ? 'autoscaling' : 'other',
    }));
  const administrative = audit
    .filter((x) =>
      roles.some(
        (r) =>
          x.resource?.labels?.service_name === c[r].service ||
          x.protoPayload?.resourceName?.endsWith('/' + c[r].service),
      ),
    )
    .map((x) => ({ at: x.timestamp, method: x.protoPayload?.methodName?.split('.').at(-1) }));
  let invalidate = date(c.sinceUtc),
    latestRequest = 0,
    firstRequestAfterZero = 0;
  for (const x of starts) invalidate = Math.max(invalidate, date(x.at));
  for (const x of administrative) invalidate = Math.max(invalidate, date(x.at));
  const states = new Map<number, Map<string, number>>(),
    activity = new Set<number>();
  const otherRevisions = new Map<string, { positive: number; zeros: Map<number, Set<string>> }>();
  for (const { role, gauge, requests } of services) {
    for (const s of [...gauge, ...requests]) {
      const isGauge = gauge.includes(s);
      if (s.metricKind !== (isGauge ? 'GAUGE' : 'DELTA') || s.valueType !== 'INT64') throw Error('metric schema');
      for (const p of s.points) {
        if (typeof p.value.int64Value !== 'string' || !/^\d+$/.test(p.value.int64Value))
          throw Error('metric value');
        const n = Number(p.value.int64Value),
          when = date(p.interval.endTime);
        if (!Number.isSafeInteger(n)) throw Error('metric value');
        if (n > 0) invalidate = Math.max(invalidate, when);
        if (!isGauge) {
          if (n > 0) {
            activity.add(when);
            latestRequest = Math.max(latestRequest, when);
          }
          continue;
        }
        const k = s.metric.labels.state;
        if (k !== 'active' && k !== 'idle') throw Error('instance state');
        if (s.resource.labels.revision_name !== c[role].revision) {
          const id = s.resource.labels.revision_name;
          const row = otherRevisions.get(id) || { positive: 0, zeros: new Map<number, Set<string>>() };
          if (n > 0) row.positive = Math.max(row.positive, when);
          else {
            const seen = row.zeros.get(when) || new Set<string>();
            seen.add(k);
            row.zeros.set(when, seen);
          }
          otherRevisions.set(id, row);
          continue;
        }
        const samples = states.get(when) || new Map<string, number>();
        const key = role + k;
        samples.set(key, (samples.get(key) || 0) + n);
        states.set(when, samples);
      }
    }
  }
  const zeroTimes = Array.from(states)
    .filter(([, m]) => m.size === 4 && Array.from(m.values()).every((n) => n === 0))
    .map(([t]) => t)
    .sort((a, b) => a - b);
  const lastZero = zeroTimes.at(-1) || 0;
  const latestGauges: Record<string, { sampleUtc: string; count: number }> = {};
  for (const [time, samples] of Array.from(states)) {
    for (const [state, count] of Array.from(samples)) {
      const prev = latestGauges[state];
      if (!prev || time > date(prev.sampleUtc)) latestGauges[state] = { sampleUtc: new Date(time).toISOString(), count };
    }
  }
  const boundary = c.firstRequestUtc ? date(c.firstRequestUtc) : 0;
  const completedIntervals = Array.from(activity).sort((a, b) => a - b);
  const boundaryBackfill = boundary
    ? {
        lastCommonZeroBeforeRequestUtc: stamp(zeroTimes.filter((t) => t < boundary).at(-1) || 0),
        lastPositiveCompletedIntervalBeforeRequestUtc: stamp(
          completedIntervals.filter((t) => t <= boundary).at(-1) || 0,
        ),
        firstPositiveCompletedIntervalOverlappingOrAfterRequestUtc: stamp(
          completedIntervals.find((t) => t > boundary) || 0,
        ),
      }
    : null;
  if (lastZero) firstRequestAfterZero = Math.min(...Array.from(activity).filter((n) => n > lastZero), Infinity);
  const suspend = neon.operations.findLast((o) => o.action === 'suspend_compute' && o.status === 'finished');
  const noLaterStart =
    suspend && !neon.operations.some((o) => o.action === 'start_compute' && date(o.start) >= date(suspend.finish));
  const otherRevisionsDrained = Array.from(otherRevisions.values()).every(
    (o) => !o.positive || Array.from(o.zeros).some(([time, states]) => time > o.positive && states.size === 2),
  );
  const servicesAtZero =
    otherRevisionsDrained &&
    services.every((s) => s.route.ready && s.route.expectedIngress) &&
    lastZero > invalidate;
  const ready = servicesAtZero && neon.idle && !!noLaterStart;
  const zero = servicesAtZero ? 0 : null;
  console.log(
    JSON.stringify({
      target: c.target,
      ...(c.target === 'update-cache' ? { branchNameVerified: true } : {}),
      trial: c.trial,
      observedAtUtc: new Date().toISOString(),
      queryWindowEndUtc: end,
      appActive: zero,
      appIdle: zero,
      apiActive: zero,
      apiIdle: zero,
      databaseIdle: neon.idle,
      databaseActive: neon.active,
      databaseMinCU: neon.minCU,
      databaseMaxCU: neon.maxCU,
      commonZeroUtc: stamp(lastZero),
      suspendFinishedUtc: suspend?.finish || null,
      coldReady: ready,
      servicesAtZero,
      otherRevisionsDrained,
      matchingZeroSamples: zeroTimes.length,
      latestGauges,
      firstCommonZeroUtc: stamp(zeroTimes[0]),
      lastActivityUtc: stamp(invalidate),
      lastPositiveRequestEndUtc: stamp(latestRequest),
      firstPositiveAfterLastZeroUtc: Number.isFinite(firstRequestAfterZero) ? stamp(firstRequestAfterZero) : null,
      boundaryBackfill,
      firstControlledRequestUtc: c.firstRequestUtc ? new Date(date(c.firstRequestUtc)).toISOString() : null,
      routes: Object.fromEntries(services.map((s) => [s.role, s.route])),
      instanceStarts: starts,
      databaseOperations: neon.operations,
      administrative,
    }),
  );
}
main().catch(() => {
  console.error('Control-plane evidence unavailable. No workload request was sent.');
  process.exitCode = 1;
});
