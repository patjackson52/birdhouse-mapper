// Adapter-neutral measurement support. No HTTP, SQL, credentials or product phase hooks.
export type TimeRange = { lowerMs: number; upperMs: number };
export type DelayRange = { lowerMs: number; upperMs: number | null };
export const operations = ['marker-name', 'marker-status', 'marker-position', 'landing-text', 'branding', 'settings', 'geometry', 'media', 'delete', 'unpublish', 'visibility'] as const;
export type Operation = (typeof operations)[number];
export type Cohort = 'connected' | 'fresh' | 'reconnecting';
export type TrialMetadata = {
  target: 'fixture' | 'update-cache'; trial: number; operation: Operation;
  condition: 'normal' | 'idle-first' | 'failure-recovery' | 'race';
  profile: 'desktop' | 'mobile4g'; location: 'local' | 'remote';
  clockMode: 'coordinator-witness' | 'calibrated-events';
};
export type PhaseTimes = { commitConfirmed: TimeRange; snapshotReady: TimeRange | null; pointerPublished: TimeRange | null };
export type ClientChecks = { currentChecked: boolean; versionMatched: boolean; bindingMatched: boolean; fieldsMatched: boolean; changedMediaDecoded: boolean; renderConfirmed: boolean };
export type ClientObservation = {
  cohort: Cohort; arrivalClass?: 'before' | 'during' | 'after'; route: 'landing' | 'map'; colo: string;
  started: TimeRange; visible: TimeRange | null; observedUntil: TimeRange;
  outcome: 'visible' | 'timeout' | 'failed'; checks: ClientChecks;
  unchangedLargeBytes: number;
  pushObserved: boolean | null;
  receiptMatched: boolean | null;
  offlineSince: TimeRange | null;
  networkObservedUntil?: TimeRange;
};
export type TrialObservation = { phases: PhaseTimes; clients: ClientObservation[]; publicationRecovered?: boolean };
export type FreshnessRow = TrialMetadata & {
  schema: 1; method: 'freshness-interval-v2' | 'freshness-interval-v3'; cohort: Cohort; arrivalClass: 'before' | 'during' | 'after' | null;
  route: 'landing' | 'map'; colo: string; phases: PhaseTimes; clientStarted: TimeRange;
  clientVisible: TimeRange | null; observedUntil: TimeRange; checks: ClientChecks;
  outcome: 'visible' | 'timeout' | 'failed'; phaseComplete: boolean; unchangedLargeBytes: number;
  publicationRecovered: boolean;
  pushObserved: boolean | null;
  receiptMatched: boolean | null;
  offlineSince: TimeRange | null; offlineDuration: DelayRange | null;
  networkObservedUntil: TimeRange;
  commitToVisible: DelayRange; clientStartToVisible: DelayRange | null;
};
const inSet = (value: string, allowed: readonly string[]) => { if (!allowed.includes(value)) throw Error('unknown freshness label'); };
const finite = (n: number) => { if (typeof n !== 'number' || !Number.isFinite(n)) throw Error('invalid freshness clock'); return n; };
function range(r: TimeRange): TimeRange {
  const lowerMs = finite(r.lowerMs), upperMs = finite(r.upperMs);
  if (lowerMs > upperMs) throw Error('inverted freshness clock');
  return { lowerMs, upperMs };
}
function metadata(m: TrialMetadata): TrialMetadata {
  inSet(m.target, ['fixture', 'update-cache']); inSet(m.operation, operations);
  inSet(m.condition, ['normal', 'idle-first', 'failure-recovery', 'race']);
  inSet(m.profile, ['desktop', 'mobile4g']); inSet(m.location, ['local', 'remote']);
  inSet(m.clockMode, ['coordinator-witness', 'calibrated-events']);
  if (!Number.isInteger(m.trial) || m.trial < 1 || m.trial > 1000) throw Error('invalid freshness trial');
  return { target: m.target, trial: m.trial, operation: m.operation, condition: m.condition,
    profile: m.profile, location: m.location, clockMode: m.clockMode };
}
function checks(c: ClientChecks): ClientChecks {
  const safe = { currentChecked: c.currentChecked, versionMatched: c.versionMatched, bindingMatched: c.bindingMatched, fieldsMatched: c.fieldsMatched,
    changedMediaDecoded: c.changedMediaDecoded, renderConfirmed: c.renderConfirmed };
  if (!Object.values(safe).every((x) => typeof x === 'boolean')) throw Error('invalid freshness evidence');
  return safe;
}
function difference(start: TimeRange, end: TimeRange | null, cutoff: TimeRange): DelayRange {
  return end ? { lowerMs: end.lowerMs - start.upperMs, upperMs: end.upperMs - start.lowerMs }
    : { lowerMs: cutoff.lowerMs - start.upperMs, upperMs: null };
}
// Server stamp must have been generated between this request's send/receive witnesses.
export function clockOffset(sendMs: number, receiveMs: number, serverMs: number): TimeRange {
  finite(sendMs); finite(receiveMs); finite(serverMs);
  if (receiveMs < sendMs) throw Error('invalid clock exchange');
  return { lowerMs: serverMs - receiveMs, upperMs: serverMs - sendMs };
}
export function mapServerClock(serverMs: number, offset: TimeRange): TimeRange {
  finite(serverMs); const r = range(offset);
  return { lowerMs: serverMs - r.upperMs, upperMs: serverMs - r.lowerMs };
}

// Reconstruct every output field: extra adapter fields (records, tokens, URLs) are never spread into evidence.
export function freshnessRows(m: TrialMetadata, input: TrialObservation): FreshnessRow[] {
  const safe = metadata(m);
  if (input.clients.length !== 3 || new Set(input.clients.map((c) => c.cohort)).size !== 3)
    throw Error('one observation for each freshness cohort required');
  const phases = { commitConfirmed: range(input.phases.commitConfirmed),
    snapshotReady: input.phases.snapshotReady ? range(input.phases.snapshotReady) : null,
    pointerPublished: input.phases.pointerPublished ? range(input.phases.pointerPublished) : null };
  if (input.publicationRecovered !== undefined && typeof input.publicationRecovered !== 'boolean')
    throw Error('invalid publication recovery flag');
  return input.clients.map((c) => {
    inSet(c.cohort, ['connected', 'fresh', 'reconnecting']); inSet(c.route, ['landing', 'map']);
    inSet(c.outcome, ['visible', 'timeout', 'failed']);
    if (c.colo !== 'unknown' && !/^[A-Z]{3}$/.test(c.colo)) throw Error('invalid colo label');
    if (c.cohort === 'fresh') inSet(c.arrivalClass || '', ['before', 'during', 'after']);
    else if (c.arrivalClass) throw Error('unexpected arrival classification');
    if (!Number.isSafeInteger(c.unchangedLargeBytes) || c.unchangedLargeBytes < 0) throw Error('invalid unchanged-byte count');
    if (c.cohort === 'connected' ? typeof c.pushObserved !== 'boolean' : c.pushObserved !== null)
      throw Error('invalid push observation');
    if (c.receiptMatched !== null && typeof c.receiptMatched !== 'boolean') throw Error('invalid receipt proof');
    const proof = checks(c.checks), started = range(c.started), until = range(c.observedUntil);
    const networkObservedUntil = c.networkObservedUntil ? range(c.networkObservedUntil) : until;
    if (networkObservedUntil.upperMs < until.lowerMs) throw Error('network window ends before visibility observation');
    const offlineSince = c.offlineSince ? range(c.offlineSince) : null;
    if (c.cohort === 'reconnecting' ? !offlineSince || offlineSince.lowerMs > started.upperMs : offlineSince !== null)
      throw Error('invalid offline interval');
    if (until.upperMs < started.lowerMs) throw Error('observation ends before client starts');
    const visible = c.outcome === 'visible' && Object.values(proof).every(Boolean) &&
      (c.cohort !== 'connected' || c.pushObserved === true) && c.visible ? range(c.visible) : null;
    if (visible && visible.lowerMs > until.upperMs) throw Error('visibility occurs after observation');
    if (visible && visible.upperMs < started.lowerMs) throw Error('visibility precedes client start');
    const outcome = c.outcome === 'visible' && !visible ? 'failed' : c.outcome;
    return { ...safe, schema: 1, method: 'freshness-interval-v3', cohort: c.cohort,
      arrivalClass: c.cohort === 'fresh' ? c.arrivalClass! : null, route: c.route, colo: c.colo,
      phases, clientStarted: started, clientVisible: visible, observedUntil: until, checks: proof, outcome,
      phaseComplete: !!phases.snapshotReady && !!phases.pointerPublished, unchangedLargeBytes: c.unchangedLargeBytes,
      publicationRecovered: input.publicationRecovered === true,
      pushObserved: c.pushObserved,
      receiptMatched: c.receiptMatched,
      offlineSince, offlineDuration: offlineSince ? difference(offlineSince,started,until) : null,
      networkObservedUntil,
      commitToVisible: difference(phases.commitConfirmed, visible, until),
      clientStartToVisible: c.cohort === 'connected' ? null : difference(started, visible, until) };
  });
}

// Each adapter invocation owns exactly one business mutation. A thrown setup/unknown-outcome error stops
// the series; this runner never retries a write. Adapters must return timeout/failure evidence for known
// committed edits and preserve uncertain mutation intent privately for explicit reconciliation.
export async function* collectIsolatedTrials(
  plan: Omit<TrialMetadata, 'trial' | 'operation'> & { count?: number; firstTrial?: number; operationCycle: Operation[] },
  adapter: (trial: TrialMetadata) => Promise<TrialObservation>,
) {
  const count = plan.count ?? 100, first = plan.firstTrial ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 1000 || !Number.isInteger(first) || first < 1 || first + count - 1 > 1000 ||
      !plan.operationCycle.length) throw Error('invalid freshness plan');
  for (let trial = first; trial < first + count; trial++) {
    const m = metadata({ ...plan, trial, operation: plan.operationCycle[(trial - 1) % plan.operationCycle.length] });
    let observation: TrialObservation;
    try { observation = await adapter(m); }
    catch { throw Error('Freshness adapter stopped; no automatic write retry.'); }
    for (const row of freshnessRows(m, observation)) yield row;
  }
}

function describe(values: DelayRange[]) {
  if (!values.length) return null;
  const lower = values.map((v) => finite(v.lowerMs)).sort((a, b) => a - b);
  const upper = values.map((v) => v.upperMs === null ? Infinity : finite(v.upperMs)).sort((a, b) => a - b);
  const midpoint = values.map((v) => v.upperMs === null ? Infinity : (v.lowerMs + v.upperMs) / 2).sort((a, b) => a - b);
  const censored = values.some((v) => v.upperMs === null);
  const q = (p: number) => {
    const i = Math.max(0, Math.ceil(values.length * p) - 1), lo = lower[i], hi = upper[i];
    return { lowerMs: lo, upperMs: Number.isFinite(hi) ? hi : null,
      estimateMs: !censored || lo === hi ? midpoint[i] : null };
  };
  return { n: values.length, method: 'empirical-nearest-rank', p50: q(0.5), p95: q(0.95), maximum: q(1) };
}
export function summarizeFreshness(rows: FreshnessRow[]) {
  const groups = new Map<string, FreshnessRow[]>(), seen = new Set<string>();
  for (const r of rows) {
    metadata(r); inSet(r.cohort, ['connected', 'fresh', 'reconnecting']); inSet(r.route, ['landing', 'map']);
    inSet(r.outcome, ['visible', 'timeout', 'failed']); checks(r.checks);
    if (!['freshness-interval-v2','freshness-interval-v3'].includes(r.method) || r.schema !== 1 || (r.colo !== 'unknown' && !/^[A-Z]{3}$/.test(r.colo))) throw Error('unknown freshness method');
    if (r.cohort === 'fresh') inSet(r.arrivalClass || '', ['before', 'during', 'after']);
    else if (r.arrivalClass !== null) throw Error('unexpected freshness arrival class');
    if (typeof r.phaseComplete !== 'boolean' || typeof r.publicationRecovered !== 'boolean' ||
        !Number.isSafeInteger(r.unchangedLargeBytes) || r.unchangedLargeBytes < 0)
      throw Error('invalid freshness counts');
    const commit = range(r.phases.commitConfirmed), started = range(r.clientStarted), until = range(r.observedUntil);
    if (range(r.networkObservedUntil).upperMs < until.lowerMs) throw Error('invalid network window');
    const visible = r.clientVisible ? range(r.clientVisible) : null;
    const offlineSince = r.offlineSince ? range(r.offlineSince) : null;
    if (r.cohort === 'reconnecting') {
      if (!offlineSince || offlineSince.lowerMs > started.upperMs) throw Error('invalid reconnect outage');
      const outage = difference(offlineSince,started,until);
      if (!r.offlineDuration || outage.lowerMs !== r.offlineDuration.lowerMs || outage.upperMs !== r.offlineDuration.upperMs)
        throw Error('offline interval disagrees with witnesses');
    } else if (offlineSince !== null || r.offlineDuration !== null) throw Error('unexpected offline interval');
    if (until.upperMs < started.lowerMs || (visible && (visible.lowerMs > until.upperMs || visible.upperMs < started.lowerMs)))
      throw Error('invalid client observation order');
    if (r.phases.snapshotReady) range(r.phases.snapshotReady);
    if (r.phases.pointerPublished) range(r.phases.pointerPublished);
    if (r.outcome === 'visible' && (!visible || !Object.values(r.checks).every(Boolean))) throw Error('unverified visible state');
    if (r.outcome !== 'visible' && visible) throw Error('unexpected successful visibility clock');
    if (r.phaseComplete !== (!!r.phases.snapshotReady && !!r.phases.pointerPublished)) throw Error('incorrect phase completeness');
    if (r.cohort === 'connected' ? typeof r.pushObserved !== 'boolean' || r.outcome === 'visible' && !r.pushObserved : r.pushObserved !== null)
      throw Error('invalid push proof');
    if (r.receiptMatched !== null && typeof r.receiptMatched !== 'boolean') throw Error('invalid receipt proof');
    const expected = difference(commit, visible, until);
    if (expected.lowerMs !== r.commitToVisible.lowerMs || expected.upperMs !== r.commitToVisible.upperMs)
      throw Error('freshness duration disagrees with witnesses');
    if (r.cohort === 'connected') {
      if (r.clientStartToVisible !== null) throw Error('unexpected connected arrival metric');
    } else {
      const wait = difference(started, visible, until);
      if (!r.clientStartToVisible || wait.lowerMs !== r.clientStartToVisible.lowerMs || wait.upperMs !== r.clientStartToVisible.upperMs)
        throw Error('freshness wait disagrees with witnesses');
    }
    const key = [r.method,r.target, r.condition, r.cohort, r.arrivalClass || 'none', r.route, r.profile, r.location, r.colo, r.clockMode].join('|');
    const id = key + '|' + r.trial;
    if (seen.has(id)) throw Error('duplicate freshness observation'); seen.add(id);
    const group = groups.get(key) || []; group.push(r); groups.set(key, group);
  }
  return Array.from(groups, ([group, data]) => ({ group, n: data.length,
    visible: data.filter((r) => r.outcome === 'visible').length,
    timeouts: data.filter((r) => r.outcome === 'timeout').length,
    failures: data.filter((r) => r.outcome === 'failed').length,
    incompletePhases: data.filter((r) => !r.phaseComplete).length,
    recoveredPublications: data.filter((r) => r.publicationRecovered).length,
    pushObserved: data.filter((r) => r.pushObserved === true).length,
    receiptMismatches: data.filter((r) => r.receiptMatched === false).length,
    receiptUnknown: data.filter((r) => r.receiptMatched === null).length,
    operationCounts: Object.fromEntries(operations.map((op) => [op, data.filter((r) => r.operation === op).length]).filter(([, n]) => n)),
    unchangedLargeBytes: data.reduce((n, r) => n + r.unchangedLargeBytes, 0),
    commitToVisible: describe(data.map((r) => r.commitToVisible)),
    clientStartToVisible: describe(data.flatMap((r) => r.clientStartToVisible ? [r.clientStartToVisible] : [])),
    offlineDuration: describe(data.flatMap((r) => r.offlineDuration ? [r.offlineDuration] : [])),
  }));
}
