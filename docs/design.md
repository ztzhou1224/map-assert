# map-assert design

## Goal

A benchmark for agentic GIS systems needs to decide, programmatically, whether the map an
agent produced is right. The agent may have worked in ArcGIS, QGIS, a web map, or a script —
so the check has to be independent of both the engine and the route taken.

Research summary (details under [`research/`](research)):

- **Benchmarks** mostly check files, tool-call traces or a VLM's opinion of a screenshot.
  Only two inspect live application state, each for one engine. The best deterministic checker
  (GISAgentBench) converged on: reproject, match features by key not order, IoU / distance
  thresholds, and a partial-credit score beside the strict verdict.
- **Map libraries' own tests** assert the same handful of things everywhere — centre, zoom,
  layer presence and order, feature ids, geometry with a tolerance, selection as an id set —
  but each with its own units and conventions. No cross-engine matcher library exists.
- **Similarity** needs more than one number: IoU answers "same ground", Hausdorff "everywhere
  within X m", Fourier descriptors "same shape, wherever".

## Architecture

```
 Leaflet ─┐
 OpenLayers ─┤                          ┌─ view matchers
 MapLibre ─┼─ MapAdapter.snapshot() ─▶ MapState ─┼─ layer / feature / selection matchers ─▶ Comparison
 ArcGIS ─┤     (sync or async)        (JSON)   └─ geometry matchers ◀─ GeoJSON
 QGIS dump ─┘                                                       { pass, score, metric, value, threshold, message }
```

### MapState

```ts
interface MapState {
  mapAssert: 1;
  engine: string;
  view?: { center?: [lng, lat]; zoom?: number; bearing?: number; pitch?: number; extent?: BBox };
  layers: LayerState[];              // bottom → top
}
interface LayerState {
  id: string; name?: string;
  kind: 'vector' | 'raster' | 'tile' | 'group' | 'other';
  visible: boolean; opacity: number;
  features?: GeoJSON.Feature[];      // WGS84
  partial?: boolean;                 // only loaded features are known (vector tiles, paging)
  selectedIds?: FeatureId[];         // undefined = the adapter cannot know
  style?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}
```

Decisions:

- **A snapshot, not a live facade.** Matchers never call the engine, so they are trivially
  engine-neutral and the snapshot can cross a process boundary (a browser page, a QGIS
  process, a VM running a computer-use agent). This is what lets non-rendering systems join.
- **GeoJSON in WGS84 as the geometry model.** Every engine can produce it; nothing new to learn.
- **`selectedIds: undefined` ≠ `[]`.** Asking about selection when the adapter cannot know
  throws instead of passing `.not` assertions by accident.
- **Everything optional in `view`.** A headless result has layers but no camera; view matchers
  then throw a clear error.

### Adapters

```ts
interface MapAdapter<T> {
  name: string;
  canHandle(target: unknown): target is T;        // duck-typed
  snapshot(target: T): MapState | Promise<MapState>;
}
```

`registerAdapter()` adds one to a registry consulted by every matcher. Adapters are
duck-typed and do not import their engine (OpenLayers is the exception: its format and
projection helpers are needed, so `ol` is an optional peer dependency).

What each adapter normalises:

| | Leaflet | OpenLayers | MapLibre GL | ArcGIS JS | QGIS |
|---|---|---|---|---|---|
| Coordinates | lat,lng → lng,lat | view projection → WGS84 | — | view SR → WGS84 | layer CRS → WGS84 |
| Zoom | as is | as is | + 1 (512px tiles) | `zoom`, or from `scale` | from map units/pixel (EPSG:3857 only) |
| Bearing | 0 | −rotation (rad) | as is | −rotation | −rotation |
| Layer | each layer added to the map | each non-group layer, by zIndex | each style layer | each non-group layer | layer-tree nodes, reversed |
| Features | `toGeoJSON()` | `source.getFeatures()` | inline GeoJSON source, else loaded tiles (`partial`) | `graphics` / `queryFeatures()` | `getFeatures()` |
| Selection | `isSelected` callback | `Select` interactions | feature-state key | `selectionManager` + tracked highlights | `selectedFeatureIds()` |

Selection is the least uniform concept across engines: only QGIS, OpenLayers and ArcGIS 5
(`selectionManager`) can report it natively. ArcGIS highlights made through a layer view are
handle-only, so `trackHighlights(view)` wraps `highlight()` to record them. Where an engine has none, the adapter takes the application's convention as an
option rather than guessing.

### Comparisons

Each check is a pure function `(received, …args) → Comparison`. `pass` is the strict verdict;
`score` ∈ [0, 1] is continuous for partial credit; `value` keeps the raw metric in physical
units. `map-assert/vitest` wraps the same functions with `expect.extend`, so tests and
benchmark scoring cannot drift apart.

The equality ladder for geometry:

1. `toEqualGeometry` — same vertices within a tolerance in metres; winding, start vertex, ring
   closure, part order and Polygon-vs-MultiPolygon are ignored unless `strict`.
2. `toMatchPolygon` / `toMatchLine` / `toBeNear` — same ground regardless of how it was
   digitised: IoU; Hausdorff or Fréchet distance; geodesic distance.
3. `toHaveSimilarShape` — Fourier descriptor correlation, invariant to position, size,
   rotation, start vertex and vertex density.

`toMatchFeatures` pairs features by id, by a key property or spatially, never by position,
and reports precision / recall / F1 with panoptic quality as the score.

All planar maths happens in a Lambert azimuthal equal-area plane centred on the data being
compared, so tolerances are metres anywhere on earth and the antimeridian is not special.
Polygon overlay snaps both sides to a shared grid first: a result compared with its reference
has nearly-coincident edges by construction, which is exactly where sweep-line overlay fails.

## Verified against

| Engine | How |
|---|---|
| Leaflet 1.9, OpenLayers 10, MapLibre GL 5, ArcGIS Maps SDK 5 | real libraries in headless Chromium (`npm run test:engines`), one shared scenario |
| QGIS 3.34 | `test/qgis/run.py` builds the scenario in headless QGIS; its dump is the committed fixture the unit tests assert on |

## Not done yet

- **Symbology** — `style` carries raw engine values (MapLibre paint/layout, QGIS renderer
  type) but there is no neutral style model or matcher (`toHaveStyle`, class breaks, colours
  with perceptual tolerance). This is the largest gap the benchmark research identified.
- **Rasters and pixels** — no raster comparison (RMSE, mIoU) or screenshot matcher (pixelmatch
  / SSIM with masks and multiple baselines).
- **Topology** — only `toBeWithin` and `toIntersect`; no full DE-9IM `relate`.
- **Hit testing** (`toHaveFeatureAtPixel`), popups, layout elements (legend, scale bar).
- **MapLibre** style-layer `filter`s are not applied to a layer's features.
- **Leaflet** circles lose their radius (`toGeoJSON` yields a point).
- **ArcGIS** was exercised with client-side `FeatureLayer`, `GeoJSONLayer`, `GraphicsLayer` and
  `GroupLayer` in `MapView` and `SceneView`, not with hosted services. `SceneView` reports no
  zoom-comparable extent check and its zoom depends on the camera height. Client-side
  `layerView.filter` is not applied.
- Distances use a sphere (≤ ~0.5% absolute error); spatial feature matching is greedy and
  O(n·m).
