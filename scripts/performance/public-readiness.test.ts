import { describe, expect, it } from 'vitest';
import { parsePublicPointer, parsePublicationReceipt, publicReadiness, revisionAtLeast } from './public-readiness';
const property = '11111111-1111-4111-8111-111111111111';
function pointer() { return parsePublicPointer({ protocol: 1, property, revision: '9007199254740993', manifest: 'a'.repeat(64),
  components: Object.fromEntries(['markers','types','property','settings','branding','geometry','media','redirects'].map((k) => [k,'b'.repeat(64)])),
  binding: { epoch: 3, property, sourceRevision: '12' } }); }
const network = { requestNoStore: true, responseNoStore: true, networkObserved: true, cached: false };
describe('independent prepared-public readiness predicates', () => {
  it('requires actual fields plus matching authoritative version/binding, not a version badge', () => {
    const p = pointer(), applied = { pointer: p, property, headline: 'Synthetic heading' };
    const dom = { verified: 'true', version: p.revision, binding: '3', headline: 'Synthetic heading' };
    expect(publicReadiness(p, applied, dom, { property, headline: 'Synthetic heading' }, 'landing', network).ready).toBe(true);
    expect(publicReadiness(p, applied, { ...dom, headline: 'Cached old heading' }, { property, headline: 'Synthetic heading' }, 'landing', network).ready).toBe(false);
    expect(publicReadiness(p, applied, { ...dom, version: '1' }, { property, headline: 'Synthetic heading' }, 'landing', network).ready).toBe(false);
    expect(publicReadiness(p, applied, { ...dom, binding: '2' }, { property, headline: 'Synthetic heading' }, 'landing', network).ready).toBe(false);
  });
  it('rejects seven old marker titles even when the count and verified badge match', () => {
    const p = pointer(), expected = ['one','two','three','four','five','six','new'];
    const applied = { pointer: p, property, markerNames: expected };
    const dom = { verified: 'true', version: p.revision, binding: '3', markerNames: [...expected.slice(0,6),'old'] };
    expect(publicReadiness(p, applied, dom, { property, markerNames: expected }, 'map', network).ready).toBe(false);
    expect(publicReadiness(p, applied, { ...dom, markerNames: [...expected].reverse() }, { property, markerNames: expected }, 'map', network).ready).toBe(true);
  });
  it('does not mistake stale service-worker/application state for a network-only check', () => {
    const p = pointer(), a = { pointer: p, property, headline: 'Synthetic' }, d = { verified: 'true', version: p.revision, binding: '3', headline: 'Synthetic' };
    for (const patch of [{ networkObserved: false }, { cached: true }, { requestNoStore: false }, { responseNoStore: false }])
      expect(publicReadiness(p,a,d,{property,headline:'Synthetic'},'landing',{...network,...patch}).ready).toBe(false);
  });
  it('validates all eight component families and preserves decimal revisions beyond safe integers', () => {
    expect(revisionAtLeast('9007199254740993','9007199254740992')).toBe(true);
    expect(revisionAtLeast('9007199254740992','9007199254740993')).toBe(false);
    const p = pointer(); delete (p.components as Partial<typeof p.components>).geometry;
    expect(() => parsePublicPointer(p)).toThrow();
  });
  it('parses observational receipt timestamps without manufacturing missing/recovered phase clocks', () => {
    expect(parsePublicationReceipt({state:'published',revision:'12',ready_at:5,published_at:8,serverNow:10,recovered:true})).toEqual({state:'published',revision:'12',readyAt:5,publishedAt:8,serverNow:10,recovered:true});
    expect(parsePublicationReceipt({state:'queued',serverNow:10}).publishedAt).toBeNull();
    expect(parsePublicationReceipt({state:'published',revision:'12',serverNow:10,recovered:true}).publishedAt).toBeNull();
    expect(() => parsePublicationReceipt({state:'published',serverNow:10})).toThrow();
  });
});
