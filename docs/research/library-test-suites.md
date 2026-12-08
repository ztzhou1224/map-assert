# What map libraries assert in their own test suites

Sources were shallow-cloned at HEAD on 2026-12-08 and only read. Paths are relative to each
repository root. ArcGIS is closed source; its notes are from documentation memory and are
*unverified*.

## OpenLayers

- Vitest + chai. Tolerance is plain `assert.approximately` (475 uses; delta 1e-9 in 106 of
  them, in map units). `test/util/equal.js` `assertArrayLikeEqual`; `test/util/xml.js`
  `assertXmlEqual` for format round-trips; `expectStyleEquals` compares styles getter by getter
  (`test/browser/spec/ol/render/canvas/style.test.js`).
- Rendering tests (`test/rendering/test.js`, 240 cases): Puppeteer screenshot → `pixelmatch`,
  fail if mismatched-pixel ratio > `tolerance` (default 0.005, per-case 0.0001–0.03). Expected
  images are generated in CI because fonts and anti-aliasing differ per platform.
- Hit tests: `map.getFeaturesAtPixel(pixel, {layerFilter, hitTolerance})` after `renderSync()`.
- Selection lives on the interaction: `select.getFeatures()` (a Collection) and
  `select.getLayer(feature)` (`test/browser/spec/ol/interaction/select.test.js`).

## Leaflet

- `spec/setup.js` chai helpers: `.nearLatLng(expected, delta = 1e-4)` (degrees, per axis),
  `.eqlLatLng`, `.near(point, delta = 1)` (pixels).
- Most asserted: `map.getZoom()` (113), `map.hasLayer()` (98), `map.getCenter()` (97),
  popup/tooltip open state, `toGeoJSON()` output.
- No selection concept and no pixel query API.

## MapLibre GL JS

- No custom matchers. `toBeCloseTo` (732 uses), `fixedLngLat(l, 9)` pre-rounding
  (`test/unit/lib/fixed.ts`). Most asserted: `getZoom` (86), `getCenter` (73), `getBearing` (60).
- Render tests (`test/integration/render/render.test.ts`): `pixelmatch` with `threshold 0.1285`,
  pass if diff ratio ≤ `allowed` (default 0.00025); compared against every `expected*.png` and
  the best one wins — multiple accepted baselines.
- Query tests: `queryRenderedFeatures` output vs `expected.json` with numbers truncated to 10
  significant figures; key-order-insensitive, array-order-sensitive.
- Selection: by convention `map.getFeatureState({source, sourceLayer, id})`
  (`src/ui/map_tests/map_feature_state.test.ts`). There is no "list features with state X".

## QGIS

- Selection is first-class and per layer: `layer.selectedFeatureIds()`, always asserted as a
  set (`tests/src/python/test_qgsvectorlayer.py`).
- Canvas: `center()`, `scale()`, `rotation()`, `extent()` — scale/extent based, no zoom.
- `assertGeometriesEqual(..., precision=14, topo_equal_check, ignore_part_order, normalize,
  explode_collections, snap_to_grid, equate_null_and_empty)` (`python/testing/__init__.py`):
  WKT at a precision, then topological equality, then sorted parts.
- `assertLayersEqual(expected, result, compare=, pk=)`: CRS equality (unless
  `ignore_crs_check`), feature count, features paired by primary key or `unordered` any-match,
  per-field `skip` / `cast` / `precision`. Processing tests drive it from YAML, and a *list* of
  expected layers means "any of".
- Images: `QgsRenderChecker` — per-channel `color_tolerance`, an absolute `allowed_mismatch`
  pixel count, a mask image raising tolerance per pixel, and `QgsMultiRenderChecker` trying
  several reference images.

## Others

- **Shapely** `assert_geometries_equal(x, y, tolerance=1e-7, normalize=False)`; `equals`
  (topological), `equals_exact`, `hausdorff_distance`, `frechet_distance`.
- **GeoPandas** `assert_geodataframe_equal(check_crs, check_less_precise, normalize, check_like)`.
- **Turf** fixture in/out GeoJSON, `truncate()` to 6 decimals before `deepEqual`.
- **JSTS** `BufferResultMatcher`: relative symmetric-difference area < 1e-3 *and* boundary
  Hausdorff ≤ distance/100 — a tolerance + similarity combination, in a library's own tests.
- **Cesium** `toEqualEpsilon`, `toPickPrimitive`, `toReadPixels({rgba, epsilon})`.
- **deck.gl** `SnapshotTestRunner` with golden images.

## Existing npm packages

| Package | Scope |
|---|---|
| `jest-geojson` (2022) | 24 validity/shape matchers; no tolerance, no map state |
| `chai-geojson` (2017) | type checks, area/length |
| `chai-leaflet` (2017) | `nearLatLng`, `zoom`, `view` for Leaflet only |
| `@mapgrab/playwright` (2025) | `toBeVisibleOnMap`, `toHaveCountOnMap`; MapLibre/Mapbox only |

No cross-engine map-state matcher library, and no Vitest-native geo matcher set, was found.

## Recurring assertion categories

| Category | Idiom | Typical tolerance |
|---|---|---|
| View centre | `nearLatLng`, `toBeCloseTo`, `approximately` | 1e-4° / 9 dp / 1e-9 map units |
| Zoom, rotation, pitch | exact, or close-to after animation | exact or 1e-6 |
| Layer stack | has layer, order, visible, opacity | exact |
| Features | count, id set, properties, `assertLayersEqual` | per-field precision |
| Geometry | exact → precision → normalised → topological → Hausdorff | 1e-7 … 6 dp |
| Selection | id-set equality | exact |
| Hit test | features at pixel | hit tolerance (px) |
| Style | paint properties, getter-by-getter | colour normalisation |
| Pixels | pixelmatch ratio, colour tolerance + mask + multiple baselines | 0.00025 … 0.03 |

## What an adapter layer must normalise

- **Coordinate order and CRS**: Leaflet is lat,lng; OpenLayers returns view-projection units
  (EPSG:3857 metres by default). Everything becomes WGS84 lng,lat.
- **Tolerance units**: the suites use degrees, metres, decimals and significant figures
  interchangeably. map-assert uses metres on the ground.
- **Zoom**: MapLibre assumes 512px tiles and reads one lower than Leaflet/OpenLayers at the
  same scale; QGIS has scale only.
- **Rotation**: OpenLayers radians, MapLibre bearing degrees, QGIS degrees, Leaflet none.
- **Ring winding, closure, start vertex; multi vs single; part order.**
- **Feature ids**: number vs string, absent ids, provider-assigned fids → an `idProperty`.
- **Selection**: native per layer (QGIS), per interaction (OpenLayers), feature-state
  convention (MapLibre), handle-only highlights (ArcGIS), nothing (Leaflet) → a pluggable
  selection strategy per adapter.
- **Vector tiles** return clipped, duplicated geometry: flag such layers as partial.
