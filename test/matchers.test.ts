import { describe, expect, test } from 'vitest';
import '../src/vitest.js';
import { checks, mapState, oneOf, registerAdapter, snapshot, type MapAdapter, type MapState } from '../src/index.js';
import { at, CENTER, parcels, rect, roads } from './scenario.js';

const state = (over: Partial<MapState> = {}): MapState =>
  mapState({
    engine: 'test',
    view: { center: CENTER, zoom: 15, bearing: 0, pitch: 0, extent: [7.43, 46.945, 7.45, 46.955] },
    layers: [
      { id: 'basemap', kind: 'tile' },
      { id: 'roads', features: roads.features, selectedIds: [] },
      { id: 'L2', name: 'Parcels', features: parcels.features, selectedIds: [1, '3'], opacity: 0.8 },
    ],
    ...over,
  });

const failure = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('expected the assertion to fail');
};

describe('map state matchers', () => {
  test('view', () => {
    const s = state();
    expect(s).toHaveCenter(at(0.5, 0.5));
    expect(s).toHaveCenter(at(40, 0), { tolerance: 50 });
    expect(s).toHaveZoom(15.2, { tolerance: 0.5 });
    expect(s).toHaveBearing(360);
    expect(s).toHaveExtent([7.43, 46.945, 7.45, 46.955]);
    expect(s).not.toHaveExtent([7.43, 46.945, 7.47, 46.955]);
    expect(s).toHaveExtent([7.43, 46.945, 7.47, 46.955], { minIoU: 0.4 });
    expect(failure(() => expect(s).toHaveCenter(at(40, 0)))).toMatch(/40\.00 m from expected/);
  });

  test('layers by id or name', () => {
    const s = state();
    expect(s).toHaveLayer('Parcels', { opacity: 0.8 });
    expect(s).toHaveLayerOrder(['basemap', 'Parcels']);
    expect(s).toHaveLayerOrder(['basemap', 'roads', 'L2'], { exact: true });
    expect(s).not.toHaveLayerOrder(['basemap', 'L2'], { exact: true });
    expect(failure(() => expect(s).toHaveLayer('buildings'))).toMatch(/Layers: basemap, roads, L2 \("Parcels"\)/);
    expect(failure(() => expect(s).toHaveLayer('Parcels', { visible: false }))).toMatch(/visible is true, expected false/);
  });

  test('selection: subset vs exact, ids compared across number/string', () => {
    const s = state();
    expect(s).toHaveFeatureSelected(1, 3);
    expect(s).toHaveFeatureSelected('1');
    expect(s).toHaveSelection([3, 1]);
    expect(s).toHaveSelection([], { layer: 'roads' });
    expect(s).not.toHaveSelection([1]);
    const msg = failure(() => expect(s).toHaveFeatureSelected(1, 2, 3));
    expect(msg).toMatch(/not selected: \[2\]/);
  });

  test('selection scores give partial credit', () => {
    const r = checks.toHaveSelection(state(), [1, 2]) as { score: number; pass: boolean };
    expect(r.pass).toBe(false);
    expect(r.score).toBeCloseTo(1 / 3, 6); // 1 right, 1 missing, 1 extra
  });

  test('asking for selection from a snapshot that has none is an error, not a silent pass', () => {
    const s = mapState({ layers: [{ id: 'a', features: parcels.features }] });
    expect(() => expect(s).not.toHaveFeatureSelected(1)).toThrow(/carries no selection/);
  });

  test('feature scope', () => {
    const s = state();
    expect(s).toHaveFeatureCount(3, { layer: 'Parcels' });
    expect(s).toMatchPolygon(rect(0, 0, 100, 100), { layer: 'Parcels', feature: 1 });
    expect(s).toMatchPolygon(parcels, { layer: 'Parcels' });
    expect(s).toHaveSimilarShape(rect(5000, 300, 10, 10), { layer: 'Parcels', feature: 3 });
    expect(s).toBeWithin(rect(-10, -10, 400, 200), { layer: 'Parcels' });
    expect(s).toIntersect(rect(50, 50, 10, 10), { layer: 'Parcels' });
    expect(s).not.toIntersect(rect(50, 50, 10, 10), { layer: 'roads' });
    expect(failure(() => expect(s).toMatchPolygon(rect(0, 0, 1, 1), { layer: 'Parcels', feature: 99 }))).toMatch(/no features found in layer "Parcels" with id 99/);
    expect(() => expect(s).toHaveFeatureCount(1, { layer: 'nope' })).toThrow(/no layer "nope"/);
  });
});

describe('geometry matchers on plain GeoJSON', () => {
  test('exact, tolerant and similarity tiers', () => {
    const result = rect(0.3, 0, 100, 100);
    expect(result).not.toEqualGeometry(rect(0, 0, 100, 100));
    expect(result).toEqualGeometry(rect(0, 0, 100, 100), { tolerance: 0.5 });
    expect(result).toMatchPolygon(rect(0, 0, 100, 100));
    expect(rect(30, 0, 100, 100)).not.toMatchPolygon(rect(0, 0, 100, 100));
    expect(rect(30, 0, 100, 100)).toMatchPolygon(rect(0, 0, 100, 100), { minIoU: 0.5 });
    expect(rect(9000, 0, 50, 50)).toHaveSimilarShape(rect(0, 0, 100, 100));
    expect(rect(0, 0, 300, 100)).not.toHaveSimilarShape(rect(0, 0, 100, 100));
  });

  test('messages say what is wrong and by how much', () => {
    const msg = failure(() => expect(rect(50, 0, 100, 100)).toMatchPolygon(rect(0, 0, 100, 100)));
    expect(msg).toMatch(/IoU = 0\.3333 \(below minimum 0\.95\)/);
    expect(msg).toMatch(/50% of the expected area is covered/);
    expect(failure(() => expect(roads).toMatchPolygon(rect(0, 0, 1, 1)))).toMatch(/expected a polygon/);
    expect(failure(() => expect(rect(0, 0, 100, 100)).toHaveArea(12_000))).toMatch(/off by 16\.67%/);
  });

  test('points, lines, measures', () => {
    expect({ type: 'Point', coordinates: at(3, 4) }).toBeNear(at(0, 0), { tolerance: 5.01 });
    expect({ type: 'Point', coordinates: at(3, 4) }).not.toBeNear(at(0, 0), { tolerance: 4.9 });
    expect(roads).toMatchLine({ type: 'LineString', coordinates: [at(-100, -18), at(440, -18)] });
    expect(roads).toHavePathLength(540);
    expect(rect(0, 0, 100, 100)).toHaveArea(10_050, { tolerance: 0.01 });
    expect(rect(0, 0, 100, 100)).toMatchGeometry(rect(1, 0, 100, 100));
  });

  test('oneOf accepts several reference answers', () => {
    const either = oneOf<GeoJSON.Polygon>(rect(0, 0, 100, 100), rect(500, 0, 100, 100));
    expect(rect(500, 0, 100, 100)).toMatchPolygon(either);
    expect(rect(0, 0, 100, 100)).toEqualGeometry(either);
    expect(rect(250, 0, 100, 100)).not.toMatchPolygon(either);
  });

  test('feature collections', () => {
    const shuffled = { ...parcels, features: [...parcels.features].reverse() };
    expect(shuffled).toMatchFeatures(parcels);
    expect({ ...parcels, features: parcels.features.slice(1) }).not.toMatchFeatures(parcels);
    expect({ ...parcels, features: parcels.features.slice(1) }).toMatchFeatures(parcels, { minF1: 0.8 });
  });
});

describe('adapters', () => {
  test('unknown objects are rejected with a helpful message', () => {
    expect(() => snapshot({ foo: 1 })).toThrow(/no adapter recognises/);
  });

  test('a custom, asynchronous, non-rendering adapter', async () => {
    // e.g. a headless GIS whose "map" is a set of named result tables behind an API
    interface Workspace { tables: Record<string, GeoJSON.FeatureCollection>; picked: Record<string, number[]> }
    const adapter: MapAdapter<Workspace> = {
      name: 'workspace',
      canHandle: (t): t is Workspace => typeof t === 'object' && t !== null && 'tables' in t,
      async snapshot(ws) {
        await Promise.resolve();
        return mapState({ engine: 'workspace', layers: Object.entries(ws.tables).map(([id, fc]) => ({ id, features: fc.features, selectedIds: ws.picked[id] ?? [] })) });
      },
    };
    const off = registerAdapter(adapter);
    const ws: Workspace = { tables: { parcels, roads }, picked: { parcels: [2] } };
    await expect(ws).toHaveFeatureSelected(2, { layer: 'parcels' });
    await expect(ws).toHaveFeatureCount(1, { layer: 'roads' });
    await expect(ws).not.toHaveLayer('buildings');
    await expect(expect(ws).toHaveCenter(CENTER)).rejects.toThrow(/no view centre/);
    off();
    expect(() => snapshot(ws)).toThrow(/no adapter/);
  });
});
