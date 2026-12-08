import type { Feature } from 'geojson';
import { featuresIn, findLayer, idKey, isMapState, layerLabel, layersIn, selectedIn, snapshot, type LayerRef } from './adapter.js';
import { matchFeatures, propertyDiff, type MatchFeaturesOptions, type NumericTolerance } from './features.js';
import {
  DEFAULTS, distanceScore, equalGeometry, intersects, matchGeometry, matchLine, matchPoint, matchPolygon, within,
  type EqualOptions, type MatchLineOptions, type MatchPolygonOptions,
} from './geometry/compare.js';
import { shapeSimilarity, type ShapeOptions } from './geometry/fourier.js';
import { area, bboxPolygon, length } from './geometry/measure.js';
import { haversine } from './geometry/project.js';
import type { BBox, Comparison, FeatureId, GeoInput, LayerKind, LngLat, MapState } from './types.js';

type MaybePromise<T> = T | Promise<T>;

/** Scope options shared by matchers that read features from a map. */
export interface Scope {
  /** Layer id or name. Default: all layers. */
  layer?: LayerRef;
  /** Restrict to one feature id (or several). */
  feature?: FeatureId | FeatureId[];
}

const ALT = Symbol('map-assert.oneOf');
export interface OneOf<T> {
  [ALT]: T[];
}
/** Accept any of several reference answers; the best-scoring one is reported. */
export function oneOf<T>(...alternatives: T[]): OneOf<T> {
  if (!alternatives.length) throw new Error('map-assert: oneOf() needs at least one alternative');
  return { [ALT]: alternatives };
}
function best<T>(expected: T | OneOf<T>, fn: (e: T) => Comparison): Comparison {
  if (typeof expected !== 'object' || expected === null || !(ALT in expected)) return fn(expected as T);
  const all = (expected as OneOf<T>)[ALT].map(fn);
  const top = all.reduce((a, b) => (Number(b.pass) - Number(a.pass) || b.score - a.score) > 0 ? b : a);
  return all.length > 1 ? { ...top, message: `${top.message}\n(best of ${all.length} accepted alternatives)` } : top;
}

function withState(received: unknown, fn: (s: MapState) => Comparison): MaybePromise<Comparison> {
  const s = snapshot(received);
  return s instanceof Promise ? s.then(fn) : fn(s);
}

const verdict = (pass: boolean, message: string, extra: Partial<Comparison> = {}): Comparison => ({
  pass, score: pass ? 1 : 0, metric: 'state', value: pass ? 1 : 0, threshold: 1, message, ...extra,
});

function pick(features: Feature[], ids: FeatureId | FeatureId[] | undefined): Feature[] {
  if (ids === undefined) return features;
  const want = new Set((Array.isArray(ids) ? ids : [ids]).map((i) => idKey(i)));
  return features.filter((f) => want.has(idKey(f.id)));
}

const isRawGeo = (v: unknown): v is GeoInput =>
  !isMapState(v) && typeof v === 'object' && v !== null &&
  ((Array.isArray(v) && v.every((f) => (f as Feature)?.type === 'Feature')) || typeof (v as { type?: unknown }).type === 'string' && 'type' in v && ((v as { coordinates?: unknown }).coordinates !== undefined || ['Feature', 'FeatureCollection', 'GeometryCollection'].includes((v as { type: string }).type)));

/** Resolve the received value to geometry: raw GeoJSON as is, otherwise features of the map in scope. */
function withGeo(received: unknown, scope: Scope | undefined, fn: (g: GeoInput) => Comparison): MaybePromise<Comparison> {
  if (isRawGeo(received) && scope?.layer === undefined && scope?.feature === undefined) return fn(received);
  return withState(received, (s) => {
    const fs = pick(featuresIn(s, scope?.layer), scope?.feature);
    if (!fs.length) return verdict(false, `no features found${scope?.layer ? ` in layer "${scope.layer}"` : ''}${scope?.feature !== undefined ? ` with id ${JSON.stringify(scope.feature)}` : ''}`);
    return fn(fs);
  });
}

const fmtLL = (p: LngLat): string => `[${p[0].toFixed(6)}, ${p[1].toFixed(6)}]`;
const need = <T>(v: T | undefined, what: string, engine: string): T => {
  if (v === undefined) throw new Error(`map-assert: the ${engine} snapshot has no ${what}`);
  return v;
};
const angleDiff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

// ================================================================ view

/** Map centre within `tolerance` metres (default 1). */
export function toHaveCenter(received: unknown, center: LngLat, opts: { tolerance?: number } = {}): MaybePromise<Comparison> {
  const tol = opts.tolerance ?? 1;
  return withState(received, (s) => {
    const c = need(s.view?.center, 'view centre', s.engine);
    const d = haversine(c, center);
    return { pass: d <= tol, score: distanceScore(d, tol), metric: 'distance (m)', value: d, threshold: tol,
      message: `map centre is ${fmtLL(c)}, ${d.toFixed(2)} m from expected ${fmtLL(center)} (tolerance ${tol} m)` };
  });
}

/** Zoom in the 256px-tile web-mercator convention, within `tolerance` levels (default 0.01). */
export function toHaveZoom(received: unknown, zoom: number, opts: { tolerance?: number } = {}): MaybePromise<Comparison> {
  const tol = opts.tolerance ?? 0.01;
  return withState(received, (s) => {
    const z = need(s.view?.zoom, 'zoom', s.engine);
    const d = Math.abs(z - zoom);
    return { pass: d <= tol, score: distanceScore(d, Math.max(tol, 0.25)), metric: 'zoom difference', value: d, threshold: tol,
      message: `map zoom is ${Number(z.toFixed(4))}, expected ${zoom} ± ${tol}` };
  });
}

/** Compass bearing of screen-up in degrees clockwise from north, within `tolerance` (default 0.01°). */
export function toHaveBearing(received: unknown, bearing: number, opts: { tolerance?: number } = {}): MaybePromise<Comparison> {
  const tol = opts.tolerance ?? 0.01;
  return withState(received, (s) => {
    const b = need(s.view?.bearing, 'bearing', s.engine);
    const d = angleDiff(b, bearing);
    return { pass: d <= tol, score: distanceScore(d, Math.max(tol, 5)), metric: 'bearing difference (deg)', value: d, threshold: tol,
      message: `map bearing is ${Number(b.toFixed(4))}°, expected ${bearing}° ± ${tol}°` };
  });
}

/** Visible extent overlaps the expected bbox with IoU ≥ `minIoU` (default 0.95). */
export function toHaveExtent(received: unknown, extent: BBox, opts: { minIoU?: number } = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const e = need(s.view?.extent, 'view extent', s.engine);
    const c = matchPolygon(bboxPolygon(e), bboxPolygon(extent), { minIoU: opts.minIoU ?? DEFAULTS.minIoU });
    return { ...c, message: `view extent [${e.map((v) => v.toFixed(5)).join(', ')}] vs expected [${extent.join(', ')}] — ${c.message}` };
  });
}

/**
 * The geometry (or a layer's features) lies inside the visible extent.
 * Pass GeoJSON, or `{ layer }` / `{ layer, feature }` to refer to features on the map itself.
 */
export function toHaveInView(received: unknown, target: GeoInput | Scope, opts: { tolerance?: number } = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const e = need(s.view?.extent, 'view extent', s.engine);
    let geo: GeoInput;
    if (isRawGeo(target)) geo = target;
    else {
      const fs = pick(featuresIn(s, (target as Scope).layer), (target as Scope).feature).filter((f) => f.geometry);
      if (!fs.length) return verdict(false, 'no features found for the given layer / feature scope');
      geo = fs;
    }
    const c = within(geo, bboxPolygon(e), { tolerance: opts.tolerance ?? 0 });
    return { ...c, message: c.pass ? 'target is entirely inside the view extent' : `target extends ${c.value.toFixed(1)} m outside the view extent [${e.map((v) => v.toFixed(5)).join(', ')}]` };
  });
}

// ================================================================ layers

export interface LayerExpectation {
  visible?: boolean;
  kind?: LayerKind;
  /** Compared with ±0.001. */
  opacity?: number;
}

/** A layer with this id or name exists (and optionally has the given state). */
export function toHaveLayer(received: unknown, ref: LayerRef, expected: LayerExpectation = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const l = findLayer(s, ref);
    if (!l) return verdict(false, `no layer "${ref}". Layers: ${s.layers.map(layerLabel).join(', ') || '(none)'}`);
    const bad: string[] = [];
    if (expected.visible !== undefined && l.visible !== expected.visible) bad.push(`visible is ${l.visible}, expected ${expected.visible}`);
    if (expected.kind !== undefined && l.kind !== expected.kind) bad.push(`kind is ${l.kind}, expected ${expected.kind}`);
    if (expected.opacity !== undefined && Math.abs(l.opacity - expected.opacity) > 1e-3) bad.push(`opacity is ${l.opacity}, expected ${expected.opacity}`);
    return verdict(bad.length === 0, bad.length ? `layer "${ref}": ${bad.join('; ')}` : `layer "${ref}" exists with the expected state`);
  });
}

/** The layer exists and is visible. */
export function toHaveLayerVisible(received: unknown, ref: LayerRef): MaybePromise<Comparison> {
  return toHaveLayer(received, ref, { visible: true });
}

/**
 * Layers appear in this bottom-to-top order. Other layers may sit in between unless
 * `exact` is set.
 */
export function toHaveLayerOrder(received: unknown, refs: LayerRef[], opts: { exact?: boolean } = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const actual = s.layers.map((l) => l.id);
    const idx = refs.map((r) => {
      const l = findLayer(s, r);
      return l ? s.layers.indexOf(l) : -1;
    });
    const missing = refs.filter((_, i) => idx[i] === -1);
    const ordered = idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1]!));
    const pass = ordered && (!opts.exact || actual.length === refs.length);
    return verdict(pass, `layer order (bottom to top) is [${actual.join(', ')}], expected ${opts.exact ? 'exactly' : 'in order'} [${refs.join(', ')}]${missing.length ? `; missing: ${missing.join(', ')}` : ''}`);
  });
}

// ================================================================ features & selection

/** Number of features in a layer (or on the whole map). */
export function toHaveFeatureCount(received: unknown, count: number, scope: Pick<Scope, 'layer'> = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const layers = layersIn(s, scope.layer);
    const n = layers.reduce((t, l) => t + (l.features?.length ?? 0), 0);
    const partial = layers.some((l) => l.partial) ? ' (some layers only expose loaded features)' : '';
    return { pass: n === count, score: count === 0 ? Number(n === 0) : Math.max(0, 1 - Math.abs(n - count) / count), metric: 'feature count', value: n, threshold: count,
      message: `${scope.layer ? `layer "${scope.layer}"` : 'map'} has ${n} features, expected ${count}${partial}` };
  });
}

/** A feature with this id exists; `properties` must be a subset of its properties. */
export function toHaveFeature(received: unknown, id: FeatureId, opts: Pick<Scope, 'layer'> & { properties?: Record<string, unknown>; numericTolerance?: NumericTolerance } = {}): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const f = pick(featuresIn(s, opts.layer), id)[0];
    if (!f) return verdict(false, `no feature with id ${JSON.stringify(id)}${opts.layer ? ` in layer "${opts.layer}"` : ''}`);
    const bad = opts.properties ? propertyDiff(f.properties, opts.properties, 'subset', opts.numericTolerance) : [];
    return verdict(bad.length === 0, bad.length
      ? `feature ${JSON.stringify(id)} properties differ: ${bad.map((k) => `${k} (received ${JSON.stringify(f.properties?.[k])}, expected ${JSON.stringify(opts.properties![k])})`).join(', ')}`
      : `feature ${JSON.stringify(id)} exists`);
  });
}

function selectionCheck(received: unknown, ids: FeatureId[], layer: LayerRef | undefined, exact: boolean): MaybePromise<Comparison> {
  return withState(received, (s) => {
    const layers = layersIn(s, layer);
    if (layers.every((l) => l.selectedIds === undefined)) {
      throw new Error(`map-assert: the ${s.engine} snapshot carries no selection. Configure the adapter's selection strategy.`);
    }
    const selected = new Set(selectedIn(s, layer).map((i) => idKey(i)!));
    const want = new Set(ids.map((i) => idKey(i)!));
    const missing = [...want].filter((i) => !selected.has(i));
    const extra = [...selected].filter((i) => !want.has(i));
    const pass = missing.length === 0 && (!exact || extra.length === 0);
    const hit = want.size - missing.length;
    const union = want.size + (exact ? extra.length : 0);
    const parts = [`selected: [${[...selected].join(', ')}]`, `expected ${exact ? 'exactly' : 'to include'} [${[...want].join(', ')}]`];
    if (missing.length) parts.push(`not selected: [${missing.join(', ')}]`);
    if (exact && extra.length) parts.push(`unexpectedly selected: [${extra.join(', ')}]`);
    return { pass, score: union ? hit / union : 1, metric: exact ? 'selection jaccard' : 'selection recall', value: union ? hit / union : 1, threshold: 1, message: parts.join('; ') };
  });
}

/**
 * These features are selected (others may be too). A trailing `{ layer }` narrows the scope:
 * `toHaveFeatureSelected(1, 2, 3)`, `toHaveFeatureSelected(1, 2, { layer: 'parcels' })`.
 */
export function toHaveFeatureSelected(received: unknown, ...args: (FeatureId | Pick<Scope, 'layer'>)[]): MaybePromise<Comparison> {
  const last = args[args.length - 1];
  const scope = typeof last === 'object' && last !== null ? (args.pop() as Pick<Scope, 'layer'>) : {};
  if (!args.length) throw new Error('map-assert: toHaveFeatureSelected() needs at least one feature id');
  return selectionCheck(received, args as FeatureId[], scope.layer, false);
}

/** The selection is exactly this set of feature ids (order-insensitive). `[]` asserts no selection. */
export function toHaveSelection(received: unknown, ids: FeatureId[], scope: Pick<Scope, 'layer'> = {}): MaybePromise<Comparison> {
  return selectionCheck(received, ids, scope.layer, true);
}

/** Compare the features of a layer / map / collection with an expected collection, order-insensitively. */
export function toMatchFeatures(received: unknown, expected: GeoJSON.FeatureCollection | Feature[] | OneOf<GeoJSON.FeatureCollection | Feature[]>, opts: MatchFeaturesOptions & Pick<Scope, 'layer'> = {}): MaybePromise<Comparison> {
  return withState(received, (s) => best(expected, (e) => matchFeatures(featuresIn(s, opts.layer), Array.isArray(e) ? e : e.features, opts)));
}

// ================================================================ geometry

type Expected = GeoInput | OneOf<GeoInput>;

/** Same vertices within `tolerance` metres (default 1 mm), ignoring winding, start vertex and part order. */
export function toEqualGeometry(received: unknown, expected: Expected, opts: EqualOptions & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => best(expected, (e) => equalGeometry(g, e, opts)));
}

/** Polygons by IoU, lines and points by distance — chosen from the expected geometry's type. */
export function toMatchGeometry(received: unknown, expected: Expected, opts: MatchPolygonOptions & MatchLineOptions & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => best(expected, (e) => matchGeometry(g, e, opts)));
}

/** Covers the same area: IoU ≥ `minIoU` (default 0.95), optionally also `maxHausdorff` metres. */
export function toMatchPolygon(received: unknown, expected: Expected, opts: MatchPolygonOptions & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => best(expected, (e) => matchPolygon(g, e, opts)));
}

/** Follows the same path within `tolerance` metres (default 5), by Hausdorff or Fréchet distance. */
export function toMatchLine(received: unknown, expected: Expected, opts: MatchLineOptions & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => best(expected, (e) => matchLine(g, e, opts)));
}

/** Point(s) within `tolerance` metres (default 1) of the expected point(s). */
export function toBeNear(received: unknown, expected: Expected | LngLat, opts: { tolerance?: number } & Scope = {}): MaybePromise<Comparison> {
  const asGeo = (e: GeoInput | LngLat): GeoInput => (Array.isArray(e) && typeof e[0] === 'number' ? { type: 'Point', coordinates: e as LngLat } : (e as GeoInput));
  return withGeo(received, opts, (g) => best(expected as Expected, (e) => matchPoint(g, asGeo(e), opts)));
}

/**
 * Same *shape* regardless of position, size and rotation (Fourier descriptors of the outline).
 * Use together with a position check when location matters.
 */
export function toHaveSimilarShape(received: unknown, expected: Expected, opts: ShapeOptions & Scope & { minSimilarity?: number } = {}): MaybePromise<Comparison> {
  const min = opts.minSimilarity ?? DEFAULTS.minShapeSimilarity;
  return withGeo(received, opts, (g) => best(expected, (e) => {
    const r = shapeSimilarity(g, e, opts);
    return { pass: r.similarity >= min, score: r.similarity, metric: 'fourier shape similarity', value: r.similarity, threshold: min,
      message: `shape similarity is ${r.similarity.toFixed(3)} (minimum ${min}); best fit rotates the expected shape by ${r.rotation.toFixed(1)}° and scales it by ${r.scale.toFixed(3)}`, details: { ...r } };
  }));
}

function measureCheck(what: string, unit: string, value: number, expected: number, tolerance: number): Comparison {
  const err = expected === 0 ? (value === 0 ? 0 : Infinity) : Math.abs(value - expected) / Math.abs(expected);
  return { pass: err <= tolerance, score: Math.max(0, 1 - err), metric: `${what} relative error`, value: err, threshold: tolerance,
    message: `${what} is ${Number(value.toPrecision(7))} ${unit}, expected ${expected} ${unit} ± ${tolerance * 100}% (off by ${(err * 100).toFixed(2)}%)` };
}

/** Area in m² within a relative `tolerance` (default 1%). */
export function toHaveArea(received: unknown, squareMetres: number, opts: { tolerance?: number } & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => measureCheck('area', 'm²', area(g), squareMetres, opts.tolerance ?? 0.01));
}

/** Line length (or polygon perimeter) in metres within a relative `tolerance` (default 1%). */
export function toHavePathLength(received: unknown, metres: number, opts: { tolerance?: number } & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => measureCheck('length', 'm', length(g), metres, opts.tolerance ?? 0.01));
}

/** Lies inside the given area; may stick out by up to `tolerance` metres (default 1 mm). */
export function toBeWithin(received: unknown, container: GeoInput, opts: { tolerance?: number } & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => {
    const c = within(g, container, opts);
    return { ...c, message: c.pass ? 'geometry is within the container' : `geometry extends ${c.value.toFixed(2)} m outside the container (tolerance ${c.threshold} m)` };
  });
}

/** Shares ground with the other geometry (or comes within `tolerance` metres of it). */
export function toIntersect(received: unknown, other: GeoInput, opts: { tolerance?: number } & Scope = {}): MaybePromise<Comparison> {
  return withGeo(received, opts, (g) => {
    const hit = intersects(g, other, opts);
    return verdict(hit, hit ? 'geometries intersect' : 'geometries do not intersect');
  });
}
