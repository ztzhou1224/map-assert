import type { Feature } from 'geojson';
import { mapState, type MapAdapter } from '../adapter.js';
import type { FeatureId, LayerState } from '../types.js';
import { lngLat, withId, type FeatureIdOptions } from './shared.js';

// Structural types: the adapter never imports Leaflet, so it works with any 1.x / 2.x build.
interface LLayer {
  options?: Record<string, any>;
  _leaflet_id?: number;
  feature?: Feature;
  toGeoJSON?: (precision?: number | false) => any;
  getLayers?: () => LLayer[];
  getTileUrl?: unknown;
  _url?: string;
  getElement?: () => unknown;
}
interface LMap {
  getCenter(): { lat: number; lng: number };
  getZoom(): number;
  getBounds(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  eachLayer(fn: (l: LLayer) => void): void;
  getContainer(): unknown;
  latLngToLayerPoint: unknown;
}

export interface LeafletAdapterOptions extends FeatureIdOptions {
  /**
   * Leaflet has no selection concept, so the application's convention must be supplied:
   * return true for layers that are "selected" (e.g. by a style or a flag you set).
   */
  isSelected?: (layer: any, feature: Feature) => boolean;
}

/**
 * Layers added directly to the map become layers of the snapshot: a `L.geoJSON` / feature
 * group yields one layer with its features, a lone marker or path a one-feature layer.
 * Name a layer by passing `{ id }` or `{ name }` in its Leaflet options.
 */
export function leafletAdapter(options: LeafletAdapterOptions = {}): MapAdapter<LMap> {
  return {
    name: 'leaflet',
    canHandle: (t): t is LMap => typeof t === 'object' && t !== null && typeof (t as LMap).eachLayer === 'function' && typeof (t as LMap).latLngToLayerPoint === 'function',
    snapshot(map) {
      const all: LLayer[] = [];
      map.eachLayer((l) => all.push(l));
      const children = new Set<LLayer>();
      const collect = (g: LLayer): void => {
        for (const c of g.getLayers?.() ?? []) {
          children.add(c);
          collect(c);
        }
      };
      all.forEach(collect);
      const leaves = (l: LLayer): LLayer[] => (l.getLayers ? l.getLayers().flatMap(leaves) : [l]);

      const layers: LayerState[] = [];
      for (const l of all) {
        if (children.has(l)) continue;
        const id = String(l.options?.id ?? l.options?.name ?? `leaflet-${l._leaflet_id}`);
        const base = { id, ...(l.options?.name ? { name: String(l.options.name) } : {}), visible: true, opacity: Number(l.options?.opacity ?? 1) };
        if (typeof l.getTileUrl === 'function' || (typeof l._url === 'string' && !l.toGeoJSON)) {
          layers.push({ ...base, kind: typeof l.getTileUrl === 'function' ? 'tile' : 'raster', meta: { url: l._url } });
          continue;
        }
        if (!l.toGeoJSON) {
          layers.push({ ...base, kind: 'other' });
          continue;
        }
        const features: Feature[] = [];
        const selectedIds: FeatureId[] = [];
        for (const leaf of leaves(l)) {
          if (!leaf.toGeoJSON) continue;
          // precision false: Leaflet otherwise rounds coordinates to 6 decimals (~0.1 m)
          const raw = leaf.toGeoJSON(false) as Feature;
          if (raw?.type !== 'Feature') continue;
          const f = withId(raw, options.idProperty, leaf.options?.id);
          features.push(f);
          if (options.isSelected?.(leaf, f) && f.id !== undefined) selectedIds.push(f.id);
        }
        layers.push({ ...base, kind: 'vector', features, ...(options.isSelected ? { selectedIds } : {}) });
      }
      const c = map.getCenter();
      const b = map.getBounds();
      return mapState({
        engine: 'leaflet',
        view: { center: lngLat(c.lng, c.lat), zoom: map.getZoom(), bearing: 0, pitch: 0, extent: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] },
        layers,
      });
    },
  };
}
