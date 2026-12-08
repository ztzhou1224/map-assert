import type { Feature } from 'geojson';
import type { FeatureId, LayerState, MapState } from './types.js';

/**
 * Translates one engine (or one kind of GIS output) into a `MapState`.
 *
 * An adapter does not have to wrap something that renders: anything that can describe its
 * layers, features, selection and optionally a view qualifies — a headless GIS, a project
 * file, a JSON dump produced inside a desktop GIS.
 */
export interface MapAdapter<T = unknown> {
  readonly name: string;
  /** Cheap structural test: can this adapter read `target`? */
  canHandle(target: unknown): target is T;
  /** May be async for engines whose data must be queried (ArcGIS, remote services). */
  snapshot(target: T): MapState | Promise<MapState>;
}

export function isMapState(v: unknown): v is MapState {
  return typeof v === 'object' && v !== null && (v as MapState).mapAssert === 1 && Array.isArray((v as MapState).layers);
}

/** Build a snapshot by hand — handy for expected values and for custom integrations. */
export function mapState(init: { engine?: string; view?: MapState['view']; layers?: Partial<LayerState>[] }): MapState {
  return {
    mapAssert: 1,
    engine: init.engine ?? 'custom',
    ...(init.view ? { view: init.view } : {}),
    layers: (init.layers ?? []).map((l, i) => ({ id: l.id ?? `layer-${i}`, kind: l.kind ?? (l.features ? 'vector' : 'other'), visible: l.visible ?? true, opacity: l.opacity ?? 1, ...l })),
  };
}

const isGeoJSON = (v: unknown): v is GeoJSON.GeoJSON =>
  typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string' &&
  ['Feature', 'FeatureCollection', 'Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection'].includes((v as { type: string }).type);

/** Plain GeoJSON (the output of a headless GIS step) seen as a one-layer map without a view. */
export const geojsonAdapter: MapAdapter<GeoJSON.GeoJSON> = {
  name: 'geojson',
  canHandle: isGeoJSON,
  snapshot(g) {
    const features: Feature[] =
      g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : [{ type: 'Feature', properties: {}, geometry: g }];
    return mapState({ engine: 'geojson', layers: [{ id: 'geojson', kind: 'vector', features }] });
  },
};

const registry: MapAdapter[] = [];

/** Register an engine adapter. Later registrations take precedence. Returns an unregister function. */
export function registerAdapter(adapter: MapAdapter<any>): () => void {
  registry.unshift(adapter);
  return () => {
    const i = registry.indexOf(adapter);
    if (i >= 0) registry.splice(i, 1);
  };
}

/** Turn anything an adapter understands into a `MapState`. Synchronous when the adapter is. */
export function snapshot(target: unknown): MapState | Promise<MapState> {
  if (isMapState(target)) return target;
  for (const a of registry) if (a.canHandle(target)) return a.snapshot(target);
  if (geojsonAdapter.canHandle(target)) return geojsonAdapter.snapshot(target);
  const known = registry.map((a) => a.name).join(', ') || 'none';
  throw new TypeError(
    `map-assert: no adapter recognises the received value. Registered adapters: ${known}. ` +
      `Register one with registerAdapter(), or pass a MapState / GeoJSON.`,
  );
}

// ---------------------------------------------------------------- reading a MapState

/** A layer id or name. */
export type LayerRef = string;

export function findLayer(state: MapState, ref: LayerRef): LayerState | undefined {
  return state.layers.find((l) => l.id === ref) ?? state.layers.find((l) => l.name === ref);
}

export function requireLayer(state: MapState, ref: LayerRef): LayerState {
  const l = findLayer(state, ref);
  if (!l) throw new Error(`map-assert: no layer "${ref}". Layers: ${state.layers.map(layerLabel).join(', ') || '(none)'}`);
  return l;
}

export const layerLabel = (l: LayerState): string => (l.name && l.name !== l.id ? `${l.id} ("${l.name}")` : l.id);

/** Layers in scope: the named one, or every layer. */
export function layersIn(state: MapState, ref?: LayerRef): LayerState[] {
  return ref === undefined ? state.layers : [requireLayer(state, ref)];
}

export function featuresIn(state: MapState, ref?: LayerRef): Feature[] {
  return layersIn(state, ref).flatMap((l) => l.features ?? []);
}

/** Ids compare as strings so `1` and `"1"` are the same feature across engines. */
export const idKey = (id: FeatureId | undefined | null): string | undefined => (id === undefined || id === null ? undefined : String(id));

export function selectedIn(state: MapState, ref?: LayerRef): FeatureId[] {
  return layersIn(state, ref).flatMap((l) => l.selectedIds ?? []);
}
