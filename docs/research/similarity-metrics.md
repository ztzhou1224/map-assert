# Similarity measures for map results

A menu of measures, what each is blind to, and what map-assert uses. Formulas are standard;
npm package facts were read from the registry on 2026-12-08.

All planar computation happens after projecting both geometries into one local metric
projection (see "Units").

## Polygons

| Measure | Answers | Blind to / fails when | In map-assert |
|---|---|---|---|
| IoU (Jaccard) = A(P∩Q)/A(P∪Q) | Same place *and* shape? | Harsh on thin slivers; ignores small boundary wiggles on big shapes | `matchPolygon`, default metric |
| Precision / recall of area | Over- or under-coverage | — | reported in `overlap()` and failure messages |
| Area relative error | Right size? | Location and shape entirely | `toHaveArea` |
| Hausdorff (boundary) | Everywhere within X m? | One spike dominates; boundary-only, so misses filled-vs-hole | `hausdorff()`, `maxHausdorff` option |
| Chamfer (mean boundary distance) | Typical boundary error | Not a strict bound | `chamfer()` |
| Fourier descriptors | Same *shape*, wherever it is? | Position, size, rotation by design; single ring only | `shapeSimilarity()` / `toHaveSimilarShape` |
| Turning function, Procrustes, Hu/Zernike moments, shape context, EMD | Shape, pose-invariant | Harder to implement or weaker than the Fourier correlation | not implemented |

The Fourier contour correlation used here *is* a Procrustes fit with an exhaustive search over
start point, so it subsumes Procrustes for closed rings.

## Lines

| Measure | Answers | Fails when | In map-assert |
|---|---|---|---|
| Hausdorff | Within X m everywhere, ignoring direction | A zig-zag near the line passes | `matchLine` default |
| Discrete Fréchet | Same path traversed in the same order | Sensitive to sampling → both lines are resampled | `matchLine({ metric: 'frechet' })` |
| Length ratio | Right length? | Says nothing about position | `toHaveLength` |
| Buffer overlap (Goodchild & Hunter), DTW, network-edge Jaccard | Robust line F1 / route overlap | need buffering or a network | not yet |

## Points and collections

- By id: geodesic distance ≤ τ metres.
- Without ids: one-to-one assignment gated at a threshold, then precision / recall / F1.
- Collection score: F1 at an IoU threshold (GISAgentBench uses 0.5). Panoptic Quality
  `Σ IoU(TP) / (TP + ½FP + ½FN)` folds detection and geometry quality into one number.
- Attributes per matched pair: numbers by `|a−b| ≤ atol + rtol·|b|`, everything else exact.
- Always order-insensitive.

## Rasters and rendered images (not implemented yet)

RMSE/MAE and fraction of cells within tolerance for continuous rasters; mIoU for categorical
ones; pixelmatch / SSIM for images; 2D phase correlation to detect "right picture, shifted by
N px". Screenshot comparison **across** engines is fragile (anti-aliasing, fonts, label
placement, device pixel ratio, tile timing, basemap drift) — assert on data and style first
and keep pixels as an opt-in, same-renderer check.

## Units

- Tolerances are in **metres**. A degree is ~111 km north–south but shrinks with cos(latitude)
  east–west, so a tolerance in degrees is anisotropic. (6 decimal places ≈ 0.11 m.)
- map-assert projects both sides to a spherical Lambert azimuthal equal-area plane centred on
  their joint centre: areas (hence IoU) are exact on the sphere, distances are accurate near
  the centre, and the antimeridian needs no special case. Spherical vs ellipsoidal error is up
  to ~0.5% in absolute area/length; ratios such as IoU are unaffected. Continental-scale
  distance tolerances would need true geodesics.

## Recommended defaults

| Type | Metric | Default | Why |
|---|---|---|---|
| Equality | per-vertex distance | 1 mm | absorbs reprojection round-trips only |
| Point | geodesic distance | 1 m | 6-dp GeoJSON is 0.11 m; geocoding tasks should pass 10–100 m explicitly |
| Line | Hausdorff | 5 m | GPS / OSM-grade data |
| Polygon | IoU | 0.95 | engines segmentise buffers and curves differently (~0.1–1% area); 0.95 still rejects wrong parameters. Use 0.5 for digitising / extraction tasks |
| Collection | F1 at the per-feature threshold | 1.0 | a strict verdict; the score gives partial credit |
| Shape | Fourier similarity | 0.9 | calibrated on fixtures, see below |

Every default is overridable per assertion and collected in `DEFAULTS`.

## Fourier shape similarity, as implemented

1. Project; take the exterior ring of the largest polygon; force counter-clockwise.
2. Resample to N = 256 points at equal arc length; z = x + iy.
3. Fourier coefficients for harmonics −M..M (M = 32): drop k = 0 (translation), low-pass by
   construction (vertex density / digitising noise), normalise to unit energy (scale).
4. Correlate the two spectra over every start-point shift; the peak magnitude ρ ∈ [0, 1] is
   the best alignment over rotation and start point. Procrustes distance is √(1 − ρ²).
5. ρ is compressed near 1 because the first harmonic (the "ellipse" of any blob) dominates, so
   the reported similarity is `1 − √(1 − ρ²)`.

Better than IoU/Hausdorff when the question is "is this the right shape?" regardless of pose —
shape-generation tasks, or diagnosing "right shape, wrong place/CRS". Worse as a correctness
check: a building in the wrong city scores 1, holes and multi-parts are ignored, and a small
missing notch barely moves it. Pair it with a position check.

## Libraries

| Need | Package | Licence | Note |
|---|---|---|---|
| Polygon overlay | `polyclip-ts` | MIT | used (also what `@turf/intersect` uses) |
| DE-9IM relate | `jsts` (EDL/EPL), `geos-wasm` (LGPL), `@flatten-js/core` (MIT) | — | keep optional so the core stays MIT |
| Assignment | `munkres` | MIT | for optimal matching on large collections |
| Images | `pixelmatch` (ISC), `ssim.js` (MIT) | — | future image matchers |
| Geodesics | `geographiclib-geodesic` | MIT | if ellipsoidal accuracy is needed |

No maintained npm package for Fourier descriptors or turning functions was found, so the
shape descriptor is implemented in-house.
