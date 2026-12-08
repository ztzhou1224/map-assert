import type { Feature } from 'geojson';
import type { FeatureId, LngLat } from '../types.js';

export interface FeatureIdOptions {
  /** Read feature ids from this property when the engine's own feature id is missing. */
  idProperty?: string;
}

export function withId(f: Feature, idProperty: string | undefined, fallback?: FeatureId): Feature {
  if (f.id !== undefined && f.id !== null) return f;
  const fromProp = idProperty ? (f.properties?.[idProperty] as FeatureId | undefined) : undefined;
  const id = fromProp ?? fallback;
  return id === undefined || id === null ? f : { ...f, id };
}

export const wrapLng = (lng: number): number => ((((lng + 180) % 360) + 360) % 360) - 180;
export const normBearing = (deg: number): number => ((deg % 360) + 360) % 360 || 0;
export const lngLat = (lng: number, lat: number): LngLat => [wrapLng(lng), lat];
