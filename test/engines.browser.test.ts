import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import L from 'leaflet';
import maplibregl from 'maplibre-gl';
import OlMap from 'ol/Map.js';
import View from 'ol/View.js';
import GeoJSONFormat from 'ol/format/GeoJSON.js';
import Select from 'ol/interaction/Select.js';
import VectorLayer from 'ol/layer/Vector.js';
import { fromLonLat } from 'ol/proj.js';
import VectorSource from 'ol/source/Vector.js';
import '../src/vitest.js';
import { registerAdapter, snapshot } from '../src/index.js';
import { leafletAdapter } from '../src/adapters/leaflet.js';
import { mapLibreAdapter } from '../src/adapters/maplibre.js';
import { openLayersAdapter } from '../src/adapters/openlayers.js';
import { CENTER, parcels, roads, scenarioAssertions } from './scenario.js';

function container(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = 'width:800px;height:600px;position:absolute;top:0;left:0';
  document.body.appendChild(el);
  return el;
}

const off: (() => void)[] = [];
beforeAll(() => {
  off.push(
    registerAdapter(leafletAdapter({ isSelected: (layer) => layer.options.color === 'yellow' })),
    registerAdapter(openLayersAdapter()),
    registerAdapter(mapLibreAdapter()),
  );
});
afterAll(() => off.forEach((f) => f()));

describe('the same scenario, asserted identically on every engine', () => {
  test('Leaflet', () => {
    const map = L.map(container(), { center: [CENTER[1], CENTER[0]], zoom: 15, zoomAnimation: false });
    L.geoJSON(roads, { id: 'roads' } as L.GeoJSONOptions).addTo(map);
    L.geoJSON(parcels, {
      id: 'parcels',
      // this app's convention: selected parcels are drawn yellow
      style: (f) => ({ color: [1, 3].includes(f!.id as number) ? 'yellow' : 'blue' }),
    } as L.GeoJSONOptions).addTo(map);
    scenarioAssertions(map);
    expect((snapshot(map) as any).engine).toBe('leaflet');
  });

  test('OpenLayers', () => {
    const fmt = new GeoJSONFormat({ featureProjection: 'EPSG:3857' });
    const layer = (id: string, fc: GeoJSON.FeatureCollection) => new VectorLayer({ properties: { id }, source: new VectorSource({ features: fmt.readFeatures(fc) }) });
    const parcelLayer = layer('parcels', parcels);
    const map = new OlMap({ target: container(), layers: [layer('roads', roads), parcelLayer], view: new View({ center: fromLonLat(CENTER), zoom: 15 }) });
    const select = new Select();
    map.addInteraction(select);
    const src = parcelLayer.getSource()!;
    select.getFeatures().extend([src.getFeatureById(1)!, src.getFeatureById(3)!]);
    scenarioAssertions(map);
    expect((snapshot(map) as any).engine).toBe('openlayers');
  });

  test('MapLibre GL', async () => {
    const map = new maplibregl.Map({
      container: container(),
      center: CENTER,
      zoom: 14, // GL zoom 14 == zoom 15 in the 256px-tile convention
      style: {
        version: 8,
        sources: { roads: { type: 'geojson', data: roads }, parcels: { type: 'geojson', data: parcels } },
        layers: [
          { id: 'roads', type: 'line', source: 'roads' },
          { id: 'parcels', type: 'fill', source: 'parcels' },
        ],
      },
    });
    await map.once('load');
    map.setFeatureState({ source: 'parcels', id: 1 }, { selected: true });
    map.setFeatureState({ source: 'parcels', id: 3 }, { selected: true });
    scenarioAssertions(map);
    expect((snapshot(map) as any).engine).toBe('maplibre');
  });
});

describe('engine conventions are normalised', () => {
  test('OpenLayers rotation (radians, clockwise map rotation) becomes a compass bearing', () => {
    const map = new OlMap({ target: container(), layers: [], view: new View({ center: fromLonLat(CENTER), zoom: 10, rotation: Math.PI / 2 }) });
    expect(map).toHaveBearing(270);
  });

  test('MapLibre bearing and zoom', async () => {
    const map = new maplibregl.Map({ container: container(), center: CENTER, zoom: 9, bearing: 270, style: { version: 8, sources: {}, layers: [] } });
    await map.once('load');
    expect(map).toHaveBearing(270);
    expect(map).toHaveZoom(10);
  });

  test('OpenLayers and MapLibre report the same extent for the same view', async () => {
    const ol = new OlMap({ target: container(), layers: [], view: new View({ center: fromLonLat(CENTER), zoom: 12 }) });
    const gl = new maplibregl.Map({ container: container(), center: CENTER, zoom: 11, style: { version: 8, sources: {}, layers: [] } });
    await gl.once('load');
    const extent = (snapshot(ol) as any).view.extent;
    expect(gl).toHaveExtent(extent, { minIoU: 0.999 });
  });

  test('layer visibility and opacity', () => {
    const hidden = new VectorLayer({ properties: { id: 'hidden' }, visible: false, opacity: 0.4, source: new VectorSource() });
    const map = new OlMap({ target: container(), layers: [hidden], view: new View({ center: [0, 0], zoom: 2 }) });
    expect(map).toHaveLayer('hidden', { visible: false, opacity: 0.4, kind: 'vector' });
    expect(map).not.toHaveLayerVisible('hidden');
  });
});
