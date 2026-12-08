import type { GeoInput } from '../types.js';
import { openRing, resample, signedArea } from './planar.js';
import { polygonsOf, sharedProjector, toGeometry, type Projector, type XY } from './project.js';
import type { Geometry } from 'geojson';

export interface ShapeOptions {
  /** Boundary samples. Default 256. */
  samples?: number;
  /** Harmonics kept on each side of zero. Default 32. */
  harmonics?: number;
  /** Treat a mirror image as the same shape. Default false. */
  allowReflection?: boolean;
}

export interface ShapeSimilarity {
  /** 0..1; 1 = same shape up to position, size, rotation and start vertex. */
  similarity: number;
  /** Peak normalised correlation of the two boundary spectra, 0..1. */
  correlation: number;
  /** Rotation (degrees, counter-clockwise) that best maps expected onto actual. */
  rotation: number;
  /** actual size / expected size (ratio of boundary spread). */
  scale: number;
  reflected: boolean;
}

interface Descriptor {
  /** harmonic index -> [re, im], unit energy, k = 0 removed */
  coef: Map<number, [number, number]>;
  norm: number;
}

function exteriorOfLargest(g: Geometry, proj: Projector): XY[] | null {
  let best: XY[] | null = null;
  let bestArea = 0;
  for (const rings of polygonsOf(g)) {
    const ring = openRing((rings[0] ?? []).map((p) => proj.forward(p)));
    const a = Math.abs(signedArea(ring));
    if (ring.length >= 3 && a > bestArea) {
      best = ring;
      bestArea = a;
    }
  }
  return best;
}

function describe(ring: XY[], n: number, m: number): Descriptor {
  const ccw = signedArea(ring) < 0 ? [...ring].reverse() : ring;
  const pts = resample(ccw, n, true);
  const coef = new Map<number, [number, number]>();
  let energy = 0;
  for (let k = -m; k <= m; k++) {
    if (k === 0) continue;
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j++) {
      const ang = (-2 * Math.PI * k * j) / n;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const [x, y] = pts[j]!;
      re += x * c - y * s;
      im += x * s + y * c;
    }
    re /= n;
    im /= n;
    coef.set(k, [re, im]);
    energy += re * re + im * im;
  }
  const norm = Math.sqrt(energy);
  if (norm > 0) for (const v of coef.values()) (v[0] /= norm), (v[1] /= norm);
  return { coef, norm };
}

function correlate(a: Descriptor, b: Descriptor, n: number): { rho: number; rotation: number } {
  let rho = 0;
  let rotation = 0;
  // try every start-point shift; the complex sum's magnitude is the best rotation's fit
  for (let s = 0; s < n; s++) {
    let re = 0;
    let im = 0;
    for (const [k, [ar, ai]] of a.coef) {
      const [br, bi] = b.coef.get(k)!;
      // a_k * conj(b_k) * e^{-2 pi i k s / n}
      const pr = ar * br + ai * bi;
      const pi = ai * br - ar * bi;
      const ang = (-2 * Math.PI * k * s) / n;
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      re += pr * c - pi * sn;
      im += pr * sn + pi * c;
    }
    const mag = Math.hypot(re, im);
    if (mag > rho) {
      rho = mag;
      rotation = (Math.atan2(im, re) * 180) / Math.PI;
    }
  }
  return { rho: Math.min(1, rho), rotation };
}

/**
 * Pose-invariant shape similarity from Fourier descriptors of the boundary.
 *
 * Answers "is this the same shape?" — not "is it in the same place?". Uses the exterior ring
 * of the largest polygon on each side; holes and other parts are ignored.
 */
export function shapeSimilarity(actual: GeoInput, expected: GeoInput, opts: ShapeOptions = {}): ShapeSimilarity {
  const n = opts.samples ?? 256;
  const m = Math.min(opts.harmonics ?? 32, Math.floor(n / 2) - 1);
  const a = toGeometry(actual);
  const b = toGeometry(expected);
  // each side gets its own projection centre: position must not leak into the shape
  const ra = exteriorOfLargest(a, sharedProjector(a));
  const rb = exteriorOfLargest(b, sharedProjector(b));
  if (!rb) throw new Error('map-assert: expected value contains no polygon');
  if (!ra) return { similarity: 0, correlation: 0, rotation: 0, scale: 0, reflected: false };
  const da = describe(ra, n, m);
  const db = describe(rb, n, m);
  let best = correlate(da, db, n);
  let reflected = false;
  if (opts.allowReflection) {
    const mirrored = describe(rb.map(([x, y]) => [-x, y] as XY), n, m);
    const alt = correlate(da, mirrored, n);
    if (alt.rho > best.rho) {
      best = alt;
      reflected = true;
    }
  }
  return {
    // rho is compressed near 1 (every blob's first harmonic is an ellipse); spread it out
    similarity: 1 - Math.sqrt(Math.max(0, 1 - best.rho * best.rho)),
    correlation: best.rho,
    rotation: best.rotation,
    scale: db.norm > 0 ? da.norm / db.norm : 0,
    reflected,
  };
}
