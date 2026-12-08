import { afterAll, beforeAll, expect, test } from 'vitest';
import ArcMap from '@arcgis/core/Map.js';
import Graphic from '@arcgis/core/Graphic.js';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer.js';
import MapView from '@arcgis/core/views/MapView.js';
import '../src/vitest.js';
import { registerAdapter, snapshot } from '../src/index.js';
import { arcgisAdapter } from '../src/adapters/arcgis.js';
import { CENTER, parcels, rect, roads } from './scenario.js';

// The application's own record of what it highlighted (ArcGIS cannot report highlights back).
const highlighted = { layer: 'parcels', ids: [] as number[] };
let off: () => void;
beforeAll(() => {
  off = registerAdapter(arcgisAdapter({ selection: () => [highlighted] }));
});
afterAll(() => off());

const esriPolygon = (g: GeoJSON.Polygon) => ({ type: 'polygon' as const, rings: g.coordinates.map((r) => [...r].reverse()), spatialReference: { wkid: 4326 } });

test('ArcGIS Maps SDK: MapView with a client-side FeatureLayer and a GraphicsLayer', async () => {
  const el = document.createElement('div');
  el.style.cssText = 'width:800px;height:600px;position:absolute;top:0;left:0';
  document.body.appendChild(el);

  const parcelLayer = new FeatureLayer({
    id: 'parcels',
    title: 'Parcels',
    objectIdField: 'OBJECTID',
    geometryType: 'polygon',
    spatialReference: { wkid: 4326 },
    fields: [
      { name: 'OBJECTID', type: 'oid' },
      { name: 'owner', type: 'string' },
      { name: 'value', type: 'double' },
    ],
    source: parcels.features.map((f) => new Graphic({ geometry: esriPolygon(f.geometry as GeoJSON.Polygon), attributes: { OBJECTID: f.id, ...f.properties } })),
  });
  const roadLayer = new GraphicsLayer({ id: 'roads', opacity: 0.5 });
  for (const f of roads.features) {
    roadLayer.add(new Graphic({ geometry: { type: 'polyline', paths: [(f.geometry as GeoJSON.LineString).coordinates], spatialReference: { wkid: 4326 } }, attributes: { id: f.id, ...f.properties } }));
  }
  const view = new MapView({ container: el, map: new ArcMap({ layers: [roadLayer, parcelLayer] }), center: CENTER, scale: 591657527.591555 / 2 ** 15, spatialReference: { wkid: 3857 }, constraints: { snapToZoom: false } });
  await view.when();
  highlighted.ids = [1, 3];

  expect(((await snapshot(view)) as any).engine).toBe('arcgis');
  await expect(view).toHaveCenter(CENTER);
  await expect(view).toHaveZoom(15);
  await expect(view).toHaveBearing(0);
  await expect(view).toHaveInView({ layer: 'parcels' });
  await expect(view).toHaveLayer('Parcels', { visible: true, kind: 'vector' });
  await expect(view).toHaveLayer('roads', { opacity: 0.5 });
  await expect(view).toHaveLayerOrder(['roads', 'parcels']);
  await expect(view).toHaveFeatureCount(3, { layer: 'parcels' });
  await expect(view).toHaveFeature(2, { layer: 'parcels', properties: { owner: 'Grace', value: 250 } });
  await expect(view).toMatchFeatures(parcels, { layer: 'parcels' });
  await expect(view).toHaveFeatureSelected(1, 3);
  await expect(view).toHaveSelection([1, 3], { layer: 'parcels' });
  await expect(view).not.toHaveFeatureSelected(2);
  await expect(view).toEqualGeometry(rect(120, 0, 100, 100), { layer: 'parcels', feature: 2, tolerance: 0.01 });
  await expect(view).toHaveArea(30_000, { layer: 'parcels' });
  await expect(view).toHavePathLength(540, { layer: 'roads' });
  await expect(view).toMatchLine(roads, { layer: 'roads', tolerance: 0.01 });

  view.rotation = 90;
  await expect(view).toHaveBearing(270);
}, 60_000);
