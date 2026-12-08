import { expect } from 'vitest';
import type { LngLat } from '../src/index.js';

/** Bern, roughly. All fixtures are built in metres around this point. */
export const CENTER: LngLat = [7.44, 46.95];
const M_LAT = 1 / 111195; // degrees per metre north (sphere used by map-assert)
const M_LNG = M_LAT / Math.cos((CENTER[1] * Math.PI) / 180);

/** Offset in metres east / north of CENTER. */
export const at = (east: number, north: number): LngLat => [CENTER[0] + east * M_LNG, CENTER[1] + north * M_LAT];
export const ring = (pts: [number, number][]): LngLat[] => [...pts, pts[0]!].map(([e, n]) => at(e, n));
export const rect = (e0: number, n0: number, w: number, h: number): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: [ring([[e0, n0], [e0 + w, n0], [e0 + w, n0 + h], [e0, n0 + h]])] });

const parcel = (id: number, e0: number, owner: string, value: number): GeoJSON.Feature => ({ type: 'Feature', id, properties: { owner, value }, geometry: rect(e0, 0, 100, 100) });

export const parcels: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [parcel(1, 0, 'Ada', 100.5), parcel(2, 120, 'Grace', 250), parcel(3, 240, 'Edsger', 75.25)],
};

export const roads: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', id: 'main-st', properties: { name: 'Main St' }, geometry: { type: 'LineString', coordinates: [at(-100, -20), at(170, -20), at(440, -20)] } }],
};

/** One set of assertions; every engine must satisfy it unchanged. */
export function scenarioAssertions(map: unknown): void {
  // view
  expect(map).toHaveCenter(CENTER);
  expect(map).toHaveZoom(15);
  expect(map).toHaveBearing(0);
  expect(map).toHaveInView({ layer: 'parcels' });
  expect(map).not.toHaveInView({ type: 'Point', coordinates: [8.54, 47.37] }); // Zürich
  expect(map).not.toHaveCenter([7.45, 46.95]);

  // layers
  expect(map).toHaveLayer('parcels', { visible: true, kind: 'vector' });
  expect(map).toHaveLayerOrder(['roads', 'parcels']);
  expect(map).not.toHaveLayerOrder(['parcels', 'roads']);
  expect(map).not.toHaveLayer('buildings');

  // features
  expect(map).toHaveFeatureCount(3, { layer: 'parcels' });
  expect(map).toHaveFeatureCount(4);
  expect(map).toHaveFeature(2, { layer: 'parcels', properties: { owner: 'Grace' } });
  expect(map).not.toHaveFeature(2, { layer: 'parcels', properties: { owner: 'Ada' } });
  expect(map).toMatchFeatures(parcels, { layer: 'parcels' });

  // selection
  expect(map).toHaveFeatureSelected(1, 3);
  expect(map).toHaveFeatureSelected(3, { layer: 'parcels' });
  expect(map).toHaveSelection([3, 1], { layer: 'parcels' });
  expect(map).not.toHaveFeatureSelected(2);
  expect(map).not.toHaveSelection([1]);

  // geometry read back from the engine
  expect(map).toEqualGeometry(rect(120, 0, 100, 100), { layer: 'parcels', feature: 2 });
  expect(map).toMatchPolygon(rect(121, 0, 100, 100), { layer: 'parcels', feature: 2 }); // 1 m off: IoU 0.98
  expect(map).not.toMatchPolygon(rect(140, 0, 100, 100), { layer: 'parcels', feature: 2 });
  expect(map).toHaveArea(30_000, { layer: 'parcels' });
  expect(map).toHavePathLength(540, { layer: 'roads' });
  expect(map).toMatchLine(roads, { layer: 'roads', tolerance: 0.01 });
}
