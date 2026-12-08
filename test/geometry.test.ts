import { describe, expect, test } from 'vitest';
import {
  area, centroid, chamfer, equalGeometry, frechet, hausdorff, haversine, iou, length, matchFeatures, matchLine, matchPolygon,
  overlap, shapeSimilarity, within, intersects,
} from '../src/index.js';
import { at, rect, ring } from './scenario.js';

const poly = (pts: [number, number][]): GeoJSON.Polygon => ({ type: 'Polygon', coordinates: [ring(pts)] });
const line = (pts: [number, number][]): GeoJSON.LineString => ({ type: 'LineString', coordinates: pts.map(([e, n]) => at(e, n)) });
const rotate = (pts: [number, number][], deg: number): [number, number][] => {
  const r = (deg * Math.PI) / 180;
  return pts.map(([x, y]) => [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)]);
};
const SQ: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]];
const LSHAPE: [number, number][] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];

describe('measures', () => {
  test('area, length and centroid are in ground units', () => {
    expect(area(rect(0, 0, 100, 100))).toBeCloseTo(10_000, 0);
    expect(length(line([[0, 0], [300, 400]]))).toBeCloseTo(500, 1);
    expect(haversine(centroid(rect(0, 0, 100, 100)), at(50, 50))).toBeLessThan(0.01);
  });

  test('holes are subtracted', () => {
    const donut: GeoJSON.Polygon = { type: 'Polygon', coordinates: [ring(SQ), ring([[25, 25], [75, 25], [75, 75], [25, 75]])] };
    expect(area(donut)).toBeCloseTo(7_500, 0);
  });

  test('one degree square at the equator matches the spherical value', () => {
    const sq: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] };
    // R² · Δλ · (sin φ2 − sin φ1)
    const exact = 6371008.8 ** 2 * (Math.PI / 180) * Math.sin(Math.PI / 180);
    // the edges here are straight in the projection rather than parallels, hence 0.1%
    expect(Math.abs(area(sq) - exact) / exact).toBeLessThan(1e-3);
  });
});

describe('equalGeometry', () => {
  test('ignores winding, start vertex and closing point', () => {
    const a = poly(SQ);
    const b = poly([[100, 100], [100, 0], [0, 0], [0, 100]]);
    expect(equalGeometry(a, b).pass).toBe(true);
    expect(equalGeometry(a, b, { strict: true }).pass).toBe(false);
  });

  test('Polygon equals a one-part MultiPolygon, features equal geometries', () => {
    const p = poly(SQ);
    const mp: GeoJSON.MultiPolygon = { type: 'MultiPolygon', coordinates: [p.coordinates] };
    expect(equalGeometry({ type: 'Feature', properties: {}, geometry: mp }, p).pass).toBe(true);
  });

  test('tolerance is in metres', () => {
    const a = poly(SQ);
    const b = poly([[0.4, 0], [100, 0], [100, 100], [0, 100]]);
    expect(equalGeometry(a, b).pass).toBe(false);
    expect(equalGeometry(a, b, { tolerance: 0.5 }).pass).toBe(true);
    expect(equalGeometry(a, b, { tolerance: 0.3 }).pass).toBe(false);
  });

  test('explains same shape with different vertices', () => {
    const dense = poly([[0, 0], [50, 0], [100, 0], [100, 100], [0, 100]]);
    const r = equalGeometry(dense, poly(SQ));
    expect(r.pass).toBe(false);
    expect(r.message).toMatch(/vertices differ/);
    expect(matchPolygon(dense, poly(SQ)).pass).toBe(true);
  });

  test('reversed lines are equal unless strict', () => {
    const a = line([[0, 0], [10, 0], [10, 10]]);
    const b = line([[10, 10], [10, 0], [0, 0]]);
    expect(equalGeometry(a, b).pass).toBe(true);
    expect(equalGeometry(a, b, { strict: true }).pass).toBe(false);
  });
});

describe('polygon overlap', () => {
  test('IoU of shifted squares', () => {
    expect(iou(rect(0, 0, 100, 100), rect(50, 0, 100, 100))).toBeCloseTo(1 / 3, 3);
    expect(iou(rect(0, 0, 100, 100), rect(500, 0, 100, 100))).toBe(0);
    expect(iou(rect(0, 0, 100, 100), rect(0, 0, 100, 100))).toBeCloseTo(1, 9);
  });

  test('reports over- and under-coverage', () => {
    const o = overlap(rect(0, 0, 200, 100), rect(0, 0, 100, 100));
    expect(o.recall).toBeCloseTo(1, 4);
    expect(o.precision).toBeCloseTo(0.5, 4);
  });

  test('a collection is compared as its union, overlaps counted once', () => {
    const parts = [rect(0, 0, 60, 100), rect(40, 0, 60, 100)].map((geometry) => ({ type: 'Feature' as const, properties: {}, geometry }));
    expect(iou(parts, rect(0, 0, 100, 100))).toBeCloseTo(1, 4);
  });

  test('survives sub-millimetre noise on coincident edges', () => {
    let seed = 7;
    const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
    for (const noise of [1e-9, 1e-6, 1e-4, 1e-3]) {
      for (let i = 0; i < 40; i++) {
        const noisy = poly(SQ.map(([x, y]) => [x + rnd() * noise, y + rnd() * noise] as [number, number]));
        const o = overlap(noisy, poly(SQ));
        expect(o.iou).toBeGreaterThan(0.9999);
        expect(o.approximate).toBeUndefined();
      }
    }
  });

  test('is unaffected by the antimeridian', () => {
    const a: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[179.9, 0], [-179.9, 0], [-179.9, 0.2], [179.9, 0.2], [179.9, 0]]] };
    const b: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[179.9, 0], [180.1, 0], [180.1, 0.2], [179.9, 0.2], [179.9, 0]]] };
    expect(iou(a, b)).toBeCloseTo(1, 6);
  });
});

describe('distances', () => {
  test('Hausdorff does not depend on vertex density', () => {
    const sparse = line([[0, 0], [1000, 0]]);
    const dense = line([[0, 3], [250, 3], [500, 3], [750, 3], [1000, 3]]);
    expect(hausdorff(sparse, dense)).toBeCloseTo(3, 1);
  });

  test('Hausdorff is driven by the worst spot, chamfer by the typical one', () => {
    const straight = line([[0, 0], [1000, 0]]);
    const spike = line([[0, 0], [495, 0], [500, 50], [505, 0], [1000, 0]]);
    expect(hausdorff(straight, spike)).toBeCloseTo(50, 0);
    expect(chamfer(straight, spike)).toBeLessThan(2);
  });

  test('Fréchet notices order, Hausdorff does not', () => {
    const out = line([[0, 0], [100, 0]]);
    const outAndBack = line([[0, 0], [100, 0], [0, 0], [100, 0]]);
    expect(hausdorff(out, outAndBack)).toBeLessThan(0.5);
    expect(frechet(out, outAndBack)).toBeGreaterThan(30);
    expect(matchLine(outAndBack, out).pass).toBe(true);
    expect(matchLine(outAndBack, out, { metric: 'frechet' }).pass).toBe(false);
  });

  test('line direction matters only when asked', () => {
    const a = line([[0, 0], [100, 0]]);
    const b = line([[100, 0], [0, 0]]);
    expect(frechet(a, b)).toBeLessThan(0.01);
    expect(frechet(a, b, { ignoreDirection: false })).toBeCloseTo(100, 0);
  });
});

describe('containment', () => {
  test('within, with a tolerance for shared edges', () => {
    expect(within(rect(10, 10, 50, 50), rect(0, 0, 100, 100)).pass).toBe(true);
    const r = within(rect(60, 10, 50, 50), rect(0, 0, 100, 100));
    expect(r.pass).toBe(false);
    expect(r.value).toBeCloseTo(10, 0);
    expect(within(rect(60, 10, 50, 50), rect(0, 0, 100, 100), { tolerance: 11 }).pass).toBe(true);
    expect(within(rect(0, 0, 100, 100), rect(0, 0, 100, 100)).pass).toBe(true);
  });

  test('intersects across geometry types', () => {
    expect(intersects(line([[-10, 50], [110, 50]]), rect(0, 0, 100, 100))).toBe(true);
    expect(intersects({ type: 'Point', coordinates: at(50, 50) }, rect(0, 0, 100, 100))).toBe(true);
    expect(intersects(rect(200, 0, 10, 10), rect(0, 0, 100, 100))).toBe(false);
    expect(intersects(line([[0, 0], [10, 10]]), line([[0, 10], [10, 0]]))).toBe(true);
  });
});

describe('Fourier shape similarity', () => {
  const sim = (a: [number, number][], b: [number, number][]): number => shapeSimilarity(poly(a), poly(b)).similarity;

  test('is invariant to position, size, rotation, start vertex, winding and vertex density', () => {
    const moved = rotate(LSHAPE, 77).map(([x, y]) => [x * 3 + 5000, y * 3 - 2000] as [number, number]);
    const r = shapeSimilarity(poly(moved), poly(LSHAPE));
    expect(r.similarity).toBeGreaterThan(0.999);
    expect(r.rotation).toBeCloseTo(77, 0);
    expect(r.scale).toBeCloseTo(3, 2);
    expect(sim([...LSHAPE.slice(3), ...LSHAPE.slice(0, 3)].reverse(), LSHAPE)).toBeGreaterThan(0.999);
    expect(sim([[0, 0], [50, 0], [100, 0], [100, 20], [100, 40], [40, 40], [40, 100], [0, 100]], LSHAPE)).toBeGreaterThan(0.999);
  });

  test('works far from the fixture origin', () => {
    const far: GeoJSON.Polygon = { type: 'Polygon', coordinates: [[[-70, -30], [-69.99, -30], [-69.99, -29.99], [-70, -29.99], [-70, -30]]] };
    // 0.01° × 0.01° at 30°S is a 0.87 : 1 rectangle on the ground
    expect(shapeSimilarity(far, poly([[0, 0], [86.6, 0], [86.6, 100], [0, 100]])).similarity).toBeGreaterThan(0.99);
  });

  test('ranks different shapes sensibly', () => {
    const circle = Array.from({ length: 64 }, (_, i) => [50 * Math.cos((i * Math.PI) / 32), 50 * Math.sin((i * Math.PI) / 32)] as [number, number]);
    const nearSquare = sim([[0, 0], [120, 0], [120, 100], [0, 100]], SQ);
    const long = sim([[0, 0], [200, 0], [200, 100], [0, 100]], SQ);
    expect(nearSquare).toBeGreaterThan(0.9);
    expect(sim(circle, SQ)).toBeLessThan(0.9);
    expect(long).toBeLessThan(nearSquare);
    expect(sim(LSHAPE, SQ)).toBeLessThan(0.7);
  });

  test('mirror images differ unless reflection is allowed', () => {
    const mirrored = LSHAPE.map(([x, y]) => [-x, y] as [number, number]);
    const scalene: [number, number][] = [[0, 0], [100, 0], [100, 30], [60, 30], [60, 100], [0, 100]];
    const m2 = scalene.map(([x, y]) => [-x, y] as [number, number]);
    expect(sim(mirrored, LSHAPE)).toBeGreaterThan(0.99); // this L is symmetric about its diagonal
    expect(sim(m2, scalene)).toBeLessThan(0.9);
    expect(shapeSimilarity(poly(m2), poly(scalene), { allowReflection: true }).similarity).toBeGreaterThan(0.999);
  });
});

describe('matchFeatures', () => {
  const f = (id: number | undefined, e0: number, props: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', ...(id !== undefined ? { id } : {}), properties: props, geometry: rect(e0, 0, 100, 100) });

  test('pairs by id regardless of order and id type', () => {
    const r = matchFeatures([f(2, 120), { ...f(1, 0), id: '1' }], [f(1, 0), f(2, 120)]);
    expect(r.pass).toBe(true);
    expect(r.score).toBeCloseTo(1, 6);
  });

  test('pairs spatially when there are no ids, and gives partial credit', () => {
    const r = matchFeatures([f(undefined, 121), f(undefined, 0), f(undefined, 900)], [f(undefined, 0), f(undefined, 120), f(undefined, 400)]);
    expect(r.details).toMatchObject({ by: 'geometry', matched: 2 });
    expect(r.value).toBeCloseTo(2 / 3, 6);
    expect(r.pass).toBe(false);
    expect(r.score).toBeGreaterThan(0.6);
    expect(r.score).toBeLessThan(2 / 3);
    expect(matchFeatures([f(undefined, 121), f(undefined, 0), f(undefined, 900)], [f(undefined, 0), f(undefined, 120), f(undefined, 400)], { minF1: 0.6 }).pass).toBe(true);
  });

  test('compares properties with numeric tolerance', () => {
    const exp = [f(1, 0, { value: 100, owner: 'Ada' })];
    expect(matchFeatures([f(1, 0, { value: 100.00001, owner: 'Ada', extra: true })], exp).pass).toBe(true);
    expect(matchFeatures([f(1, 0, { value: 100.00001, owner: 'Ada', extra: true })], exp, { properties: 'equal' }).pass).toBe(false);
    const bad = matchFeatures([f(1, 0, { value: 101, owner: 'Ada' })], exp);
    expect(bad.pass).toBe(false);
    expect(bad.message).toMatch(/value \(received 101, expected 100\)/);
    expect(matchFeatures([f(1, 0, { value: 101 })], exp, { properties: 'ignore' }).pass).toBe(true);
  });

  test('by property key', () => {
    const a = [f(undefined, 0, { parcel: 'A' }), f(undefined, 120, { parcel: 'B' })];
    expect(matchFeatures([...a].reverse(), a, { by: { property: 'parcel' } }).pass).toBe(true);
  });

});
