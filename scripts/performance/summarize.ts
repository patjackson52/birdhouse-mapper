import readline from 'node:readline';

interface Row {
  target: string;
  series?: string;
  databaseMinCU?: number;
  databaseMaxCU?: number;
  projectionVersion?: string;
  visualCriterion?: string;
  sampleRole?: string;
  profile: string;
  scenario: string;
  infra: string;
  cache: string;
  chromium: string;
  ready: boolean;
  scopeClean?: boolean;
  readyMs: number;
  milestonesMs: Record<string, number>;
  clickToReadyMs: number | null;
  atReady: { documentTtfbMs: number | null; transferredBytes: number; requests: number };
  firstRequestUtc: string;
  proof: { trial: number } | null;
}
function describe(values: number[]) {
  const x = values.sort((a, b) => a - b);
  if (!x.length) return null;
  const half = Math.floor(x.length / 2);
  return { n: x.length, median: x.length % 2 ? x[half] : (x[half - 1] + x[half]) / 2, min: x[0], max: x.at(-1) };
}
async function main() {
  const groups = new Map<string, Row[]>();
  const seen = new Set<string>();
  for await (const line of readline.createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as Row,
      parts = [r.target, r.profile, r.scenario, r.infra, r.cache, r.chromium];
    if (r.series) parts.push('series-' + r.series);
    if (r.databaseMinCU !== undefined && r.databaseMaxCU !== undefined)
      parts.push('cu-' + r.databaseMinCU + '-' + r.databaseMaxCU);
    if (r.projectionVersion) parts.push('sql-' + r.projectionVersion);
    if (r.visualCriterion) parts.push('visual-' + r.visualCriterion);
    if (r.sampleRole) parts.push('role-' + r.sampleRole);
    const key = parts.join('|');
    if (!/^[a-zA-Z0-9.|-]+$/.test(key)) throw Error('unknown aggregate labels');
    const rows = groups.get(key) || [];
    rows.push(r);
    groups.set(key, rows);
    if (r.ready) {
      const id = key + '|' + r.firstRequestUtc;
      if (seen.has(id)) throw Error('duplicate input');
      seen.add(id);
    }
  }
  for (const [key, rows] of Array.from(groups)) {
    const ok = rows.filter((r) => r.ready && r.scopeClean !== false);
    const metric = (f: (r: Row) => number | null | undefined) =>
      describe(ok.map(f).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
    const milestones = Object.fromEntries(
      ['headline', 'navigation', 'visual', 'landing', 'map', 'markers', 'tiles', 'mapReady', 'member']
        .map((k) => [k, metric((r) => r.milestonesMs[k])])
        .filter(([, v]) => v),
    );
    console.log(
      JSON.stringify({
        group: key,
        attempts: rows.length,
        failed: rows.length - ok.length,
        readyMs: metric((r) => r.readyMs),
        milestonesMs: milestones,
        documentTtfbMs: metric((r) => r.atReady.documentTtfbMs),
        clickToReadyMs: metric((r) => r.clickToReadyMs),
        bytesAtReady: metric((r) => r.atReady.transferredBytes),
        requestsAtReady: metric((r) => r.atReady.requests),
        individualCold:
          rows[0].infra === 'cold' || rows[0].infra === 'app-cold-db-active'
            ? ok.map((r) => ({
                trial: r.proof?.trial,
                firstRequestUtc: r.firstRequestUtc,
                readyMs: r.readyMs,
                ttfbMs: r.atReady.documentTtfbMs,
                milestonesMs: r.milestonesMs,
              }))
            : undefined,
      }),
    );
  }
}
main().catch(() => {
  process.stderr.write('Could not summarize the aggregate inputs.\n');
  process.exitCode = 1;
});
