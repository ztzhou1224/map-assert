import type { Feature, FeatureCollection, Geometry } from 'geojson';

/** `[longitude, latitude]` in WGS84 degrees (GeoJSON order). */
export type LngLat = [number, number];
/** `[west, south, east, north]` in WGS84 degrees. */
export type BBox = [number, number, number, number];
export type FeatureId = string | number;

/**
 * Engine-neutral description of the camera.
 * Every adapter converts its engine's native values to these conventions.
 */
export interface ViewState {
  center?: LngLat;
  /** Web-mercator zoom for 256px tiles (OpenLayers / Leaflet / ArcGIS convention). MapLibre zoom + 1. */
  zoom?: number;
  /** Compass direction that is "up" on screen, degrees clockwise from north, in [0, 360). */
  bearing?: number;
  /** Camera tilt in degrees, 0 = looking straight down. */
  pitch?: number;
  /** Visible extent. For rotated or pitched views this is the bounding box of the visible area. */
  extent?: BBox;
}

export type LayerKind = 'vector' | 'raster' | 'tile' | 'group' | 'other';

export interface LayerState {
  id: string;
  name?: string;
  kind: LayerKind;
  visible: boolean;
  /** 0..1 */
  opacity: number;
  /** Features in WGS84. Absent when the layer has no feature data (rasters, basemaps). */
  features?: Feature[];
  /** True when `features` is known to be only part of the data (e.g. only loaded vector tiles). */
  partial?: boolean;
  /** Ids of selected / highlighted features of this layer. */
  selectedIds?: FeatureId[];
  /** Engine-neutral style summary when the adapter can provide one; otherwise raw engine values. */
  style?: Record<string, unknown>;
  /** Anything engine specific that does not fit the model. */
  meta?: Record<string, unknown>;
}

/** Normalized snapshot of a map. Layers are ordered bottom to top (draw order). */
export interface MapState {
  /** Marker so snapshots can be recognised when passed around as plain JSON. */
  readonly mapAssert: 1;
  engine: string;
  view?: ViewState;
  layers: LayerState[];
}

/** Anything a geometry matcher accepts. Collections are treated as the union of their members. */
export type GeoInput = Geometry | Feature | FeatureCollection | Feature[];

/** Result of every comparison: a verdict plus a continuous score usable for partial credit. */
export interface Comparison {
  pass: boolean;
  /** 0..1, 1 = identical under the metric. */
  score: number;
  /** Name of the metric that produced the verdict. */
  metric: string;
  /** Raw metric value (metres, ratio, ...). */
  value: number;
  /** Threshold `value` was tested against. */
  threshold: number;
  /** Human readable explanation. */
  message: string;
  details?: Record<string, unknown>;
}
