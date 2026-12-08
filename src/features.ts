import type { Feature } from 'geojson';
import { idKey } from './adapter.js';
import { matchGeometry, type MatchLineOptions, type MatchPolygonOptions } from './geometry/compare.js';
import { dimensionOf, toGeometry } from './geometry/project.js';
import type { Comparison } from './types.js';

export interface NumericTolerance {
  /** Absolute tolerance. Default 1e-9. */
  abs?: number;
  /** Relative tolerance. Default 1e-6. */
  rel?: number;
}

export interface MatchFeaturesOptions {
  /**
   * How to pair received and expected features: by feature `id`, by a property, or spatially
   * (best geometry match). Default: `id` when every expected feature has one, else `geometry`.
   */
  by?: 'id' | 'geometry' | { property: string };
  /** Geometry thresholds for a pair to count as matching; `false` skips geometry. */
  geometry?: (MatchPolygonOptions & MatchLineOptions) | false;
  /**
   * `subset` (default): every expected property must be present and equal on the received
   * feature. `equal`: no extra properties either. `ignore`: properties are not compared.
   */
  properties?: 'subset' | 'equal' | 'ignore';
  numericTolerance?: NumericTolerance;
  /** Minimum F1 to pass. Default 1 (every feature matched, nothing extra). */
  minF1?: number;
}

export function valuesEqual(a: unknown, b: unknown, tol: NumericTolerance = {}): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= (tol.abs ?? 1e-9) + (tol.rel ?? 1e-6) * Math.abs(b);
  }
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => valuesEqual(v, b[i], tol));
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => valuesEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
}

/** Names of properties that differ. */
export function propertyDiff(actual: Feature['properties'], expected: Feature['properties'], mode: 'subset' | 'equal', tol?: NumericTolerance): string[] {
  const a = actual ?? {};
  const e = expected ?? {};
  const bad = Object.keys(e).filter((k) => !valuesEqual(a[k], e[k], tol));
  if (mode === 'equal') bad.push(...Object.keys(a).filter((k) => !(k in e)));
  return bad;
}

const label = (f: Feature, i: number): string => (f.id !== undefined ? `#${f.id}` : `[${i}]`);

/**
 * Compare two feature sets regardless of order. Reports object-detection style precision,
 * recall and F1; `score` is panoptic quality (sum of pair scores / (TP + ½FP + ½FN)), which
 * rewards both finding the right features and getting their geometry right.
 */
export function matchFeatures(actual: Feature[], expected: Feature[], opts: MatchFeaturesOptions = {}): Comparison {
  const minF1 = opts.minF1 ?? 1;
  const propMode = opts.properties ?? 'subset';
  const by = opts.by ?? (expected.length > 0 && expected.every((f) => f.id !== undefined) ? 'id' : 'geometry');
  const geomScore = (a: Feature, e: Feature): Comparison | null => {
    if (opts.geometry === false) return null;
    if (!e.geometry) return null;
    if (!a.geometry) return { pass: false, score: 0, metric: 'geometry', value: NaN, threshold: NaN, message: 'received feature has no geometry' };
    try {
      return matchGeometry(a, e, opts.geometry ?? {});
    } catch (err) {
      return { pass: false, score: 0, metric: 'geometry', value: NaN, threshold: NaN, message: (err as Error).message };
    }
  };

  const pairs: { a: number; e: number; cmp: Comparison | null }[] = [];
  const usedA = new Set<number>();
  const usedE = new Set<number>();

  if (by === 'geometry') {
    const cands: { a: number; e: number; cmp: Comparison }[] = [];
    expected.forEach((e, ei) => {
      const de = e.geometry ? dimensionOf(toGeometry(e)) : -1;
      actual.forEach((a, ai) => {
        if (!a.geometry || dimensionOf(toGeometry(a)) !== de) return;
        const cmp = geomScore(a, e);
        if (cmp?.pass) cands.push({ a: ai, e: ei, cmp });
      });
    });
    cands.sort((x, y) => y.cmp.score - x.cmp.score);
    for (const c of cands) {
      if (usedA.has(c.a) || usedE.has(c.e)) continue;
      usedA.add(c.a);
      usedE.add(c.e);
      pairs.push(c);
    }
  } else {
    const key = (f: Feature): string | undefined => idKey(by === 'id' ? f.id : (f.properties?.[by.property] as string | number | undefined));
    const index = new Map<string, number>();
    actual.forEach((f, i) => {
      const k = key(f);
      if (k !== undefined && !index.has(k)) index.set(k, i);
    });
    expected.forEach((e, ei) => {
      const k = key(e);
      const ai = k === undefined ? undefined : index.get(k);
      if (ai === undefined || usedA.has(ai)) return;
      usedA.add(ai);
      usedE.add(ei);
      pairs.push({ a: ai, e: ei, cmp: geomScore(actual[ai]!, e) });
    });
  }

  const mismatched: string[] = [];
  let tp = 0;
  let quality = 0;
  for (const p of pairs) {
    const a = actual[p.a]!;
    const e = expected[p.e]!;
    const reasons: string[] = [];
    if (p.cmp && !p.cmp.pass) reasons.push(p.cmp.message);
    const badProps = propMode === 'ignore' ? [] : propertyDiff(a.properties, e.properties, propMode, opts.numericTolerance);
    if (badProps.length) {
      reasons.push(`properties differ: ${badProps.map((k) => `${k} (received ${JSON.stringify(a.properties?.[k])}, expected ${JSON.stringify(e.properties?.[k])})`).join(', ')}`);
    }
    if (reasons.length) mismatched.push(`${label(e, p.e)}: ${reasons.join('; ')}`);
    else {
      tp++;
      quality += p.cmp ? p.cmp.score : 1;
    }
  }
  const missing = expected.map((f, i) => (usedE.has(i) ? null : label(f, i))).filter((x): x is string => x !== null);
  const unexpected = actual.map((f, i) => (usedA.has(i) ? null : label(f, i))).filter((x): x is string => x !== null);
  const fp = actual.length - tp;
  const fn = expected.length - tp;
  const precision = actual.length ? tp / actual.length : expected.length ? 0 : 1;
  const recall = expected.length ? tp / expected.length : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const denom = tp + fp / 2 + fn / 2;
  const pq = denom > 0 ? quality / denom : 1;
  const pass = f1 >= minF1;
  const lines = [`${tp} of ${expected.length} expected features matched (${actual.length} received); precision ${precision.toFixed(3)}, recall ${recall.toFixed(3)}, F1 ${f1.toFixed(3)} (minimum ${minF1})`];
  const list = (title: string, items: string[]): void => {
    if (items.length) lines.push(`${title}: ${items.slice(0, 10).join(by === 'geometry' && title !== 'mismatched' ? ', ' : '\n  ')}${items.length > 10 ? ` … and ${items.length - 10} more` : ''}`);
  };
  list('missing', missing);
  list('unexpected', unexpected);
  list('mismatched', mismatched);
  return { pass, score: Math.max(0, Math.min(1, pq)), metric: 'f1', value: f1, threshold: minF1, message: lines.join('\n'), details: { by, precision, recall, f1, pq, matched: tp, missing, unexpected, mismatched } };
}
