# Plan: symbology, rasters and screenshots, topology, hit-testing

Four gaps from [design.md](design.md). This plan says what each one adds, how it fits the
existing architecture, and in what order to build them.

Effort figures are rough estimates, not commitments. Engine API details marked *(verify)* are
from memory and need a short spike before the design is fixed.

## Summary

| # | Work | Why it matters | Depends on | Estimate |
|---|---|---|---|---|
| 0 | Adapter capabilities | Hit-testing and screenshots need more than a snapshot | — | 1 day |
| 1 | Symbology | No benchmark checks style as data; they eyeball it or ask a VLM | — | 6–8 days |
| 2 | Raster data comparison | Many GIS tasks output a raster; needed for parity with existing checkers | — | 3 days |
| 3 | Topological predicates | Lets a task say "parcels must not overlap", "inside the district" | — | 3 days |
| 4 | Hit-testing | "What is at this spot" as the user sees it | 0 | 3 days |
| 5 | Screenshot comparison | Last resort when the picture itself is the deliverable | 0 | 4 days |

Recommended order is as listed. Symbology first because it is the largest gap and nothing
else provides it. Rasters second because benchmark tasks need them regardless of engine.
Screenshots last: they are the most fragile and the least engine-neutral.

Items 1, 2 and 3 are independent and could be built in parallel.

## 0. Adapter capabilities

Today an adapter has one job, `snapshot()`. Hit-testing and screenshots need to ask the live
engine a question, so the contract grows optional members:

```ts
interface MapAdapter<T> {
  name: string;
  canHandle(target: unknown): target is T;
  snapshot(target: T): MapState | Promise<MapState>;
  // new, all optional
  whenIdle?(target: T): Promise<void>;                       // rendering and tiles settled
  hitTest?(target: T, at: PixelOrLngLat, opts): Hit[] | Promise<Hit[]>;
  capture?(target: T, opts): Promise<RasterImage>;           // RGBA pixels
}
```

- Matchers that need a capability the adapter lacks fall back to a snapshot-based method where
  one exists (hit-testing) or throw a clear error (screenshots).
- `ViewState` gains `size?: [width, height]` in CSS pixels so pixel ↔ coordinate conversion
  works on a snapshot alone, including a QGIS dump.
- Existing adapters and snapshots stay valid; every addition is optional.

## 1. Symbology

### Model

Two levels, because engines differ in what they can report.

**Declared** — the rule the layer was given. Added as `LayerState.symbology`:

```ts
type Symbol = { fill?: RGBA; stroke?: RGBA; strokeWidth?: number; size?: number; shape?: string; opacity?: number };

type Symbology =
  | { type: 'single'; symbol: Symbol }
  | { type: 'categorized'; field: string; categories: { value: unknown; label?: string; symbol: Symbol }[]; other?: Symbol }
  | { type: 'graduated'; field: string; method?: string; classes: { min: number; max: number; label?: string; symbol: Symbol }[] }
  | { type: 'continuous'; field: string; stops: { value: number; symbol: Symbol }[] }
  | { type: 'heatmap' | 'cluster' | 'unknown'; raw?: unknown };
// plus: labels?: { field?: string; expression?: string; visible: boolean }
```

**Effective** — the symbol each feature actually resolves to, as
`LayerState.symbols?: Record<featureId, Symbol>`. This is the engine-neutral fallback: when a
style is an opaque function, the adapter evaluates it per feature.

### Where each engine gets it

| Engine | Declared | Effective |
|---|---|---|
| QGIS | `QgsSingleSymbol` / `Categorized` / `Graduated` renderers: field, ranges, categories, symbol colours. The cleanest source. | renderer's symbol for each feature |
| ArcGIS | `renderer.toJSON()`: `simple`, `uniqueValue`, `classBreaks`, colour visual variables → `continuous` | `renderer.getSymbol(graphic)` *(verify async variant)* |
| MapLibre | paint expressions: literal → single, `match` on `['get', f]` → categorized, `step` → graduated, `interpolate` → continuous; anything else → `unknown` | evaluate the expression per feature with `@maplibre/maplibre-gl-style-spec` (optional peer) |
| OpenLayers | flat styles with expressions, parsed like MapLibre; style functions → `unknown` | call the layer's style function for each feature and read fill / stroke / image |
| Leaflet | none (no rule concept) | each path's `options` (`color`, `fillColor`, `weight`, `radius`) |

### Matchers

| Matcher | Checks | Level |
|---|---|---|
| `toHaveRenderer(layer, type, { field })` | rule type and the attribute it is driven by | declared |
| `toHaveClassBreaks(layer, breaks, { tolerance })` | break values, relative to the data range | declared |
| `toHaveClassCount(layer, n)` | number of classes / categories | declared or effective |
| `toHaveCategories(layer, values)` | the category value set | declared |
| `toClassifyLike(layer, expected)` | features land in the same classes as the reference | effective |
| `toBeStyledBy(layer, field)` | symbol is a function of the field: equal values share a symbol, classes differ | effective |
| `toHaveSymbol(layer, symbol, { deltaE, feature })` | colour, width, size with tolerance | either |
| `toUseColorRamp(layer, colors \| 'sequential' \| 'diverging')` | ramp colours, or just its character | either |
| `toHaveLabels(layer, { field })` | labelling on, and by what | declared |

Design points:

- **Colour**: parse every engine format to sRGB RGBA; compare with CIEDE2000. Default
  tolerance ΔE ≤ 5 ("same colour at a glance"; the just-noticeable difference is about 2.3).
  Implemented in-house, about 80 lines, no dependency.
- **Class breaks are compared two ways.** Break values with a tolerance is the strict check.
  The score is *assignment agreement*: the share of features that fall in the same class as
  under the reference breaks. Two break sets that differ numerically but split the data
  identically score 1, which is the fair result.
- **Ramp character** without fixed colours: lightness monotonic along the class order →
  sequential; lightness peaks or dips mid-ramp with hue change → diverging. This lets a task
  demand "a sequential ramp" without dictating the palette.
- `toBeStyledBy` and `toClassifyLike` work on every engine, because they only need effective
  symbols. The declared matchers throw a clear error on engines that report `unknown`.

### Steps

1. Colour parsing + CIEDE2000 + `Symbol` type, with unit tests against published ΔE test pairs.
2. Declared symbology for QGIS and ArcGIS; matchers `toHaveRenderer`, `toHaveClassBreaks`,
   `toHaveCategories`, `toHaveSymbol`.
3. MapLibre expression parsing; OpenLayers flat styles.
4. Effective symbols on all five engines; `toBeStyledBy`, `toClassifyLike`, `toUseColorRamp`.
5. Extend `test/scenario.ts` with a choropleth of the parcels by `value` and run it on all
   five engines.

### Risks

- Expression parsing covers common patterns only; nested `case` / `coalesce` falls to `unknown`
  and the effective level takes over.
- Marker symbols (icons, SVG, font glyphs) reduce to size and dominant colour at best.
- ArcGIS and QGIS have many renderer types (dot density, rule-based, 2.5D). First cut maps
  the three common ones and reports the rest as `unknown` with the raw definition attached.

## 2. Raster data comparison

For task outputs that are rasters (NDVI, slope, classification, interpolation), not pictures.

```ts
interface Raster {
  width: number; height: number;
  bands: Float64Array[] | TypedArray[];
  bbox?: BBox; crs?: string; nodata?: number;
}
```

- Reading GeoTIFF through `geotiff` as an optional peer dependency (`map-assert/raster`), so
  the core stays dependency-light. A raster built from plain arrays needs nothing.
- **Grid check first**: shape, extent and CRS must agree, otherwise the comparison fails with
  the reason rather than a meaningless number. Opt-in nearest-neighbour resampling to the
  expected grid, reported in the result.
- NoData is masked on both sides and the share of jointly valid cells is reported.

| Matcher | Metric | Score |
|---|---|---|
| `toHaveRasterGrid({ width, height, crs, bbox })` | structure | 0 or 1 |
| `toMatchRaster(expected, { tolerance, minWithin })` | share of cells within abs + rel tolerance; also RMSE, MAE, bias, Pearson r in details | share within tolerance |
| `toMatchClassRaster(expected, { minMIoU })` | confusion matrix → mean IoU, accuracy, kappa | mean IoU |

Defaults follow the benchmarks surveyed: abs 1e-6 plus rel 0.01% for deterministic operations,
task-set for modelled surfaces; mean IoU ≥ 0.9 for categorical rasters (overall accuracy is
inflated by the dominant class).

Risks: large rasters in memory (read windows / overviews for anything above ~50 MP);
CRS equality needs a normalised comparison of authority codes, not strings.

## 3. Topological predicates

### Engine choice

| Option | Licence | Verdict |
|---|---|---|
| `jsts` | EDL (BSD-style) or EPL | **Recommended**, as an optional peer. Authoritative JTS port with `RelateOp`. *(verify ESM import and bundle size)* |
| `geos-wasm` | LGPL | Same answers; LGPL in a bundled wasm needs a deliberate decision |
| `@flatten-js/core` | MIT | Planar relate, less battle-tested on GIS edge cases |
| in-house DE-9IM | — | Not worth it; robust relate is months of edge cases |

Hidden behind a small `TopologyEngine` interface so the choice can change, and so the core
package does not depend on it.

### Matchers

`toRelate(g, pattern)`, `toContain`, `toCover`, `toBeCoveredBy`, `toTouch`, `toCross`,
`toOverlap`, `toBeDisjointFrom`, `toEqualTopologically`, `toBeValid`.

Layer-level rules, which is what benchmark tasks usually mean:

- `toHaveNoOverlaps({ layer })` — no two polygons share interior area.
- `toHaveNoGaps({ layer, within })` — the layer tiles the given area.
- `toBeCoveredByLayer(other)` — every feature lies inside the other layer's union.

### Tolerance

Exact predicates flip on 1e-12 noise, and results cross engines with exactly that noise. So:

- Both geometries are projected to the shared plane and snapped to a grid of the tolerance
  (default 1 mm) before relating — the same approach the overlay already uses.
- `toTouch` and `toEqualTopologically` additionally accept "boundary distance ≤ tolerance and
  interior overlap below tolerance × perimeter", so shapes that touch in intent pass.
- The existing `toBeWithin` and `toIntersect` keep their current tolerant implementation and
  need no topology engine.

Tests: a subset of the JTS relate test suite for the strict path, plus cross-engine fixtures
(the same adjacent parcels read back from each engine must still "touch").

## 4. Hit-testing

"What feature is at this spot?", both as rendered and as data.

```ts
await expect(map).toHaveFeatureAt([7.4405, 46.9503], 2, { layer: 'parcels' });
await expect(map).toHaveFeatureAt({ pixel: [400, 300] }, 2, { tolerance: 5, topmost: true });
await expect(map).not.toHaveFeatureAt([7.5, 47.0]);
```

Two modes behind one matcher:

| Mode | Source | Sees symbol size, draw order, visibility | Works on a snapshot |
|---|---|---|---|
| Rendered | the adapter's `hitTest` | yes | no |
| Geometric | `MapState`: point-in-polygon / distance within `tolerance` pixels converted via the view, layers top to bottom, hidden layers skipped | order and visibility only | yes |

`{ mode: 'rendered' | 'geometric' }`, default: rendered when the adapter offers it.

| Engine | `hitTest` |
|---|---|
| OpenLayers | `map.getFeaturesAtPixel(pixel, { hitTolerance })` after `renderSync()` |
| MapLibre | `map.queryRenderedFeatures(box)` after idle |
| ArcGIS | `view.hitTest(screenPoint)` (async) |
| Leaflet | no API: `document.elementsFromPoint` mapped back to layers for SVG and markers; geometric for canvas renderers |
| QGIS | geometric from the dump; optionally `QgsMapToolIdentify` inside the exporter *(verify headless)* |

Also `toProject(lngLat, pixel, { tolerance })` for asserting screen position, which every
library's own test suite does.

Risks: results depend on the frame being rendered, hence `whenIdle`; vector-tile engines
return tile-clipped duplicates, deduplicated by id.

## 5. Screenshot comparison

Use only when the picture is the deliverable. Scope is deliberately narrow:

- **Same renderer only.** Comparing a QGIS render with a MapLibre render is not supported and
  will not be: anti-aliasing, fonts, label placement and line joins differ by design.
- Baselines are produced by the same engine and version, with basemap and labels off where
  the task allows.

| Engine | `capture` |
|---|---|
| MapLibre | canvas read inside a `render` event |
| OpenLayers | composite of the layer canvases |
| ArcGIS | `view.takeScreenshot()` |
| Leaflet, any DOM map | element screenshot through the Vitest browser / Playwright page |
| QGIS | `QgsMapRendererParallelJob` to an image in the exporter |

| Matcher | Method |
|---|---|
| `toMatchMapImage(baseline, { threshold, maxDiffRatio, mask })` | `pixelmatch` ratio; accepts `oneOf` baselines, as MapLibre's and QGIS's own suites do |
| `toMatchMapImage(…, { metric: 'ssim', minSSIM })` | `ssim.js`, more tolerant of small intensity changes |
| `toRenderColorAt(lngLat, color, { deltaE, radius })` | probes the pixel(s) at a location — the robust, nearly engine-neutral check |
| `toHaveColorCoverage(color, { min, max, deltaE })` | share of the image in a colour, e.g. "about 30% is flooded-blue" |

Failure output: diff image written next to the baseline, and the detected shift from 2D phase
correlation ("same picture, 12 px to the right") since an offset is the commonest cause.

`toRenderColorAt` and `toHaveColorCoverage` are worth building even if full-image comparison
is deferred: they survive renderer differences far better and reuse the colour maths from
item 1.

A hook for a VLM judge (`toSatisfyRubric(image, rubric, judge)`) is out of scope here but the
`capture` capability makes it a thin add-on later.

## Cross-cutting

- Every new check returns the same `Comparison` (verdict + 0..1 score) and is exported both as
  a matcher and under `checks.*`.
- New heavy dependencies (`jsts`, `geotiff`, `pixelmatch`, `ssim.js`, style-spec) are optional
  peers behind separate entry points, so `import 'map-assert'` stays as light as today.
- Each item extends `test/scenario.ts` and must pass on all five engines before it is done,
  the QGIS part through a regenerated fixture.
- `tools/qgis_snapshot.py` grows with items 0, 1, 4 and 5.
- New defaults (ΔE, mean IoU, pixel ratios) go into `DEFAULTS` and the README table.

## Decisions needed from you

1. **`jsts` as the topology engine** — is the EDL/EPL licence acceptable, as an optional peer?
2. **Does the benchmark have raster-output tasks?** If not, item 2 can move behind hit-testing.
3. **Screenshot scope** — full-image baselines, or only the colour probes for now?
4. **Colour tolerance** — ΔE 5 as the default, or stricter?
