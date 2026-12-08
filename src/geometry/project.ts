import type { Geometry, Position } from 'geojson';
import type { GeoInput, LngLat } from '../types.js';

export type XY = [number, number];
/** Mean earth radius (IUGG), metres. */
export const EARTH_RADIUS = 6371008.8;
const RAD = Math.PI / 180;

/** Great-circle distance in metres. */
export function haversine(a: Position, b: Position): number {
  const [lng1, lat1] = a as LngLat;
  const [lng2, lat2] = b as LngLat;
  const dLat = (lat2 - lat1) * RAD;
  const dLng = (lng2 - lng1) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Projector {
  center: LngLat;
  forward(p: Position): XY;
}

/**
 * Spherical Lambert azimuthal equal-area projection centred on `center`, in metres.
 * Equal-area (so overlap ratios are exact on the sphere) and nearly distance-preserving
 * near the centre, which is what tolerance checks need. Unaffected by the antimeridian.
 */
export function localProjector(center: LngLat): Projector {
  const l0 = center[0] * RAD;
  const p0 = center[1] * RAD;
  const sin0 = Math.sin(p0);
  const cos0 = Math.cos(p0);
  return {
    center,
    forward(p) {
      const l = (p[0] as number) * RAD - l0;
      const phi = (p[1] as number) * RAD;
      const sin = Math.sin(phi);
      const cos = Math.cos(phi);
      const d = 1 + sin0 * sin + cos0 * cos * Math.cos(l);
      // antipode of the centre: undefined, push it far away instead of dividing by zero
      const k = Math.sqrt(2 / Math.max(d, 1e-12));
      return [EARTH_RADIUS * k * cos * Math.sin(l), EARTH_RADIUS * k * (cos0 * sin - sin0 * cos * Math.cos(l))];
    },
  };
}

/** Collapse any accepted input to a single geometry (collections become a GeometryCollection). */
export function toGeometry(input: GeoInput): Geometry {
  if (Array.isArray(input)) {
    return { type: 'GeometryCollection', geometries: input.map((f) => toGeometry(f)) };
  }
  if (input == null || typeof input !== 'object' || !('type' in input)) {
    throw new TypeError(`map-assert: expected GeoJSON geometry/feature/collection, got ${describe(input)}`);
  }
  switch (input.type) {
    case 'Feature':
      if (!input.geometry) return { type: 'GeometryCollection', geometries: [] };
      return input.geometry;
    case 'FeatureCollection':
      return { type: 'GeometryCollection', geometries: input.features.map((f) => toGeometry(f)) };
    default:
      return input;
  }
}

function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

/** Polygons as lists of rings, across Polygon / MultiPolygon / collections. */
export function polygonsOf(g: Geometry): Position[][][] {
  switch (g.type) {
    case 'Polygon':
      return [g.coordinates];
    case 'MultiPolygon':
      return g.coordinates;
    case 'GeometryCollection':
      return g.geometries.flatMap(polygonsOf);
    default:
      return [];
  }
}

export function linesOf(g: Geometry): Position[][] {
  switch (g.type) {
    case 'LineString':
      return [g.coordinates];
    case 'MultiLineString':
      return g.coordinates;
    case 'GeometryCollection':
      return g.geometries.flatMap(linesOf);
    default:
      return [];
  }
}

export function pointsOf(g: Geometry): Position[] {
  switch (g.type) {
    case 'Point':
      return [g.coordinates];
    case 'MultiPoint':
      return g.coordinates;
    case 'GeometryCollection':
      return g.geometries.flatMap(pointsOf);
    default:
      return [];
  }
}

export function coordsOf(g: Geometry): Position[] {
  return [...pointsOf(g), ...linesOf(g).flat(), ...polygonsOf(g).flat(2)];
}

/** Highest topological dimension present: 0 points, 1 lines, 2 polygons, -1 empty. */
export function dimensionOf(g: Geometry): -1 | 0 | 1 | 2 {
  if (polygonsOf(g).length) return 2;
  if (linesOf(g).length) return 1;
  if (pointsOf(g).length) return 0;
  return -1;
}

/**
 * Centre of a set of coordinates computed on the sphere (mean of unit vectors),
 * so data straddling the antimeridian or a pole gets a sensible centre.
 */
export function sphericalCenter(coords: Position[]): LngLat {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const c of coords) {
    const l = (c[0] as number) * RAD;
    const p = (c[1] as number) * RAD;
    x += Math.cos(p) * Math.cos(l);
    y += Math.cos(p) * Math.sin(l);
    z += Math.sin(p);
  }
  if (!coords.length || (x === 0 && y === 0 && z === 0)) return [0, 0];
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}

/** A projector centred on everything being compared, so both sides share one plane. */
export function sharedProjector(...geoms: Geometry[]): Projector {
  return localProjector(sphericalCenter(geoms.flatMap(coordsOf)));
}
