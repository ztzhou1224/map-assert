import type { Feature, Geometry, Position } from 'geojson';
import { mapState, type MapAdapter } from '../adapter.js';
import type { BBox, FeatureId, LayerKind, LayerState } from '../types.js';
import { lngLat, normBearing, type FeatureIdOptions } from './shared.js';

export interface ArcGISSelection {
  /** Layer id or title. */
  layer: string;
  ids: FeatureId[];
}

export interface ArcGISAdapterOptions extends FeatureIdOptions {
  /**
   * Replace how selection is read. By default the adapter combines the view's
   * `selectionManager` (SDK 5.0+) with highlights recorded by `trackHighlights(view)`.
   */
  selection?: (view: any) => ArcGISSelection[] | Promise<ArcGISSelection[]>;
  /** Max features to read per queryable layer. Default 10000. */
  maxFeatures?: number;
  /**
   * Reproject a geometry to WGS84 (wkid 4326). Needed only for graphics in a spatial reference
   * other than WGS84 / Web Mercator; pass the SDK's own operator, e.g.
   * `(g) => projectOperator.execute(g, { wkid: 4326 })`. Queried layers are reprojected by the SDK.
   */
  toWGS84?: (geometry: any) => any;
}

// ---------------------------------------------------------------- highlight tracking

type HighlightLog = Map<any, Map<object, any[]>>; // layer -> live handle -> targets
const trackers = new WeakMap<object, HighlightLog>();

/**
 * Record what the application highlights, so highlights can be asserted as selection.
 *
 * A layer view's `highlight()` returns only a removable handle and the SDK offers no way to
 * list live highlights. Call this once after creating the view; it wraps `highlight()` on
 * every current and future layer view and forgets a highlight when its handle is removed.
 * Returns a function that stops tracking.
 */
export function trackHighlights(view: any): () => void {
  const log: HighlightLog = trackers.get(view) ?? new Map();
  trackers.set(view, log);
  const patched = new Map<any, any>();
  const patch = (lv: any): void => {
    if (!lv || typeof lv.highlight !== 'function' || patched.has(lv)) return;
    const original = lv.highlight;
    patched.set(lv, original);
    lv.highlight = function (target: any, ...rest: any[]) {
      const handle = original.call(this, target, ...rest);
      const key = {};
      const perLayer = log.get(lv.layer) ?? new Map<object, any[]>();
      log.set(lv.layer, perLayer);
      perLayer.set(key, Array.isArray(target) ? target : typeof target?.toArray === 'function' ? target.toArray() : [target]);
      const remove = handle?.remove?.bind(handle);
      if (handle && remove) {
        handle.remove = () => {
          perLayer.delete(key);
          return remove();
        };
      }
      return handle;
    };
  };
  view.allLayerViews?.forEach?.(patch);
  const watcher = view.allLayerViews?.on?.('change', (e: any) => e.added?.forEach(patch));
  return () => {
    watcher?.remove?.();
    for (const [lv, original] of patched) lv.highlight = original;
    trackers.delete(view);
  };
}

/** Selection per layer object: `selectionManager` plus tracked highlights. Undefined when neither exists. */
function nativeSelection(view: any): Map<any, any[]> | undefined {
  const manager = view.selectionManager;
  const log = trackers.get(view);
  if (!manager && !log) return undefined;
  const out = new Map<any, any[]>();
  const add = (layer: any, items: any[]): void => void out.set(layer, [...(out.get(layer) ?? []), ...items]);
  for (const s of manager?.selections ?? []) add(s.layer, s.selection ?? []);
  for (const [layer, handles] of log ?? []) for (const targets of handles.values()) add(layer, targets);
  return out;
}

const KINDS: Record<string, LayerKind> = {
  feature: 'vector', graphics: 'vector', geojson: 'vector', csv: 'vector', wfs: 'vector', 'ogc-feature': 'vector',
  tile: 'tile', 'vector-tile': 'tile', 'web-tile': 'tile', 'open-street-map': 'tile', wmts: 'tile',
  imagery: 'raster', 'imagery-tile': 'raster', 'map-image': 'raster', wms: 'raster', elevation: 'raster',
  group: 'group',
};

const R = 6378137;
const isMercator = (sr: any): boolean => !!sr && (sr.isWebMercator === true || [102100, 3857, 102113, 900913].includes(sr.wkid));
const isGeographic = (sr: any): boolean => !sr || sr.isWGS84 === true || sr.wkid === 4326;

function unprojector(sr: any): ((p: number[]) => Position) | null {
  if (isMercator(sr)) return ([x, y]) => [(x! / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(y! / R)) - Math.PI / 2) * (180 / Math.PI)];
  if (isGeographic(sr)) return ([x, y]) => [x!, y!];
  return null;
}

const ringArea = (r: Position[]): number => r.reduce((s, p, i) => s + (p[0]! * r[(i + 1) % r.length]![1]! - r[(i + 1) % r.length]![0]! * p[1]!), 0) / 2;
const inside = (p: Position, r: Position[]): boolean => {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i]![1]! > p[1]! !== r[j]![1]! > p[1]! && p[0]! < ((r[j]![0]! - r[i]![0]!) * (p[1]! - r[i]![1]!)) / (r[j]![1]! - r[i]![1]!) + r[i]![0]!) hit = !hit;
  }
  return hit;
};

/** Esri geometry (duck-typed) to GeoJSON in WGS84. Returns null for unsupported spatial references. */
export function esriToGeoJSON(g: any): Geometry | null {
  if (!g) return null;
  const un = unprojector(g.spatialReference);
  if (!un) return null;
  const path = (p: number[][]): Position[] => p.map(un);
  if (g.type === 'point' || (g.x !== undefined && g.y !== undefined)) return { type: 'Point', coordinates: un([g.x, g.y]) };
  if (g.type === 'multipoint' || g.points) return { type: 'MultiPoint', coordinates: path(g.points) };
  if (g.type === 'polyline' || g.paths) {
    const paths: Position[][] = g.paths.map(path);
    return paths.length === 1 ? { type: 'LineString', coordinates: paths[0]! } : { type: 'MultiLineString', coordinates: paths };
  }
  if (g.type === 'extent' || g.xmin !== undefined) {
    const [w, s] = un([g.xmin, g.ymin]);
    const [e, n] = un([g.xmax, g.ymax]);
    return { type: 'Polygon', coordinates: [[[w!, s!], [e!, s!], [e!, n!], [w!, n!], [w!, s!]]] };
  }
  if (g.type === 'polygon' || g.rings) {
    // Esri: clockwise rings are exteriors, counter-clockwise rings are holes of the exterior containing them
    const rings: Position[][] = g.rings.map(path);
    const outers = rings.filter((r) => ringArea(r) <= 0);
    const holes = rings.filter((r) => ringArea(r) > 0);
    const polys: Position[][][] = (outers.length ? outers : rings).map((r) => [r]);
    if (outers.length) for (const h of holes) (polys.find((p) => inside(h[0]!, p[0]!)) ?? polys[0]!).push(h);
    return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0]! } : { type: 'MultiPolygon', coordinates: polys };
  }
  return null;
}

/**
 * Reads an ArcGIS Maps SDK for JavaScript `MapView` or `SceneView` (the SDK is never imported).
 * Asynchronous — feature layers are queried — so `await` the matchers:
 * `await expect(view).toHaveFeatureCount(3, { layer: 'parcels' })`.
 *
 * Layers are addressed by `id` or `title`. Group layers are flattened and pass their
 * visibility down. A layer's `definitionExpression` is honoured, so hidden rows do not count.
 * Selection is read from `view.selectionManager` (SDK 5.0+) and from `trackHighlights(view)`.
 */
export function arcgisAdapter(options: ArcGISAdapterOptions = {}): MapAdapter<any> {
  return {
    name: 'arcgis',
    canHandle: (t): t is any => typeof t === 'object' && t !== null && typeof (t as any).whenLayerView === 'function' && typeof (t as any).toMap === 'function',
    async snapshot(view) {
      await view.when?.();
      const custom = (await options.selection?.(view)) ?? undefined;
      const native = custom ? undefined : nativeSelection(view);
      const layers: LayerState[] = [];
      const visit = async (collection: any, parentVisible: boolean): Promise<void> => {
        for (const l of collection?.toArray?.() ?? []) {
          const visible = parentVisible && l.visible !== false;
          if (l.type === 'group') {
            await visit(l.layers, visible);
            continue;
          }
          const state: LayerState = {
            id: String(l.id),
            ...(l.title ? { name: String(l.title) } : {}),
            kind: KINDS[l.type] ?? 'other',
            visible,
            opacity: typeof l.opacity === 'number' ? l.opacity : 1,
            meta: { type: l.type },
          };
          if (l.renderer?.type) state.style = { renderer: l.renderer.type, ...(l.renderer.field ? { field: l.renderer.field } : {}) };
          let graphics: any[] | undefined;
          let oidField: string | undefined;
          if (l.type === 'graphics') graphics = l.graphics.toArray();
          else if (state.kind === 'vector' && typeof l.queryFeatures === 'function') {
            await l.load?.();
            oidField = l.objectIdField;
            const q = l.createQuery?.() ?? {};
            Object.assign(q, { where: l.definitionExpression || '1=1', outFields: ['*'], returnGeometry: true, outSpatialReference: { wkid: 4326 }, num: options.maxFeatures ?? 10000 });
            const set = await l.queryFeatures(q);
            graphics = set.features;
            if (set.exceededTransferLimit) state.partial = true;
            if (l.definitionExpression) state.meta!.definitionExpression = l.definitionExpression;
          }
          if (graphics) {
            const toGeo = (g: any): Geometry => (esriToGeoJSON(g) ?? esriToGeoJSON(g && options.toWGS84 ? options.toWGS84(g) : null)) as Geometry;
            const sourceIds = new Map<any, FeatureId>();
            const byOid = new Map<string, FeatureId>();
            state.features = graphics.map((gr: any): Feature => {
              const attrs = { ...(gr.attributes ?? {}) };
              const oid = oidField ? attrs[oidField] : undefined;
              // an explicitly requested id property wins over the object id, which is often synthetic
              const id: FeatureId | undefined = (options.idProperty ? attrs[options.idProperty] : undefined) ?? oid ?? attrs.id ?? undefined;
              if (id !== undefined) sourceIds.set(gr, id);
              if (id !== undefined && oid !== undefined) byOid.set(String(oid), id);
              return { type: 'Feature', ...(id !== undefined ? { id } : {}), properties: attrs, geometry: toGeo(gr.geometry) };
            });
            if (custom) state.selectedIds = custom.filter((s) => s.layer === state.id || s.layer === state.name).flatMap((s) => s.ids);
            else if (native) {
              // an entry is an object id, or a Graphic (of this layer, or a query result carrying the object id)
              const ids = (native.get(l) ?? [])
                .map((t: any): FeatureId | undefined => {
                  if (typeof t !== 'object' || t === null) return byOid.get(String(t)) ?? t;
                  const oid = oidField ? t.attributes?.[oidField] : undefined;
                  return sourceIds.get(t) ?? (oid !== undefined ? byOid.get(String(oid)) ?? oid : undefined) ?? t.attributes?.[options.idProperty ?? 'id'];
                })
                .filter((id): id is FeatureId => id !== undefined && id !== null);
              state.selectedIds = [...new Map(ids.map((id) => [String(id), id])).values()];
            }
          }
          layers.push(state);
        }
      };
      await visit(view.map?.layers, true);

      const c = view.center;
      const ext = esriToGeoJSON(view.extent ? { ...extentJson(view.extent), type: 'extent' } : null);
      let extent: BBox | undefined;
      if (ext?.type === 'Polygon') {
        const r = ext.coordinates[0]!;
        extent = [r[0]![0]!, r[0]![1]!, r[2]![0]!, r[2]![1]!];
      }
      // MapView: `rotation` turns north clockwise from screen-up. SceneView: `camera.heading` is the bearing itself.
      const bearing = typeof view.rotation === 'number' ? -view.rotation : view.camera?.heading ?? 0;
      return mapState({
        engine: 'arcgis',
        view: {
          ...(c && typeof c.longitude === 'number' ? { center: lngLat(c.longitude, c.latitude) } : {}),
          ...(zoomOf(view) !== undefined ? { zoom: zoomOf(view)! } : {}),
          bearing: normBearing(bearing),
          pitch: view.camera?.tilt ?? 0,
          ...(extent ? { extent } : {}),
        },
        layers,
      });
    },
  };
}

/** Scale denominator of zoom level 0 for 256px web-mercator tiles at 96 dpi. */
const SCALE_Z0 = 591657527.591555;
/** `view.zoom` is -1 when the map has no tiled basemap; the scale always exists. */
function zoomOf(view: any): number | undefined {
  if (typeof view.zoom === 'number' && view.zoom >= 0) return view.zoom;
  if (typeof view.scale === 'number' && view.scale > 0) return Math.log2(SCALE_Z0 / view.scale);
  return undefined;
}

const extentJson = (e: any): Record<string, unknown> => ({ xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax, spatialReference: e.spatialReference });
