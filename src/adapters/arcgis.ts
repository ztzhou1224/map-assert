import type { Feature, Geometry, Position } from 'geojson';
import { mapState, type MapAdapter } from '../adapter.js';
import type { BBox, FeatureId, LayerKind, LayerState } from '../types.js';
import { lngLat, normBearing, withId, type FeatureIdOptions } from './shared.js';

export interface ArcGISAdapterOptions extends FeatureIdOptions {
  /**
   * ArcGIS exposes highlights only as removable handles, so selection cannot be read back
   * from a view. Supply it from wherever the application keeps it (object ids per layer).
   */
  selection?: (view: any) => { layer: string; ids: FeatureId[] }[] | Promise<{ layer: string; ids: FeatureId[] }[]>;
  /** Max features to read per queryable layer. Default 10000. */
  maxFeatures?: number;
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
 * Reads an ArcGIS Maps SDK for JavaScript `MapView` / `SceneView` (never imported).
 * Asynchronous — feature layers are queried — so `await` the matchers:
 * `await expect(view).toHaveFeatureCount(3, { layer: 'parcels' })`.
 */
export function arcgisAdapter(options: ArcGISAdapterOptions = {}): MapAdapter<any> {
  return {
    name: 'arcgis',
    canHandle: (t): t is any => typeof t === 'object' && t !== null && typeof (t as any).whenLayerView === 'function' && typeof (t as any).toMap === 'function',
    async snapshot(view) {
      await view.when?.();
      const selection = (await options.selection?.(view)) ?? undefined;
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
            state.features = graphics.map((gr: any): Feature => {
              const attrs = { ...(gr.attributes ?? {}) };
              const oid = oidField ? attrs[oidField] : undefined;
              return withId({ type: 'Feature', ...(oid !== undefined ? { id: oid } : {}), properties: attrs, geometry: esriToGeoJSON(gr.geometry) as Geometry }, options.idProperty ?? 'id');
            });
            if (selection) state.selectedIds = selection.filter((s) => s.layer === state.id || s.layer === state.name).flatMap((s) => s.ids);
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
      const rotation = view.rotation ?? (view.camera ? -view.camera.heading : 0);
      return mapState({
        engine: 'arcgis',
        view: {
          ...(c && typeof c.longitude === 'number' ? { center: lngLat(c.longitude, c.latitude) } : {}),
          ...(zoomOf(view) !== undefined ? { zoom: zoomOf(view)! } : {}),
          // MapView.rotation turns north clockwise from screen-up, i.e. bearing = -rotation
          bearing: normBearing(-rotation),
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
