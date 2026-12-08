import GeoJSONFormat from 'ol/format/GeoJSON.js';
import { fromCircle } from 'ol/geom/Polygon.js';
import { toLonLat, transformExtent } from 'ol/proj.js';
import { getUid } from 'ol/util.js';
import type { Feature } from 'geojson';
import { mapState, type MapAdapter } from '../adapter.js';
import type { FeatureId, LayerState } from '../types.js';
import { lngLat, normBearing, withId, type FeatureIdOptions } from './shared.js';

export interface OpenLayersAdapterOptions extends FeatureIdOptions {
  /**
   * Override how selection is read. By default every `Select` interaction on the map is
   * inspected (`select.getFeatures()`), which is where OpenLayers keeps selection.
   * Return the selected OpenLayers features.
   */
  selection?: (map: any) => any[];
}

const isSelect = (i: any): boolean => typeof i?.getFeatures === 'function' && typeof i?.getLayer === 'function' && typeof i?.getHitTolerance === 'function';

/**
 * Layers are named by their `id`, `name` or `title` property (`new VectorLayer({ properties: { id } })`).
 * Coordinates are reprojected from the view projection to WGS84.
 */
export function openLayersAdapter(options: OpenLayersAdapterOptions = {}): MapAdapter<any> {
  return {
    name: 'openlayers',
    canHandle: (t): t is any => typeof t === 'object' && t !== null && typeof (t as any).getView === 'function' && typeof (t as any).getLayers === 'function' && typeof (t as any).getInteractions === 'function',
    snapshot(map) {
      const view = map.getView();
      const proj = view.getProjection();
      const fmt = new GeoJSONFormat({ featureProjection: proj, dataProjection: 'EPSG:4326' });

      const selected: any[] = options.selection
        ? options.selection(map)
        : map.getInteractions().getArray().filter(isSelect).flatMap((s: any) => s.getFeatures().getArray());
      const selectedSet = new Set(selected);

      const toFeature = (f: any): Feature => {
        let src = f;
        const g = f.getGeometry?.();
        if (g?.getType?.() === 'Circle') {
          // GeoJSON has no circle: approximate with a 64-gon
          src = f.clone();
          src.setId(f.getId());
          src.setGeometry(fromCircle(g, 64));
        }
        const out = fmt.writeFeatureObject(src) as Feature;
        if (out.properties === null) out.properties = {};
        return withId(out, options.idProperty);
      };

      const layers: LayerState[] = [];
      const walk = (collection: any): void => {
        for (const l of collection.getArray()) {
          if (typeof l.getLayers === 'function') {
            walk(l.getLayers());
            continue;
          }
          const source = l.getSource?.();
          const id = String(l.get('id') ?? l.get('name') ?? l.get('title') ?? `ol-${getUid(l)}`);
          const name = l.get('name') ?? l.get('title');
          const state: LayerState = {
            id,
            ...(name !== undefined ? { name: String(name) } : {}),
            kind: typeof source?.getFeatures === 'function' ? 'vector' : typeof source?.getTileGrid === 'function' ? 'tile' : source ? 'raster' : 'other',
            visible: l.getVisible(),
            opacity: l.getOpacity(),
            meta: { zIndex: l.getZIndex() },
          };
          if (typeof source?.getFeatures === 'function') {
            const olFeatures: any[] = source.getFeatures();
            state.features = olFeatures.map(toFeature);
            const ids: FeatureId[] = [];
            olFeatures.forEach((f, i) => {
              const fid = state.features![i]!.id;
              if (selectedSet.has(f) && fid !== undefined) ids.push(fid);
            });
            state.selectedIds = ids;
          }
          layers.push(state);
        }
      };
      walk(map.getLayers());
      // draw order: zIndex first, then position in the collection (stable sort)
      const z = (l: LayerState): number => (l.meta?.zIndex as number | undefined) ?? 0;
      layers.sort((a, b) => z(a) - z(b));

      const center = view.getCenter();
      const size = map.getSize();
      const ll = center ? toLonLat(center, proj) : undefined;
      const extent = size && center && view.getResolution() !== undefined ? transformExtent(view.calculateExtent(size), proj, 'EPSG:4326') : undefined;
      return mapState({
        engine: 'openlayers',
        view: {
          ...(ll ? { center: lngLat(ll[0]!, ll[1]!) } : {}),
          ...(view.getZoom() !== undefined ? { zoom: view.getZoom() } : {}),
          // OpenLayers rotates the map clockwise by `rotation` radians, i.e. bearing = -rotation
          bearing: normBearing((-view.getRotation() * 180) / Math.PI),
          pitch: 0,
          ...(extent ? { extent: extent as [number, number, number, number] } : {}),
        },
        layers,
      });
    },
  };
}
