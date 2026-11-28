// Protocol metadata is private measurement state. Only evidence booleans may enter retained results.
const families = ['markers', 'types', 'property', 'settings', 'branding', 'geometry', 'media', 'redirects'] as const;
const hash = /^[a-f0-9]{64}$/, id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const version = /^[1-9][0-9]{0,17}$/, sourceVersion = /^(?:0|[1-9][0-9]{0,17})$/;
export type PublishedPointer = {
  protocol: 1; revision: string; property: string; manifest: string;
  components: Record<(typeof families)[number], string>;
  binding: { epoch: number; property: string; sourceRevision: string };
};
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid public protocol metadata');
  return value as Record<string, unknown>;
}
export function parsePublicPointer(value: unknown): PublishedPointer {
  const p = object(value), b = object(p.binding), c = object(p.components);
  if (p.protocol !== 1 || typeof p.revision !== 'string' || !version.test(p.revision) ||
      typeof p.property !== 'string' || !id.test(p.property) || typeof p.manifest !== 'string' || !hash.test(p.manifest) ||
      !Number.isSafeInteger(b.epoch) || (b.epoch as number) < 0 || b.property !== p.property ||
      typeof b.sourceRevision !== 'string' || !sourceVersion.test(b.sourceRevision) || Object.keys(c).length !== 8 ||
      families.some((k) => typeof c[k] !== 'string' || !hash.test(c[k] as string)))
    throw Error('invalid public pointer');
  return { protocol: 1, revision: p.revision, property: p.property, manifest: p.manifest,
    components: Object.fromEntries(families.map((k) => [k, c[k]])) as PublishedPointer['components'],
    binding: { epoch: b.epoch as number, property: p.property, sourceRevision: b.sourceRevision } };
}
export function revisionAtLeast(observed: string, required: string) {
  if (!version.test(observed) || !version.test(required)) throw Error('invalid publication revision');
  return BigInt(observed) >= BigInt(required);
}
export type ExpectedPublicFields = { property: string; headline?: string; markerNames?: string[] };
export type AppliedPublicFields = { pointer: PublishedPointer; property: string; headline?: string; markerNames?: string[] };
export type PublicDomState = { verified: string | null; version: string | null; binding: string | null;
  headline?: string; markerNames?: string[] };
export type CurrentNetworkEvidence = { requestNoStore: boolean; responseNoStore: boolean; networkObserved: boolean; cached: boolean };
const namesEqual = (a?: string[], b?: string[]) => {
  if (!a || !b || a.length !== b.length) return false;
  const expected = [...b].sort();
  return [...a].sort().every((v, i) => v === expected[i]);
};
export function publicReadiness(
  current: PublishedPointer, applied: AppliedPublicFields, dom: PublicDomState,
  expected: ExpectedPublicFields, route: 'landing' | 'map', network: CurrentNetworkEvidence,
) {
  const currentChecked = network.requestNoStore && network.responseNoStore && network.networkObserved && !network.cached;
  const versionMatched = applied.pointer.revision === current.revision && dom.version === current.revision &&
    applied.pointer.manifest === current.manifest && families.every((k) => applied.pointer.components[k] === current.components[k]);
  const bindingMatched = current.property === expected.property && applied.property === expected.property &&
    applied.pointer.property === current.property && applied.pointer.binding.property === current.property &&
    applied.pointer.binding.epoch === current.binding.epoch && applied.pointer.binding.sourceRevision === current.binding.sourceRevision &&
    dom.binding === String(current.binding.epoch);
  const fieldsMatched = route === 'landing'
    ? typeof expected.headline === 'string' && !!expected.headline.trim() &&
      applied.headline?.trim() === expected.headline.trim() && dom.headline?.trim() === expected.headline.trim()
    : namesEqual(applied.markerNames, expected.markerNames) && namesEqual(dom.markerNames, expected.markerNames);
  return { currentChecked, versionMatched, bindingMatched, fieldsMatched,
    ready: dom.verified === 'true' && currentChecked && versionMatched && bindingMatched && fieldsMatched };
}

export type PublicationReceipt = { state: 'queued' | 'published' | 'unknown'; revision: string | null;
  readyAt: number | null; publishedAt: number | null; serverNow: number; recovered: boolean };
export function parsePublicationReceipt(value: unknown): PublicationReceipt {
  const r = object(value);
  if (!['queued', 'published', 'unknown'].includes(String(r.state)) || typeof r.serverNow !== 'number' || !Number.isFinite(r.serverNow))
    throw Error('invalid publication receipt');
  const stamp = (v: unknown) => { if (v == null) return null; if (typeof v !== 'number' || !Number.isFinite(v)) throw Error('invalid publication phase clock'); return v; };
  const rev = r.revision == null ? null : r.revision;
  if (rev !== null && (typeof rev !== 'string' || !version.test(rev))) throw Error('invalid receipt revision');
  if (r.state === 'published' && rev === null) throw Error('published receipt lacks revision');
  return { state: r.state as PublicationReceipt['state'], revision: rev as string | null,
    readyAt: stamp(r.ready_at), publishedAt: stamp(r.published_at), serverNow: r.serverNow, recovered: r.recovered === true };
}
