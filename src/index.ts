export * from './types.js';
export * from './adapter.js';
export * from './features.js';
export * from './geometry/compare.js';
export * from './geometry/fourier.js';
export { area, length, centroid, bbox, bboxPolygon } from './geometry/measure.js';
export { haversine, toGeometry } from './geometry/project.js';
export { oneOf, type OneOf, type Scope, type LayerExpectation } from './checks.js';
/** Every matcher as a pure function returning a `Comparison` (verdict + 0..1 score). */
export * as checks from './checks.js';
