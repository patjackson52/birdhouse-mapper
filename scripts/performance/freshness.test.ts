import { describe, expect, it } from 'vitest';
import { collectIsolatedTrials, clockOffset, freshnessRows, mapServerClock, summarizeFreshness,
  type ClientObservation, type FreshnessRow, type TrialMetadata, type TrialObservation } from './freshness';
const point = (ms: number) => ({ lowerMs: ms, upperMs: ms });
const meta: TrialMetadata = { target: 'fixture', trial: 1, operation: 'marker-status', condition: 'normal',
  profile: 'desktop', location: 'local', clockMode: 'coordinator-witness' };
function input(ms = 10): TrialObservation {
  const client = (cohort: ClientObservation['cohort']): ClientObservation => ({ cohort,
    ...(cohort === 'fresh' ? { arrivalClass: 'after' as const } : {}), route: 'map', colo: 'SJC',
    started: point(cohort === 'connected' ? -100 : 0.5), visible: point(ms), observedUntil: point(Math.max(ms, 0)),
    outcome: 'visible', unchangedLargeBytes: 0, pushObserved: cohort === 'connected' ? true : null, receiptMatched: true,
    offlineSince: cohort === 'reconnecting' ? point(-10) : null,
    checks: { currentChecked: true, versionMatched: true, bindingMatched: true, fieldsMatched: true, changedMediaDecoded: true, renderConfirmed: true } });
  return { phases: { commitConfirmed: point(0), snapshotReady: point(0.1), pointerPublished: point(0.2) },
    clients: [client('connected'), client('fresh'), client('reconnecting')] };
}
describe('sanitized freshness clock and cohort support', () => {
  it('brackets clock offsets without pretending RTT is zero', () => {
    const offset = clockOffset(1000, 1100, 2000);
    expect(offset).toEqual({ lowerMs: 900, upperMs: 1000 });
    expect(mapServerClock(2050, offset)).toEqual({ lowerMs: 1050, upperMs: 1150 });
    expect(() => clockOffset(2, 1, 3)).toThrow();
  });
  it('does not clamp a client observation that precedes delayed commit confirmation', () => {
    const i = input(10); i.phases.commitConfirmed = point(20);
    expect(freshnessRows(meta, i)[0].commitToVisible).toEqual({ lowerMs: -10, upperMs: -10 });
  });
  it('does not accept a new version label without correct fields and current check', () => {
    const i = input(); i.clients[0].checks.fieldsMatched = false;
    const row = freshnessRows(meta, i)[0];
    expect(row.outcome).toBe('failed'); expect(row.clientVisible).toBeNull();
    expect(row.commitToVisible.upperMs).toBeNull();
  });
  it('requires exactly one observation per cohort and explicit fresh arrival class', () => {
    const i = input(); i.clients[1].arrivalClass = undefined;
    expect(() => freshnessRows(meta, i)).toThrow();
    expect(() => freshnessRows(meta, { ...input(), clients: [input().clients[0]] })).toThrow();
  });
  it('retains recovery in its planned stratum and rejects impossible client observation order', () => {
    const rows = freshnessRows(meta, { ...input(), publicationRecovered: true });
    expect(rows.every((r) => r.condition === 'normal' && r.publicationRecovered)).toBe(true);
    expect(summarizeFreshness(rows)[0].recoveredPublications).toBe(1);
    const i = input(); i.clients[1].started = point(20);
    expect(() => freshnessRows(meta, i)).toThrow();
  });
  it('projects only fixed metadata, booleans and numeric witnesses', () => {
    const i = Object.assign(input(), { secret: 'synthetic-credential', records: ['private-fixture-record'] });
    Object.assign(i.clients[0], { url: 'https://fixture.invalid/private-name', cookie: 'synthetic-cookie' });
    const out = JSON.stringify(freshnessRows(meta, i));
    expect(out).not.toMatch(/synthetic-credential|private-fixture-record|fixture.invalid|private-name|synthetic-cookie/);
    expect(() => freshnessRows({ ...meta, target: 'production' as TrialMetadata['target'] }, input())).toThrow();
  });
  it('collects 100 isolated trials sequentially with three independent cohort rows', async () => {
    let active = false, calls = 0; const rows: FreshnessRow[] = [];
    for await (const row of collectIsolatedTrials({ ...meta, operationCycle: ['marker-status'] }, async (m) => {
      expect(active).toBe(false); active = true; calls++; await Promise.resolve(); active = false; return input(m.trial);
    })) rows.push(row);
    expect(calls).toBe(100); expect(rows).toHaveLength(300);
    const group = summarizeFreshness(rows).find((r) => r.group.includes('|connected|'))!;
    expect(group.commitToVisible?.p50.estimateMs).toBe(50);
    expect(group.commitToVisible?.p95.estimateMs).toBe(95);
    expect(group.commitToVisible?.maximum.estimateMs).toBe(100);
    const fresh = summarizeFreshness(rows).find((r) => r.group.includes('|fresh|'))!;
    expect(fresh.clientStartToVisible?.p95.estimateMs).toBe(94.5);
  });
  it('keeps timeouts in percentile bounds instead of reporting successful-only p95', () => {
    const rows: FreshnessRow[] = [];
    for (let trial = 1; trial <= 100; trial++) {
      const i = input(trial);
      if (trial > 90) for (const c of i.clients) { c.outcome = 'timeout'; c.visible = null; c.observedUntil = point(1000); }
      rows.push(...freshnessRows({ ...meta, trial }, i));
    }
    const group = summarizeFreshness(rows).find((r) => r.group.includes('|connected|'))!;
    expect(group.n).toBe(100); expect(group.visible).toBe(90); expect(group.timeouts).toBe(10);
    expect(group.commitToVisible?.p95).toEqual({ lowerMs: 1000, upperMs: null, estimateMs: null });
    expect(group.commitToVisible?.maximum.upperMs).toBeNull();
  });
  it('never retries an adapter after an unknown write outcome', async () => {
    let calls = 0;
    const run = async () => { for await (const _row of collectIsolatedTrials({ ...meta, count: 3, operationCycle: ['marker-status'] }, async () => {
      calls++; throw Error('synthetic unknown outcome');
    })) { /* no row is invented */ } };
    await expect(run()).rejects.toThrow('Freshness adapter stopped; no automatic write retry.'); expect(calls).toBe(1);
  });
  it('starts an explicitly reconciled sequence at unique edit2 and ends at101 without invoking edit1',async()=>{
    const seen:number[]=[];
    for await(const _row of collectIsolatedTrials({...meta,firstTrial:2,count:100,operationCycle:['marker-name']},async m=>{
      seen.push(m.trial);return input();})) { /* aggregate rows only */ }
    expect(seen).toHaveLength(100);expect(seen[0]).toBe(2);expect(seen.at(-1)).toBe(101);expect(seen).not.toContain(1);
  });
  it('rejects duplicate observations and tampered derived timings', () => {
    const rows = freshnessRows(meta, input());
    expect(() => summarizeFreshness([...rows, rows[0]])).toThrow();
    rows[0].commitToVisible.lowerMs = 0;
    expect(() => summarizeFreshness(rows)).toThrow();
  });
  it('keeps timestamp and exact-request-nonce observer strata distinct',()=>{
    const old=freshnessRows(meta,input()).map(r=>({...r,method:'freshness-interval-v2' as const}));
    const next=freshnessRows({...meta,trial:2},input());
    const groups=summarizeFreshness([...old,...next]);
    expect(groups).toHaveLength(6);expect(groups.every(g=>g.n===1)).toBe(true);
    expect(groups.some(g=>g.group.startsWith('freshness-interval-v2|'))).toBe(true);
    expect(groups.some(g=>g.group.startsWith('freshness-interval-v3|'))).toBe(true);
  });
});
