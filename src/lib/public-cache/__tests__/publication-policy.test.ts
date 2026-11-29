// @vitest-environment node
import { expect, it, vi } from 'vitest';
vi.mock('@/lib/config/server', () => ({ readConfigForPublicCapture: vi.fn() }));
vi.mock('next/headers', () => ({ headers: () => new Headers() }));
import { applyPublicPolicy } from '../publisher';
import { view } from './fixture';

it('removes denied detail and map data before HTML/Flight serialization', () => {
  const source = view(); source.rows.items[0].description = 'Restricted description';
  applyPublicPolicy(source, { canViewMap: true, canViewDetails: false, visibleFieldKeys: null });
  expect(source.rows.items.length).toBe(1); expect(source.canViewDetails).toBe(false);
  expect(JSON.stringify(source)).not.toContain('Restricted description');
  expect(source.rows.photos).toEqual([]); expect(source.rows.item_updates).toEqual([]); expect(source.maintenance).toEqual({});
  applyPublicPolicy(source, { canViewMap: false, canViewDetails: false, visibleFieldKeys: null });
  expect(source.rows.items).toEqual([]); expect(source.geometry).toEqual({ layers: [], assignments: [], body: null });
});

it('never serializes values absent from the explicit visible-field list', () => {
  const source = view(); source.rows.items[0].description = 'Restricted description'; source.rows.items[0].name = 'Restricted name';
  applyPublicPolicy(source, { canViewMap: true, canViewDetails: true, visibleFieldKeys: ['status'] });
  expect(source.rows.items[0].name).toBe('Item'); expect(source.rows.items[0].description).toBe(null);
  expect(source.rows.items[0].custom_field_values).toEqual({});
  expect(JSON.stringify(source)).not.toMatch(/Restricted name|Restricted description|public-fixture\/photo.jpg|Visible/);
  expect(source.rows.photos).toEqual([]); expect(source.maintenance).toEqual({});
});
