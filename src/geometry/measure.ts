import type { Geometry } from 'geojson';
import type { BBox, GeoInput, LngLat } from '../types.js';
import { pathLength, signedArea } from './planar.js';
import { coordsOf, haversine, linesOf, localProjector, polygonsOf, sphericalCenter, toGeometry, type XY } from './project.js';

/** Area in square metres (holes subtracted), measured on the sphere via an equal-area projection. */
export function area(input: GeoInput): number {
  const g = toGeometry(input);
  const polys = polygonsOf(g);
  if (!polys.length) return 0;
  const proj = localProjector(sphericalCenter(polys.flat(2)));
  let total = 0;
  for (const rings of polys) {
    rings.forEach((ring, i) => {
      const a = Math.abs(signedArea(ring.map((p) => proj.forward(p))));
      total += i === 0 ? a : -a;
    });
  }
  return total;
}

/** Great-circle length in metres of all lines; for polygons, the perimeter of all rings. */
export function length(input: GeoInput): number {
  const g = toGeometry(input);
  let total = 0;
  for (const line of [...linesOf(g), ...polygonsOf(g).flat()]) {
    for (let i = 1; i < line.length; i++) total += haversine(line[i - 1]!, line[i]!);
  }
  return total;
}

/**
 * Centroid of the highest-dimension parts (area-weighted for polygons, length-weighted for
 * lines, mean for points) — the same convention as JTS/GEOS.
 */
export function centroid(input: GeoInput): LngLat {
  const g = toGeometry(input);
  const all = coordsOf(g);
  if (!all.length) throw new Error('map-assert: cannot take the centroid of an empty geometry');
  const center = sphericalCenter(all);
  const proj = localProjector(center);
  const inv = inverse(center);
  const polys = polygonsOf(g);
  if (polys.length) {
    let cx = 0;
    let cy = 0;
    let aSum = 0;
    for (const rings of polys) {
      rings.forEach((ring, idx) => {
        const r = ring.map((p) => proj.forward(p));
        const sign = idx === 0 ? 1 : -1;
        const orient = Math.sign(signedArea(r)) || 1;
        for (let i = 0; i < r.length; i++) {
          const a = r[i]!;
          const b = r[(i + 1) % r.length]!;
          const cross = (a[0] * b[1] - b[0] * a[1]) * orient * sign;
          cx += (a[0] + b[0]) * cross;
          cy += (a[1] + b[1]) * cross;
          aSum += cross;
        }
      });
    }
    if (aSum !== 0) return inv([cx / (3 * aSum), cy / (3 * aSum)]);
  }
  const lines = linesOf(g);
  if (lines.length) {
    let cx = 0;
    let cy = 0;
    let lSum = 0;
    for (const line of lines) {
      const l = line.map((p) => proj.forward(p));
      for (let i = 1; i < l.length; i++) {
        const a = l[i - 1]!;
        const b = l[i]!;
        const len = pathLength([a, b]);
        cx += ((a[0] + b[0]) / 2) * len;
        cy += ((a[1] + b[1]) / 2) * len;
        lSum += len;
      }
    }
    if (lSum !== 0) return inv([cx / lSum, cy / lSum]);
  }
  return center;
}

/** Inverse of the spherical LAEA used by `localProjector`. */
function inverse(center: LngLat): (p: XY) => LngLat {
  const R = 6371008.8;
  const RAD = Math.PI / 180;
  const l0 = center[0] * RAD;
  const p0 = center[1] * RAD;
  return ([x, y]) => {
    const rho = Math.hypot(x, y);
    if (rho === 0) return center;
    const c = 2 * Math.asin(Math.min(1, rho / (2 * R)));
    const lat = Math.asin(Math.cos(c) * Math.sin(p0) + (y * Math.sin(c) * Math.cos(p0)) / rho);
    const lng = l0 + Math.atan2(x * Math.sin(c), rho * Math.cos(p0) * Math.cos(c) - y * Math.sin(p0) * Math.sin(c));
    return [(((lng / RAD + 540) % 360) + 360) % 360 - 180, lat / RAD];
  };
}

/** `[west, south, east, north]`. Does not attempt antimeridian wrapping. */
export function bbox(input: GeoInput | Geometry): BBox {
  const cs = coordsOf(toGeometry(input));
  if (!cs.length) throw new Error('map-assert: cannot take the bbox of an empty geometry');
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const c of cs) {
    w = Math.min(w, c[0]!);
    e = Math.max(e, c[0]!);
    s = Math.min(s, c[1]!);
    n = Math.max(n, c[1]!);
  }
  return [w, s, e, n];
}

export function bboxPolygon(b: BBox): GeoJSON.Polygon {
  const [w, s, e, n] = b;
  return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}
