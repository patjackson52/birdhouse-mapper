// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parsePublicDisplayRows } from '../display-rows';
import { assertPublicView } from '../view';
import { publicStore } from '../store';
import { item, org, property, view } from './fixture';

describe('original-interface public read adapter', () => {
  it('validates presentation types and tenant boundaries before rendering a public generation', () => {
    const valid = view();
    expect(() => assertPublicView(valid, { property, build: valid.build })).not.toThrow();
    for (const mutate of [
      (v: ReturnType<typeof view>) => { v.rows.items[0].org_id = property; },
      (v: ReturnType<typeof view>) => { v.rows.items[0].property_id = org; },
      (v: ReturnType<typeof view>) => { v.knowledge[0].visibility = 'org'; },
      (v: ReturnType<typeof view>) => { v.rows.items[0].latitude = Infinity; },
      (v: ReturnType<typeof view>) => { v.photoUrls = {}; },
      (v: ReturnType<typeof view>) => { Object.assign(v.rows.items[0], { private_note: 'Must not publish' }); },
    ]) {
      const candidate = view(); mutate(candidate);
      expect(() => assertPublicView(candidate, { property, build: valid.build })).toThrow();
    }
    expect(() => assertPublicView(valid, { property, build: 'different-build' })).toThrow();
    expect(() => parsePublicDisplayRows({ ...valid.rows, org_memberships: [] })).toThrow();
  });

  it('matches the original store filters and does not let one component mutate shared public rows', async () => {
    const source = view();
    source.rows.items.push({ ...source.rows.items[0], id: '77777777-7777-4777-8777-777777777777', status: 'removed' });
    const store = publicStore(source);
    expect(await store.getItems(property)).toHaveLength(1);
    expect(await store.getItems(org)).toHaveLength(0);
    const returned = (await store.getItem(item))!;
    returned.name = 'Local mutation'; returned.custom_field_values.public = 'Local mutation';
    expect((await store.getItem(item))!.name).toBe('Public marker 42');
    expect((await store.getItem(item))!.custom_field_values.public).toBe('Visible');
    expect(await store.getPhotos(item)).toHaveLength(1);
    expect(await store.getItemTypes(org)).toHaveLength(1);
    expect(await store.getItemTypes(property)).toHaveLength(0);
  });
});
