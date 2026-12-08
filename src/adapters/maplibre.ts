import type { Feature } from 'geojson';
import { mapState, type MapAdapter } from '../adapter.js';
import type { FeatureId, LayerKind, LayerState } from '../types.js';
import { lngLat, normBearing, withId, type FeatureIdOptions } from './shared.js';

export interface MapLibreAdapterOptions extends FeatureIdOptions {
  /**
   * MapLibre / Mapbox have no built-in selection. The common convention is a boolean
   * feature-state; its key is configurable here. Default `"selected"`.
   */
  selectedState?: string;
  /** Or supply the selection yourself (e.g. read it from a highlight layer's filter). */
  selection?: (map: any) => { layer?: string; source?: string; ids: FeatureId[] }[];
}

const KINDS: Record<string, LayerKind> = { raster: 'raster', hillshade: 'raster', 'color-relief': 'raster', background: 'other' };

/**
 * Works with MapLibre GL JS and Mapbox GL JS (same API surface; never imported).
 * Each *style layer* becomes a snapshot layer. Features come from inline GeoJSON source data
 * when available; for vector-tile or URL sources only the currently loaded features are
 * known, and the layer is flagged `partial`. Style-layer filters are not applied.
 */
export function mapLibreAdapter(options: MapLibreAdapterOptions = {}): MapAdapter<any> {
  const stateKey = options.selectedState ?? 'selected';
  return {
    name: 'maplibre',
    canHandle: (t): t is any => typeof t === 'object' && t !== null && typeof (t as any).getStyle === 'function' && typeof (t as any).queryRenderedFeatures === 'function',
    snapshot(map) {
      const style = map.getStyle() ?? { layers: [], sources: {} };
      const custom = options.selection?.(map);
      const cache = new Map<string, { features: Feature[]; partial: boolean }>();
      const load = (source: string, sourceLayer: string | undefined): { features: Feature[]; partial: boolean } => {
        const key = `${source}\u0000${sourceLayer ?? ''}`;
        let hit = cache.get(key);
        if (hit) return hit;
        const def = style.sources?.[source];
        const data = def?.type === 'geojson' ? def.data : undefined;
        if (data && typeof data === 'object') {
          const list: Feature[] = data.type === 'FeatureCollection' ? data.features : data.type === 'Feature' ? [data] : [{ type: 'Feature', properties: {}, geometry: data }];
          hit = { features: list.map((f) => withId(f, options.idProperty ?? def.promoteId)), partial: false };
        } else {
          const seen = new Set<string>();
          const list: Feature[] = [];
          for (const f of map.querySourceFeatures(source, sourceLayer ? { sourceLayer } : undefined) as any[]) {
            const plain = withId({ type: 'Feature', ...(f.id !== undefined ? { id: f.id } : {}), properties: f.properties ?? {}, geometry: f.geometry }, options.idProperty);
            // tiles repeat features that cross their borders
            const k = plain.id !== undefined ? String(plain.id) : undefined;
            if (k !== undefined && seen.has(k)) continue;
            if (k !== undefined) seen.add(k);
            list.push(plain);
          }
          hit = { features: list, partial: true };
        }
        cache.set(key, hit);
        return hit;
      };

      const layers: LayerState[] = (style.layers ?? []).map((l: any): LayerState => {
        const opacity = l.paint?.[`${l.type}-opacity`];
        const state: LayerState = {
          id: l.id,
          kind: KINDS[l.type] ?? (l.source ? 'vector' : 'other'),
          visible: (l.layout?.visibility ?? 'visible') !== 'none',
          opacity: typeof opacity === 'number' ? opacity : 1,
          style: { type: l.type, paint: l.paint ?? {}, layout: l.layout ?? {} },
          meta: { source: l.source, sourceLayer: l['source-layer'], filter: l.filter },
        };
        if (state.kind === 'vector' && l.source) {
          const { features, partial } = load(l.source, l['source-layer']);
          state.features = features;
          if (partial) state.partial = true;
          if (custom) {
            state.selectedIds = custom.filter((s) => s.layer === l.id || (s.layer === undefined && s.source === l.source)).flatMap((s) => s.ids);
          } else {
            state.selectedIds = features
              .filter((f) => f.id !== undefined && map.getFeatureState({ source: l.source, ...(l['source-layer'] ? { sourceLayer: l['source-layer'] } : {}), id: f.id })?.[stateKey] === true)
              .map((f) => f.id as FeatureId);
          }
        }
        return state;
      });

      const c = map.getCenter();
      const b = map.getBounds();
      return mapState({
        engine: 'maplibre',
        view: {
          center: lngLat(c.lng, c.lat),
          // GL zoom assumes 512px tiles: one level lower than the 256px convention at the same scale
          zoom: map.getZoom() + 1,
          bearing: normBearing(map.getBearing()),
          pitch: map.getPitch(),
          extent: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        },
        layers,
      });
    },
  };
}
