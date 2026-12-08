import { intersection, union, type Geom } from 'polyclip-ts';
import type { Geometry, Position } from 'geojson';
import type { Comparison, GeoInput } from '../types.js';
import { densify, dist, openRing, pathLength, pointInPolygon, pointSegmentDistance, resample, signedArea } from './planar.js';
import { dimensionOf, haversine, linesOf, pointsOf, polygonsOf, sharedProjector, toGeometry, type Projector, type XY } from './project.js';

/** Defaults live in one place so a benchmark can audit and override them. */
export const DEFAULTS = {
  /** metres; absorbs reprojection round-trip noise, far below any survey precision */
  equalTolerance: 1e-3,
  /** polygon overlap needed to "match" — tolerates engine differences in curve segmentation */
  minIoU: 0.95,
  /** metres; line / point closeness */
  lineTolerance: 5,
  pointTolerance: 1,
  minShapeSimilarity: 0.9,
};

const clamp01 = (v: number): number => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const fmt = (v: number): string => (Math.abs(v) >= 100 ? v.toFixed(1) : Number(v.toPrecision(4)).toString());

function result(metric: string, value: number, threshold: number, pass: boolean, score: number, what: string, details?: Record<string, unknown>): Comparison {
  return {
    pass,
    score: clamp01(score),
    metric,
    value,
    threshold,
    message: `${what}: ${metric} = ${fmt(value)} (${pass ? 'meets' : 'fails'} threshold ${fmt(threshold)})`,
    ...(details ? { details } : {}),
  };
}

function fail(metric: string, threshold: number, reason: string): Comparison {
  return { pass: false, score: 0, metric, value: NaN, threshold, message: reason };
}

// ---------------------------------------------------------------- equality

export interface EqualOptions {
  /** Max distance in metres between corresponding vertices. Default 1 mm. */
  tolerance?: number;
  /**
   * When true, compare coordinate arrays as written: same type, ring start, winding,
   * line direction and part order. Default false (those representation choices are ignored).
   */
  strict?: boolean;
}

/**
 * Vertex-wise equality: same vertices, each within `tolerance` metres.
 * Use `matchPolygon` / `matchLine` when the two sides may be digitised with different vertices.
 */
export function equalGeometry(actual: GeoInput, expected: GeoInput, opts: EqualOptions = {}): Comparison {
  const tol = opts.tolerance ?? DEFAULTS.equalTolerance;
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  let worst = 0;
  const near = (p: Position, q: Position): boolean => {
    const d = p[0] === q[0] && p[1] === q[1] ? 0 : haversine(p, q);
    if (d <= tol) worst = Math.max(worst, d);
    return d <= tol;
  };
  const seqEq = (p: Position[], q: Position[]): boolean => p.length === q.length && p.every((c, i) => near(c, q[i]!));
  const ringEq = (p: Position[], q: Position[]): boolean => {
    if (opts.strict) return seqEq(p, q);
    const po = open(p);
    const qo = open(q);
    if (po.length !== qo.length) return false;
    if (po.length === 0) return true;
    for (const cand of [qo, [...qo].reverse()]) {
      for (let s = 0; s < cand.length; s++) {
        if (po.every((c, i) => near(c, cand[(i + s) % cand.length]!))) return true;
      }
    }
    return false;
  };
  const lineEq = (p: Position[], q: Position[]): boolean => seqEq(p, q) || (!opts.strict && seqEq(p, [...q].reverse()));
  const polyEq = (p: Position[][], q: Position[][]): boolean =>
    p.length === q.length && ringEq(p[0] ?? [], q[0] ?? []) && bag(p.slice(1), q.slice(1), ringEq, !!opts.strict);

  let same: boolean;
  if (opts.strict && a.type !== b.type) same = false;
  else {
    same =
      bag(pointsOf(a), pointsOf(b), near, !!opts.strict) &&
      bag(linesOf(a), linesOf(b), lineEq, !!opts.strict) &&
      bag(polygonsOf(a), polygonsOf(b), polyEq, !!opts.strict);
  }
  if (same) return result('max vertex offset (m)', worst, tol, true, 1, 'geometries are equal');
  // explain with a metric that does not need vertex correspondence
  const h = hausdorff(a, b);
  const hint = Number.isFinite(h)
    ? h <= tol
      ? `the shapes coincide within ${fmt(tol)} m but their vertices differ (count or order)`
      : `Hausdorff distance is ${fmt(h)} m`
    : 'one side is empty or of a different geometry type';
  return {
    pass: false,
    score: Number.isFinite(h) ? clamp01(tol > 0 ? tol / Math.max(h, tol) : 0) * 0.99 : 0,
    metric: 'vertex equality',
    value: h,
    threshold: tol,
    message: `geometries are not equal within ${fmt(tol)} m: ${hint}`,
  };
}

const open = (ring: Position[]): Position[] => openRing(ring as XY[]);

/** Multiset equality under `eq`; ordered when `ordered`. */
function bag<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean, ordered: boolean): boolean {
  if (a.length !== b.length) return false;
  if (ordered) return a.every((x, i) => eq(x, b[i]!));
  const used = new Array<boolean>(b.length).fill(false);
  return a.every((x) => {
    const j = b.findIndex((y, i) => !used[i] && eq(x, y));
    if (j < 0) return false;
    used[j] = true;
    return true;
  });
}

// ---------------------------------------------------------------- overlap

function projectPolys(g: Geometry, proj: Projector): XY[][][] {
  return polygonsOf(g)
    .map((rings) => rings.map((r) => r.map((p) => proj.forward(p))).filter((r) => r.length >= 4))
    .filter((rings) => rings.length > 0);
}

function planarArea(mp: XY[][][]): number {
  let t = 0;
  for (const rings of mp) rings.forEach((r, i) => (t += (i === 0 ? 1 : -1) * Math.abs(signedArea(r))));
  return t;
}

/** Dissolve overlapping parts so areas are not double counted. */
function dissolve(mp: XY[][][]): XY[][][] {
  if (mp.length === 0) return [];
  const [first, ...rest] = mp;
  return union(first as Geom, ...(rest as Geom[])) as XY[][][];
}

const snap = (mp: XY[][][], g: number): XY[][][] =>
  mp
    .map((rings) => rings.map((r) => openRing(r.map(([x, y]) => [Math.round(x / g) * g, Math.round(y / g) * g] as XY))).filter((r) => r.length >= 3).map((r) => [...r, r[0]!]))
    .filter((rings) => rings.length > 0);

function extentOf(...mps: XY[][][][]): { minX: number; minY: number; maxX: number; maxY: number; size: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const mp of mps) for (const rings of mp) for (const r of rings) for (const [x, y] of r) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, size: Math.max(maxX - minX, maxY - minY, 0) };
}

/** Areas by sampling a grid: slow and ~1% accurate, but cannot fail. Last resort only. */
function rasterAreas(a: XY[][][], b: XY[][][]): [number, number, number] {
  const { minX, minY, maxX, maxY } = extentOf(a, b);
  const n = 300;
  const dx = (maxX - minX) / n;
  const dy = (maxY - minY) / n;
  let ca = 0, cb = 0, ci = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const p: XY = [minX + (i + 0.5) * dx, minY + (j + 0.5) * dy];
      const ina = a.some((rings) => pointInPolygon(p, rings));
      const inb = b.some((rings) => pointInPolygon(p, rings));
      if (ina) ca++;
      if (inb) cb++;
      if (ina && inb) ci++;
    }
  }
  const cell = dx * dy;
  return [ca * cell, cb * cell, ci * cell];
}

export interface Overlap {
  iou: number;
  /** intersection / expected area: how much of the expected shape is covered */
  recall: number;
  /** intersection / actual area: how much of the actual shape is correct */
  precision: number;
  intersectionArea: number;
  actualArea: number;
  expectedArea: number;
  /** True when exact overlay failed and areas were estimated by sampling (~1% accuracy). */
  approximate?: boolean;
}

/** Area overlap statistics in m², computed in a shared equal-area projection. */
export function overlap(actual: GeoInput, expected: GeoInput): Overlap {
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  const proj = sharedProjector(a, b);
  const ra = projectPolys(a, proj);
  const rb = projectPolys(b, proj);
  const { size } = extentOf(ra, rb);
  let areas: [number, number, number] | undefined;
  let approximate = false;
  if (!ra.length || !rb.length || size === 0) {
    areas = [ra.length ? planarArea(dissolveSafe(ra)) : 0, rb.length ? planarArea(dissolveSafe(rb)) : 0, 0];
  } else {
    // Sweep-line overlay is fragile when edges nearly coincide (the normal case when comparing a
    // result with its reference). Snapping both sides to a common grid makes such edges
    // identical; if a grid still trips the overlay, a coarser one is tried.
    for (const rel of [1e-9, 1e-8, 1e-7, 1e-6, 1e-5, 1e-4]) {
      try {
        const pa = dissolve(snap(ra, size * rel));
        const pb = dissolve(snap(rb, size * rel));
        const inter = pa.length && pb.length ? planarArea(intersection(pa as Geom, pb as Geom) as XY[][][]) : 0;
        areas = [planarArea(pa), planarArea(pb), inter];
        break;
      } catch {
        /* try a coarser grid */
      }
    }
    if (!areas) {
      areas = rasterAreas(ra, rb);
      approximate = true;
    }
  }
  const [actualArea, expectedArea, raw] = areas;
  const inter = Math.min(raw, actualArea, expectedArea);
  const u = actualArea + expectedArea - inter;
  return {
    iou: u > 0 ? inter / u : 0,
    recall: expectedArea > 0 ? inter / expectedArea : 0,
    precision: actualArea > 0 ? inter / actualArea : 0,
    intersectionArea: inter,
    actualArea,
    expectedArea,
    ...(approximate ? { approximate } : {}),
  };
}

function dissolveSafe(mp: XY[][][]): XY[][][] {
  try {
    return dissolve(mp);
  } catch {
    return mp;
  }
}

/** Intersection over union (Jaccard index) of the polygonal parts, 0..1. */
export function iou(actual: GeoInput, expected: GeoInput): number {
  return overlap(actual, expected).iou;
}

// ---------------------------------------------------------------- distances

interface Skeleton {
  /** sample points on the boundary / line / points */
  samples: XY[];
  /** segments to measure against */
  segments: [XY, XY][];
}

function skeleton(g: Geometry, proj: Projector, step: number): Skeleton {
  const samples: XY[] = [];
  const segments: [XY, XY][] = [];
  const add = (path: XY[], closed: boolean): void => {
    const d = densify(path, step, closed);
    samples.push(...d);
    const pts = closed ? [...path, path[0]!] : path;
    for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1]!, pts[i]!]);
  };
  for (const rings of polygonsOf(g)) for (const r of rings) add(openRing(r.map((p) => proj.forward(p))), true);
  for (const l of linesOf(g)) add(l.map((p) => proj.forward(p)), false);
  for (const p of pointsOf(g)) {
    const xy = proj.forward(p);
    samples.push(xy);
    segments.push([xy, xy]);
  }
  return { samples, segments };
}

function directed(from: Skeleton, to: Skeleton): { max: number; mean: number } {
  let max = 0;
  let sum = 0;
  for (const p of from.samples) {
    let best = Infinity;
    for (const [a, b] of to.segments) {
      const d = pointSegmentDistance(p, a, b);
      if (d < best) best = d;
      if (best === 0) break;
    }
    if (best > max) max = best;
    sum += best;
  }
  return { max, mean: from.samples.length ? sum / from.samples.length : 0 };
}

function skeletons(actual: GeoInput, expected: GeoInput): [Skeleton, Skeleton] | null {
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  if (dimensionOf(a) < 0 || dimensionOf(b) < 0) return null;
  const proj = sharedProjector(a, b);
  // sample finely enough that discretisation error is ~0.5% of the shape size
  const rough = [skeleton(a, proj, Infinity), skeleton(b, proj, Infinity)];
  const size = Math.max(...rough.map((s) => s.segments.reduce((t, [p, q]) => t + dist(p, q), 0)));
  const step = size > 0 ? size / 400 : Infinity;
  return [skeleton(a, proj, step), skeleton(b, proj, step)];
}

/**
 * Hausdorff distance in metres between boundaries / lines / points: the farthest any part of
 * one geometry is from the other. Infinity when either side is empty.
 */
export function hausdorff(actual: GeoInput, expected: GeoInput): number {
  const s = skeletons(actual, expected);
  if (!s) return Infinity;
  return Math.max(directed(s[0], s[1]).max, directed(s[1], s[0]).max);
}

/** Symmetric mean boundary distance in metres ("average Hausdorff"); robust to a single spike. */
export function chamfer(actual: GeoInput, expected: GeoInput): number {
  const s = skeletons(actual, expected);
  if (!s) return Infinity;
  return (directed(s[0], s[1]).mean + directed(s[1], s[0]).mean) / 2;
}

/**
 * Discrete Fréchet distance in metres between two lines ("dog-leash" distance). Unlike
 * Hausdorff it respects the order in which the line is traversed.
 */
export function frechet(actual: GeoInput, expected: GeoInput, opts: { ignoreDirection?: boolean; samples?: number } = {}): number {
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  const la = linesOf(a);
  const lb = linesOf(b);
  if (la.length !== 1 || lb.length !== 1) {
    throw new Error('map-assert: frechet() needs exactly one LineString on each side');
  }
  const proj = sharedProjector(a, b);
  const n = opts.samples ?? 200;
  const p = resample(la[0]!.map((c) => proj.forward(c)), n);
  const q = resample(lb[0]!.map((c) => proj.forward(c)), n);
  const run = (q2: XY[]): number => {
    let prev = new Float64Array(n);
    let cur = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const d = dist(p[i]!, q2[j]!);
        if (i === 0 && j === 0) cur[j] = d;
        else if (i === 0) cur[j] = Math.max(cur[j - 1]!, d);
        else if (j === 0) cur[j] = Math.max(prev[j]!, d);
        else cur[j] = Math.max(Math.min(prev[j]!, prev[j - 1]!, cur[j - 1]!), d);
      }
      [prev, cur] = [cur, prev];
    }
    return prev[n - 1]!;
  };
  const fwd = run(q);
  return opts.ignoreDirection === false ? fwd : Math.min(fwd, run([...q].reverse()));
}

// ---------------------------------------------------------------- matchers' engines

export interface MatchPolygonOptions {
  /** Minimum intersection-over-union. Default 0.95. */
  minIoU?: number;
  /** Also require every boundary point to be within this many metres of the other boundary. */
  maxHausdorff?: number;
}

/** Do two areas cover the same ground? Insensitive to vertex count, order, winding and multi/single. */
export function matchPolygon(actual: GeoInput, expected: GeoInput, opts: MatchPolygonOptions = {}): Comparison {
  const minIoU = opts.minIoU ?? DEFAULTS.minIoU;
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  if (!polygonsOf(b).length) throw new Error('map-assert: expected value contains no polygon');
  if (!polygonsOf(a).length) return fail('iou', minIoU, `received ${a.type === 'GeometryCollection' ? 'no polygon' : `a ${a.type}`}, expected a polygon`);
  const o = overlap(a, b);
  const details: Record<string, unknown> = { ...o };
  let pass = o.iou >= minIoU;
  let msg = `polygon overlap: IoU = ${fmt(o.iou)} (${pass ? 'meets' : 'below'} minimum ${fmt(minIoU)}); ` +
    `${fmt(o.recall * 100)}% of the expected area is covered, ${fmt((1 - o.precision) * 100)}% of the received area lies outside it`;
  if (opts.maxHausdorff !== undefined) {
    const h = hausdorff(a, b);
    details.hausdorff = h;
    const ok = h <= opts.maxHausdorff;
    pass &&= ok;
    msg += `; Hausdorff = ${fmt(h)} m (${ok ? 'within' : 'exceeds'} ${fmt(opts.maxHausdorff)} m)`;
  }
  return { pass, score: clamp01(o.iou), metric: 'iou', value: o.iou, threshold: minIoU, message: msg, details };
}

export interface MatchLineOptions {
  /** Max distance in metres. Default 5. */
  tolerance?: number;
  /** `hausdorff` (default) ignores traversal order; `frechet` respects it. */
  metric?: 'hausdorff' | 'frechet';
  /** For `frechet`: treat a reversed line as the same line. Default true. */
  ignoreDirection?: boolean;
}

/** Do two lines follow the same path within `tolerance` metres? */
export function matchLine(actual: GeoInput, expected: GeoInput, opts: MatchLineOptions = {}): Comparison {
  const tol = opts.tolerance ?? DEFAULTS.lineTolerance;
  const metric = opts.metric ?? 'hausdorff';
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  if (!linesOf(b).length) throw new Error('map-assert: expected value contains no line');
  if (!linesOf(a).length) return fail(metric, tol, 'received value contains no line');
  const la = { type: 'MultiLineString' as const, coordinates: linesOf(a) };
  const lb = { type: 'MultiLineString' as const, coordinates: linesOf(b) };
  const d = metric === 'frechet' ? frechet(a, b, opts) : hausdorff(la, lb);
  return result(`${metric} (m)`, d, tol, d <= tol, distanceScore(d, tol), 'line match');
}

/** 1 inside the tolerance, decaying smoothly beyond it (0.37 at twice the tolerance). */
export function distanceScore(d: number, tolerance: number): number {
  if (d <= tolerance) return 1;
  if (!(tolerance > 0)) return 0;
  return Math.exp(-(d - tolerance) / tolerance);
}

/** Is every received point within `tolerance` metres of the expected point(s)? */
export function matchPoint(actual: GeoInput, expected: GeoInput, opts: { tolerance?: number } = {}): Comparison {
  const tol = opts.tolerance ?? DEFAULTS.pointTolerance;
  const a = { type: 'MultiPoint' as const, coordinates: pointsOf(toGeometry(actual)) };
  const b = { type: 'MultiPoint' as const, coordinates: pointsOf(toGeometry(expected)) };
  if (!b.coordinates.length) throw new Error('map-assert: expected value contains no point');
  if (!a.coordinates.length) return fail('distance (m)', tol, 'received value contains no point');
  const d = a.coordinates.length === 1 && b.coordinates.length === 1 ? haversine(a.coordinates[0]!, b.coordinates[0]!) : hausdorff(a, b);
  return result('distance (m)', d, tol, d <= tol, distanceScore(d, tol), 'point match');
}

/** Dispatch on the expected geometry's dimension: polygons by IoU, lines and points by distance. */
export function matchGeometry(actual: GeoInput, expected: GeoInput, opts: MatchPolygonOptions & MatchLineOptions = {}): Comparison {
  switch (dimensionOf(toGeometry(expected))) {
    case 2:
      return matchPolygon(actual, expected, opts);
    case 1:
      return matchLine(actual, expected, opts);
    case 0:
      return matchPoint(actual, expected, opts);
    default:
      throw new Error('map-assert: expected geometry is empty');
  }
}

// ---------------------------------------------------------------- containment

/**
 * Is `inner` inside `outer` (a polygonal area)? With `tolerance`, parts of `inner` may stick out
 * by up to that many metres, which keeps the check stable for shapes sharing an edge.
 */
export function within(inner: GeoInput, outer: GeoInput, opts: { tolerance?: number } = {}): Comparison {
  const tol = opts.tolerance ?? DEFAULTS.equalTolerance;
  const a = toGeometry(inner);
  const b = toGeometry(outer);
  if (!polygonsOf(b).length) throw new Error('map-assert: the containing geometry must be polygonal');
  if (dimensionOf(a) < 0) return fail('max overshoot (m)', tol, 'received geometry is empty');
  const proj = sharedProjector(a, b);
  const outerPolys = projectPolys(b, proj);
  const outerSk = skeleton({ type: 'MultiPolygon', coordinates: polygonsOf(b) }, proj, Infinity);
  const sk = skeleton(a, proj, Infinity);
  const size = pathLength(sk.samples);
  const fine = skeleton(a, proj, size > 0 ? size / 400 : Infinity);
  let worst = 0;
  for (const p of fine.samples) {
    if (outerPolys.some((rings) => pointInPolygon(p, rings))) continue;
    let best = Infinity;
    for (const [s, e] of outerSk.segments) best = Math.min(best, pointSegmentDistance(p, s, e));
    worst = Math.max(worst, best);
  }
  return result('max overshoot (m)', worst, tol, worst <= tol, distanceScore(worst, Math.max(tol, 1e-9)), 'containment');
}

/** Do the two geometries share any ground? (Polygon/polygon by area, otherwise by distance ≤ tolerance.) */
export function intersects(a0: GeoInput, b0: GeoInput, opts: { tolerance?: number } = {}): boolean {
  const tol = opts.tolerance ?? 0;
  const a = toGeometry(a0);
  const b = toGeometry(b0);
  if (dimensionOf(a) < 0 || dimensionOf(b) < 0) return false;
  const proj = sharedProjector(a, b);
  const sa = skeleton(a, proj, Infinity);
  const sb = skeleton(b, proj, Infinity);
  const pa = projectPolys(a, proj);
  const pb = projectPolys(b, proj);
  if (sa.samples.some((p) => pb.some((r) => pointInPolygon(p, r)))) return true;
  if (sb.samples.some((p) => pa.some((r) => pointInPolygon(p, r)))) return true;
  for (const [p, q] of sa.segments) {
    for (const [r, s] of sb.segments) if (segmentDistance(p, q, r, s) <= tol) return true;
  }
  return false;
}

function segmentDistance(p: XY, q: XY, r: XY, s: XY): number {
  const o = (a: XY, b: XY, c: XY): number => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  if (o(p, q, r) !== o(p, q, s) && o(r, s, p) !== o(r, s, q)) return 0;
  return Math.min(pointSegmentDistance(p, r, s), pointSegmentDistance(q, r, s), pointSegmentDistance(r, p, q), pointSegmentDistance(s, p, q));
}
