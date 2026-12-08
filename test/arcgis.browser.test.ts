import { afterEach, describe, expect, test } from 'vitest';
import ArcMap from '@arcgis/core/Map.js';
import Camera from '@arcgis/core/Camera.js';
import Graphic from '@arcgis/core/Graphic.js';
import SpatialReference from '@arcgis/core/geometry/SpatialReference.js';
import type Point from '@arcgis/core/geometry/Point.js';
import * as projectOperator from '@arcgis/core/geometry/operators/projectOperator.js';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import GeoJSONLayer from '@arcgis/core/layers/GeoJSONLayer.js';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer.js';
import GroupLayer from '@arcgis/core/layers/GroupLayer.js';
import MapView from '@arcgis/core/views/MapView.js';
import SceneView from '@arcgis/core/views/SceneView.js';
import '../src/vitest.js';
import { registerAdapter, snapshot, type MapState } from '../src/index.js';
import { arcgisAdapter, trackHighlights, type ArcGISAdapterOptions } from '../src/adapters/arcgis.js';
import { CENTER, parcels, rect, roads } from './scenario.js';

const cleanup: (() => void)[] = [];
afterEach(() => cleanup.splice(0).forEach((f) => f()));
const use = (options?: ArcGISAdapterOptions): void => void cleanup.push(registerAdapter(arcgisAdapter(options)));

function container(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cssText = 'width:800px;height:600px;position:absolute;top:0;left:0';
  document.body.appendChild(el);
  cleanup.push(() => el.remove());
  return el;
}

const esriPolygon = (g: GeoJSON.Polygon) => ({ type: 'polygon' as const, rings: g.coordinates.map((r) => [...r].reverse()), spatialReference: { wkid: 4326 } });

const parcelLayer = (extra: Record<string, unknown> = {}): FeatureLayer =>
  new FeatureLayer({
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
    ...extra,
  });

function roadLayer(): GraphicsLayer {
  const layer = new GraphicsLayer({ id: 'roads', opacity: 0.5 });
  for (const f of roads.features) {
    layer.add(new Graphic({ geometry: { type: 'polyline', paths: [(f.geometry as GeoJSON.LineString).coordinates], spatialReference: { wkid: 4326 } }, attributes: { id: f.id, ...f.properties } }));
  }
  return layer;
}

const Z15 = 591657527.591555 / 2 ** 15;
async function mapView(layers: any[]): Promise<MapView> {
  const view = new MapView({ container: container(), map: new ArcMap({ layers }), center: CENTER, scale: Z15, spatialReference: { wkid: 3857 }, constraints: { snapToZoom: false } });
  cleanup.push(() => view.destroy());
  await view.when();
  return view;
}

describe('ArcGIS Maps SDK', () => {
  test('MapView satisfies the shared scenario, selection read from the selection manager', async () => {
    use();
    const layer = parcelLayer();
    const view = await mapView([roadLayer(), layer]);
    view.selectionManager.replace(layer, [1, 3]);

    expect(((await snapshot(view)) as MapState).engine).toBe('arcgis');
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
    await expect(view).toHaveSelection([], { layer: 'roads' });
    await expect(view).not.toHaveFeatureSelected(2);
    await expect(view).toEqualGeometry(rect(120, 0, 100, 100), { layer: 'parcels', feature: 2, tolerance: 0.01 });
    await expect(view).toHaveArea(30_000, { layer: 'parcels' });
    await expect(view).toHavePathLength(540, { layer: 'roads' });
    await expect(view).toMatchLine(roads, { layer: 'roads', tolerance: 0.01 });

    view.selectionManager.clear();
    await expect(view).toHaveSelection([]);
    view.rotation = 90;
    await expect(view).toHaveBearing(270);
  }, 60_000);

  test('trackHighlights() makes layerView.highlight() visible as selection', async () => {
    use();
    const layer = parcelLayer();
    const lines = roadLayer();
    const view = await mapView([lines, layer]);
    const stop = trackHighlights(view);
    const parcelView = await view.whenLayerView(layer);
    const roadView = await view.whenLayerView(lines);

    const byId = parcelView.highlight([2, 3]);
    const byGraphic = roadView.highlight(lines.graphics.getItemAt(0)!);
    await expect(view).toHaveSelection([2, 3], { layer: 'parcels' });
    await expect(view).toHaveSelection(['main-st'], { layer: 'roads' });

    const second = parcelView.highlight(1);
    await expect(view).toHaveSelection([1, 2, 3], { layer: 'parcels' });
    byId.remove();
    await expect(view).toHaveSelection([1], { layer: 'parcels' });
    second.remove();
    byGraphic.remove();
    await expect(view).toHaveSelection([]);

    // a layer added later is tracked too
    const late = new GraphicsLayer({ id: 'late' });
    const g = new Graphic({ geometry: { type: 'point', longitude: CENTER[0], latitude: CENTER[1] }, attributes: { id: 'p1' } });
    late.add(g);
    view.map!.add(late);
    (await view.whenLayerView(late)).highlight(g);
    await expect(view).toHaveFeatureSelected('p1', { layer: 'late' });

    stop();
    parcelView.highlight(2);
    await expect(view).not.toHaveFeatureSelected(2, { layer: 'parcels' });
  }, 60_000);

  test('a selection callback overrides the built-in sources', async () => {
    use({ selection: () => [{ layer: 'Parcels', ids: [2] }] });
    const layer = parcelLayer();
    const view = await mapView([layer]);
    view.selectionManager.replace(layer, [1, 3]);
    await expect(view).toHaveSelection([2]);
  }, 60_000);

  test('group layers, definition expressions and GeoJSON layers', async () => {
    use({ idProperty: 'name' });
    const url = URL.createObjectURL(new Blob([JSON.stringify(roads)], { type: 'application/json' }));
    cleanup.push(() => URL.revokeObjectURL(url));
    const geojson = new GeoJSONLayer({ id: 'roads-geojson', url });
    const hiddenGroup = new GroupLayer({ id: 'drafts', visible: false, layers: [new GraphicsLayer({ id: 'sketch' })] });
    const filtered = parcelLayer({ definitionExpression: 'value > 80' });
    const view = await mapView([geojson, hiddenGroup, filtered]);

    await expect(view).toHaveLayerOrder(['roads-geojson', 'sketch', 'parcels'], { exact: true });
    await expect(view).toHaveLayer('sketch', { visible: false }); // inherits the group's visibility
    await expect(view).not.toHaveLayer('drafts'); // groups are flattened
    await expect(view).toHaveFeatureCount(2, { layer: 'parcels' }); // 100.5 and 250; 75.25 is filtered out
    await expect(view).not.toHaveFeature(3, { layer: 'parcels' });
    await expect(view).toHaveFeatureCount(1, { layer: 'roads-geojson' });
    await expect(view).toHaveFeature('Main St', { layer: 'roads-geojson' }); // id taken from the `name` property
    await expect(view).toMatchLine(roads, { layer: 'roads-geojson', tolerance: 0.01 });
  }, 60_000);

  test('graphics in another spatial reference are reprojected through the toWGS84 hook', async () => {
    await projectOperator.load();
    const wgs = { type: 'point' as const, longitude: CENTER[0], latitude: CENTER[1], spatialReference: { wkid: 4326 } };
    const lv95 = projectOperator.execute(new Graphic({ geometry: wgs }).geometry!, new SpatialReference({ wkid: 2056 })) as Point;
    expect(lv95.x).toBeGreaterThan(2_000_000); // Swiss LV95 eastings

    const layer = new GraphicsLayer({ id: 'survey' });
    layer.add(new Graphic({ geometry: lv95, attributes: { id: 'bench' } }));
    const view = await mapView([layer]);

    use();
    const without = (await snapshot(view)) as MapState;
    expect(without.layers[0]!.features![0]!.geometry).toBeNull();

    use({ toWGS84: (g) => projectOperator.execute(g, SpatialReference.WGS84) });
    await expect(view).toBeNear(CENTER, { layer: 'survey', tolerance: 0.5 });
  }, 60_000);

  test('SceneView: centre, heading and tilt come from the camera', async () => {
    use();
    const layer = parcelLayer();
    const view = new SceneView({
      container: container(),
      map: new ArcMap({ layers: [layer] }),
      camera: { position: { longitude: CENTER[0], latitude: CENTER[1], z: 2000 }, heading: 0, tilt: 0 },
    });
    cleanup.push(() => view.destroy());
    await view.when();
    const s = (await snapshot(view)) as MapState;
    expect(s.engine).toBe('arcgis');
    await expect(view).toHaveCenter(CENTER, { tolerance: 5 });
    await expect(view).toHaveBearing(0, { tolerance: 0.5 });
    expect(s.view!.pitch).toBeCloseTo(0, 0);
    await expect(view).toHaveFeatureCount(3, { layer: 'parcels' });

    await view.goTo(new Camera({ position: { longitude: CENTER[0], latitude: CENTER[1], z: 2000 }, heading: 90, tilt: 45 }), { animate: false });
    await expect(view).toHaveBearing(90, { tolerance: 0.5 });
    expect(((await snapshot(view)) as MapState).view!.pitch).toBeCloseTo(45, 0);
  }, 90_000);
});
