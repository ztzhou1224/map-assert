import type { XY } from './project.js';

export const dist = (a: XY, b: XY): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Drop the repeated closing vertex and consecutive duplicates. */
export function openRing(ring: XY[]): XY[] {
  const out: XY[] = [];
  for (const p of ring) {
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) out.pop();
  return out;
}

/** Signed area, positive when counter-clockwise. Works on open or closed rings. */
export function signedArea(ring: XY[]): number {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function pathLength(path: XY[], closed = false): number {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += dist(path[i - 1]!, path[i]!);
  if (closed && path.length > 1) s += dist(path[path.length - 1]!, path[0]!);
  return s;
}

export function pointSegmentDistance(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** `n` points evenly spaced by arc length. Closed paths do not repeat the first point. */
export function resample(path: XY[], n: number, closed = false): XY[] {
  const pts = closed ? [...path, path[0]!] : path;
  if (pts.length === 1) return Array.from({ length: n }, () => pts[0]!);
  const total = pathLength(pts);
  if (total === 0) return Array.from({ length: n }, () => pts[0]!);
  const step = total / (closed ? n : n - 1);
  const out: XY[] = [];
  let seg = 0;
  let segStart = 0;
  let segLen = dist(pts[0]!, pts[1]!);
  for (let i = 0; i < n; i++) {
    const target = Math.min(i * step, total);
    while (seg < pts.length - 2 && segStart + segLen < target) {
      segStart += segLen;
      seg++;
      segLen = dist(pts[seg]!, pts[seg + 1]!);
    }
    const t = segLen === 0 ? 0 : Math.min(1, (target - segStart) / segLen);
    const a = pts[seg]!;
    const b = pts[seg + 1]!;
    out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  }
  return out;
}

/** Insert vertices so no segment is longer than `maxSegment`. */
export function densify(path: XY[], maxSegment: number, closed = false): XY[] {
  const pts = closed ? [...path, path[0]!] : path;
  const out: XY[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const k = Math.max(1, Math.ceil(dist(a, b) / maxSegment));
    for (let j = 0; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
  }
  if (!closed && pts.length) out.push(pts[pts.length - 1]!);
  return out;
}

export function pointInRing(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

/** Even-odd test over a polygon's rings (holes excluded). */
export function pointInPolygon(p: XY, rings: XY[][]): boolean {
  let inside = false;
  for (const r of rings) if (pointInRing(p, r)) inside = !inside;
  return inside;
}
