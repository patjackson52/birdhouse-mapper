export type PerformanceTarget = 'fixture' | 'production' | 'migration' | 'experiment' | 'update-cache';
export type MeasurementSeries = 'update-cache-baseline' | 'update-cache-final';
export const UPDATE_CACHE_ORIGIN = 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
export const UPDATE_CACHE_BRANCH = 'fairbanks-cache-20261128';

type BrowserScope = {
  target: string; origin: string; series?: string; minCU?: number; maxCU?: number;
  projectionVersion?: string; cookies?: unknown; memberText?: string; qrPath?: string;
  publicCriterion?: string; expectedProperty?: string;
};
export function assertBrowserScope(c: BrowserScope, scenario: string) {
  if (c.series && !['update-cache-baseline', 'update-cache-final'].includes(c.series))
    throw Error('unknown measurement series');
  if (c.origin === UPDATE_CACHE_ORIGIN && c.target !== 'update-cache') throw Error('reserved update-cache origin');
  if (c.target !== 'update-cache') return;
  if (c.origin !== UPDATE_CACHE_ORIGIN || !['update-cache-baseline','update-cache-final'].includes(c.series||''))
    throw Error('update-cache measurement scope');
  if (c.series === 'update-cache-final' && (c.publicCriterion !== 'current-fields-v1' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(c.expectedProperty||'')))
    throw Error('authoritative prepared-public criterion required');
  if (c.series === 'update-cache-baseline' && (c.publicCriterion || c.expectedProperty))
    throw Error('baseline criterion remains frozen');
  if (!['landing', 'direct-map'].includes(scenario) || c.cookies || c.memberText || c.qrPath)
    throw Error('anonymous update-cache measurements only');
  if (c.minCU !== 0.25 || c.maxCU !== 2 || c.projectionVersion !== 'deduplicated')
    throw Error('update-cache baseline configuration');
}

export function blockedHostPatterns(target: PerformanceTarget, additional: string[] = []) {
  const source = target === 'production' ? [] : ['fairbankseagle.org', '*.fairbankseagle.org', '*.supabase.co', '*.vercel.app'];
  const migration = ['fairbanks-eagle-staging.pages.dev', '*.fairbanks-eagle-staging.pages.dev',
    '*fairbanks-compat-staging-*.run.app', '*fairbanks-stage-*.run.app'];
  const priorExperiment = ['fairbanks-eagle-performance.patjackson52.workers.dev',
    '*fairbanks-compat-perf-*.run.app', '*fairbanks-perf-*.run.app'];
  const patterns = [...source, ...(['experiment', 'update-cache'].includes(target) ? migration : []),
    ...(target === 'update-cache' ? priorExperiment : []), ...additional];
  if (patterns.some((p) => !/^[a-z0-9.*-]+$/.test(p))) throw Error('invalid hostname pattern');
  return patterns;
}

type ProviderScope = {
  target: string; project: string; region: string; neonProject: string; neonBranchName?: string;
  web: { service: string; revision: string }; api: { service: string; revision: string };
};
export function assertProviderScope(c: ProviderScope) {
  if (c.target !== 'update-cache') return;
  if (c.project !== 'birdhouse-mapper' || c.region !== 'us-east1' ||
      c.neonProject !== 'cool-butterfly-16015424' || c.neonBranchName !== UPDATE_CACHE_BRANCH ||
      c.web.service !== 'fairbanks-cache' || c.api.service !== 'fairbanks-compat-cache' ||
      !c.web.revision.startsWith('fairbanks-cache-') || !c.api.revision.startsWith('fairbanks-compat-cache-'))
    throw Error('update-cache provider scope');
}

export function assertResolvedUpdateBranch(value: unknown, expectedId: string) {
  let branch = value;
  if (branch && typeof branch === 'object' && 'branch' in branch) branch = branch.branch;
  if (Array.isArray(branch)) branch = branch.length === 1 ? branch[0] : null;
  if (!branch || typeof branch !== 'object' || !('id' in branch) || !('name' in branch) ||
      branch.id !== expectedId || branch.name !== UPDATE_CACHE_BRANCH)
    throw Error('update-cache branch identity');
}
