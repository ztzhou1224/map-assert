# How existing GIS / geospatial agent benchmarks check results

Researched 2026-12-08 from arXiv papers and repository READMEs. Evaluation *source code* could
not be read in this session, so script names come from README/directory pages only; anything
marked *unverified* was not confirmed from a primary source.

**Headline:** almost nobody asserts on live map state. Benchmarks check output files, tool-call
trajectories, final text answers, or a VLM's opinion of a screenshot. The two that check live
state (GeoLLM-Engine, ScienceBoard) do it shallowly and for one engine each.

## Summary

| Benchmark | Artifact checked | Where it runs | How it is asserted |
|---|---|---|---|
| [GISAgentBench](https://arxiv.org/abs/2608.01645) | Output vector / raster / table | QGIS `qgis_process` + GeoPandas/Rasterio/Shapely in a container | Per-task "output contract" (file, geometry type, CRS, columns); abs 1e-6 + rel 0.01% numeric tolerance; polygons by instance F1 at IoU ≥ 0.5; points/lines by distance ε (value not published); rows matched by ID → geometry key → unique column → optimal assignment, never by position; strict success rate plus a partial-credit closeness score |
| [GeoSQL-Eval](https://arxiv.org/abs/2509.25264) | SQL result | PostGIS | Reproject to 4326; exact `ST_AsEWKT`, then `ST_Equals(ST_SnapToGrid(geom, 1e-5))`; Z per vertex at 1e-6 |
| [AutoGEEval](https://arxiv.org/abs/2505.12900) | Executed return value | Google Earth Engine (Python) | Type-dispatched judge: arrays elementwise, images pixel-wise (tolerance 0.001, centre sampling for large images), geometries → GeoJSON → Shapely consistency |
| [GISclaw](https://arxiv.org/abs/2603.26845) | Files + PNG map | Python | GeoTIFF: CRS, shape, Pearson r, mean relative error. Vector: feature count, CRS, column overlap. PNG: GPT-4o 1–5 rubric |
| [GABench](https://arxiv.org/abs/2604.13888) | Trajectory + map image | GeoPandas/Rasterio sandbox | Tool-set F1, LCS order, parameter accuracy; VLM scores agent map side-by-side with reference, 0–100 |
| [GeoBenchX](https://arxiv.org/abs/2503.18129) | Tool-call trajectory only | Headless Python tools | 3-model LLM judge panel, 2/1/0. Maps are saved but never scored — "reliably comparing them via execution-based approach would be challenging" |
| [GeoAnalystBench](https://arxiv.org/abs/2509.05881) | Workflow text + code | Nothing is executed | CodeBLEU, embedding similarity; maps compared by eye |
| [GeoCode / GeoAgent](https://arxiv.org/abs/2410.18792) | Code | Python / GEE | Executes or not; function-call F1 |
| [GIS Copilot](https://arxiv.org/abs/2411.03205) | QGIS result | QGIS desktop plugin | Human inspection |
| [GeoLLM-Engine](https://arxiv.org/abs/2404.15500) | Tool calls + map/UI state | Mapbox web app | Argument tolerance ε; final map view / UI state vs expected. The only one found that asserts on viewport |
| [ScienceBoard](https://arxiv.org/abs/2505.19897) | Application state dump | GrassGIS in an Ubuntu VM | Injected HTTP server dumps state; lambda predicates (`len(dump['layers']) == 1`), exact / absent / range; binary |
| [OSWorld-Science](https://arxiv.org/abs/2609.39903) | App state + artifacts | QGIS in a VM (6 tasks) | Per-task execution-based checkers with partial credit (internals unverified) |
| [ProSoftArena](https://arxiv.org/abs/2601.02399) | State + artifacts | ArcGIS 10.2 in a VM | Binary per-task checkers (internals unverified) |
| [ThinkGeo](https://arxiv.org/abs/2505.23752), [Earth-Bench](https://arxiv.org/abs/2509.23141) | Trajectory + answer | Tool agents | Tool/argument accuracy; LLM judge or exact answer |
| CartoAgent (IJGIS 2025) | Mapbox style JSON + render | Mapbox | HSV colour-histogram cosine vs inspiration image; multimodal reviewer; human vote |

QA-style benchmarks (MapEval, MapBench, MapQA, MapVerse, UnivEARTH) test *reading* maps and
score answers, not map output.

## What authors complain about

- Binary pass/fail hides near misses; several added partial-credit scores.
- Multiple valid answers / workflows; text metrics such as CodeBLEU are biased for GIS code.
- CRS mismatches, WKT/WKB/SRID format variance, feature ordering.
- "Deterministic matching cannot score open-ended or purely cartographic products" (GISAgentBench).
- Tolerance choice changes the score (GeoLLM-Engine); tolerances are often unpublished.
- VLM judges of screenshots are unvalidated, and SSIM-style metrics "fail to capture deeper
  aspects of cartographic quality" (CartoAgent).
- OSWorld-Science: 11 of 13 successful QGIS runs scripted around the GUI — so assert on the
  **end state**, not on how it was reached.

## Primitives a map assertion library must supply

1. Structural contract: layer exists, geometry type, CRS, required fields, feature count.
2. Numeric closeness with absolute + relative tolerance.
3. CRS normalisation before any comparison.
4. A geometry equality ladder: exact → equal within tolerance → IoU threshold (polygons) /
   distance threshold (points, lines). Hausdorff, Fréchet and shape descriptors were used by
   none of the benchmarks read, so they are additions rather than parity.
5. Order-insensitive feature matching (ID key → property key → spatial assignment), reported
   as precision / recall / F1.
6. Attribute comparison with numeric tolerance.
7. State predicates over a dumped state object.
8. A graded score in [0, 1] next to every strict verdict.
9. Multiple accepted references per assertion.
10. (Later) raster and image comparison: cells within tolerance, correlation, histogram, SSIM.

## Gaps map-assert can own

- Live map state through one engine-neutral model — exists nowhere.
- Viewport: centre / zoom tolerance, extent containment, "feature X is in view".
- Selection, filters, layer order, visibility, opacity.
- Symbology as data (renderer type, class breaks, colours) instead of screenshots.
- Published, unit-aware default tolerances.
