# map-assert

Assertions on **map state** — view, layers, features, geometry, selection — that read the same
whichever engine drew the map. Built for Vitest, and for scoring agentic GIS benchmarks: every
assertion has an exact form, a tolerance form and a similarity score.

```ts
import 'map-assert/vitest';
import { registerAdapter } from 'map-assert';
import { openLayersAdapter } from 'map-assert/adapters/openlayers';

registerAdapter(openLayersAdapter());

expect(map).toHaveCenter([7.44, 46.95], { tolerance: 50 });      // metres
expect(map).toHaveLayerOrder(['roads', 'parcels']);
expect(map).toHaveFeatureSelected(1, 2, 3);
expect(map).toMatchPolygon(expectedBuffer, { layer: 'result' }); // IoU ≥ 0.95
expect(map).toHaveSimilarShape(outline, { layer: 'result' });    // Fourier descriptors
```

The same lines run unchanged against Leaflet, OpenLayers, MapLibre GL, ArcGIS and a QGIS
project — see [`test/scenario.ts`](test/scenario.ts), which the test suite executes against the
real engines.

## How it works

```
 engine map ──adapter──▶ MapState (WGS84, GeoJSON) ──matcher──▶ Comparison { pass, score, … }
```

- An **adapter** turns an engine object into a `MapState` snapshot. It hides coordinate order,
  projections, zoom and rotation conventions, and where each engine keeps its selection.
- **Matchers** only ever see `MapState` or GeoJSON. They are pure functions returning a
  `Comparison`; the Vitest matchers are thin wrappers.

`MapState` is plain JSON, so a system that renders nothing (a headless pipeline, a desktop GIS
dumping its project) participates by producing that JSON. Plain GeoJSON is accepted directly.

| Engine | Adapter | Selection comes from |
|---|---|---|
| Leaflet | `map-assert/adapters/leaflet` | your convention: `leafletAdapter({ isSelected })` |
| OpenLayers | `map-assert/adapters/openlayers` | `Select` interactions on the map |
| MapLibre GL / Mapbox GL | `map-assert/adapters/maplibre` | feature-state `selected` (configurable) |
| ArcGIS Maps SDK for JS | `map-assert/adapters/arcgis` (async — `await` the matchers) | `view.selectionManager` (SDK 5+) and `trackHighlights(view)` |
| QGIS | [`tools/qgis_snapshot.py`](tools/qgis_snapshot.py) writes the JSON | `selectedFeatureIds()` |
| anything else | implement `MapAdapter` (two methods) | you decide |

### ArcGIS

```ts
import { arcgisAdapter, trackHighlights } from 'map-assert/adapters/arcgis';

registerAdapter(arcgisAdapter());
trackHighlights(view);                       // optional: make layerView.highlight() assertable

await expect(view).toHaveFeatureSelected(1, 3, { layer: 'Parcels' });
await expect(view).toHaveFeatureCount(2, { layer: 'parcels' });
```

- Works with `MapView` and `SceneView`; layers are addressed by `id` or `title`.
- Feature layers are read with `queryFeatures()` and honour `definitionExpression`. Group layers
  are flattened and pass their visibility down.
- Selection comes from the view's `selectionManager` (SDK 5.0+). A layer view's `highlight()`
  returns only a handle, so call `trackHighlights(view)` once if the application highlights
  directly; `arcgisAdapter({ selection })` replaces both.
- `idProperty` makes an attribute the feature id instead of the object id, which is synthetic for
  GeoJSON and CSV layers.
- Graphics in a spatial reference other than WGS84 / Web Mercator need
  `arcgisAdapter({ toWGS84: (g) => projectOperator.execute(g, SpatialReference.WGS84) })`.

## Matchers

All distances are **metres on the ground**; all options are optional.

| | Matcher | Default |
|---|---|---|
| View | `toHaveCenter(lngLat, { tolerance })` | 1 m |
| | `toHaveZoom(z, { tolerance })` — 256px-tile convention | 0.01 |
| | `toHaveBearing(deg, { tolerance })` | 0.01° |
| | `toHaveExtent(bbox, { minIoU })` | 0.95 |
| | `toHaveInView(geojson \| { layer, feature })` | |
| Layers | `toHaveLayer(idOrName, { visible, kind, opacity })` | |
| | `toHaveLayerVisible(idOrName)` | |
| | `toHaveLayerOrder([...], { exact })` — bottom to top | |
| Features | `toHaveFeatureCount(n, { layer })` | |
| | `toHaveFeature(id, { layer, properties })` | |
| | `toHaveFeatureSelected(...ids, { layer }?)` — at least these | |
| | `toHaveSelection(ids, { layer })` — exactly these | |
| | `toMatchFeatures(collection, { by, geometry, properties, minF1 })` | F1 = 1 |
| Geometry | `toEqualGeometry(g, { tolerance, strict })` — same vertices | 1 mm |
| | `toMatchPolygon(g, { minIoU, maxHausdorff })` — same area | IoU 0.95 |
| | `toMatchLine(g, { tolerance, metric: 'hausdorff' \| 'frechet' })` | 5 m |
| | `toBeNear(point, { tolerance })` | 1 m |
| | `toMatchGeometry(g)` — picks one of the three above | |
| | `toHaveSimilarShape(g, { minSimilarity })` — pose-invariant | 0.9 |
| | `toHaveArea(m², { tolerance })`, `toHavePathLength(m, { tolerance })` | 1% |
| | `toBeWithin(area, { tolerance })`, `toIntersect(g)` | |

Geometry matchers accept GeoJSON directly, or a map plus `{ layer, feature }`.
`oneOf(a, b, …)` accepts several reference answers.

### Three tiers of "equal"

```ts
expect(result).toEqualGeometry(expected);              // same vertices (1 mm)
expect(result).toMatchPolygon(expected);               // same ground, any vertices (IoU)
expect(result).toHaveSimilarShape(expected);           // same shape, anywhere, any size
```

### Scores for benchmarks

Every matcher is also a function returning a verdict *and* a 0..1 score:

```ts
import { checks } from 'map-assert';

const r = await checks.toMatchFeatures(map, expected, { layer: 'result' });
r.pass;     // strict verdict
r.score;    // partial credit (panoptic quality here; IoU, selection Jaccard, … elsewhere)
r.message;  // "2 of 3 expected features matched …"
```

## Conventions

- Coordinates are WGS84 `[lng, lat]`; adapters reproject.
- Zoom follows 256px tiles (Leaflet / OpenLayers / ArcGIS). MapLibre's zoom is one lower at the
  same scale and is converted.
- Bearing is the compass direction pointing up on screen, degrees clockwise.
- Layers are listed bottom to top.
- Feature ids compare as strings, so `1` and `"1"` are the same feature.

## Development

```sh
npm test              # unit tests + real engines in headless Chromium
npm run test:unit
npm run test:engines  # Leaflet, OpenLayers, MapLibre GL, ArcGIS
python3 test/qgis/run.py   # QGIS, needs python3-qgis
```

Background and rationale: [design](docs/design.md) · [plan for the next features](docs/plan.md) · research on
[benchmarks](docs/research/benchmarks.md), [library test suites](docs/research/library-test-suites.md)
and [similarity metrics](docs/research/similarity-metrics.md).
