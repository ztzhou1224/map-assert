import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: { name: 'unit', include: ['test/**/*.test.ts'], exclude: ['test/**/*.browser.test.ts'], environment: 'node' },
      },
      {
        // Pre-bundle everything the browser tests import: discovering a dependency mid-run makes
        // Vite re-optimise and reload the page, which fails whatever test is running.
        optimizeDeps: {
          include: [
            'leaflet', 'maplibre-gl', 'polyclip-ts',
            'ol/Map.js', 'ol/View.js', 'ol/format/GeoJSON.js', 'ol/interaction/Select.js', 'ol/layer/Vector.js', 'ol/proj.js', 'ol/source/Vector.js', 'ol/geom/Polygon.js', 'ol/util.js',
            ...['Map', 'Camera', 'Graphic', 'geometry/SpatialReference', 'geometry/operators/projectOperator', 'layers/FeatureLayer', 'layers/GeoJSONLayer', 'layers/GraphicsLayer', 'layers/GroupLayer', 'views/MapView', 'views/SceneView'].map((m) => `@arcgis/core/${m}.js`),
          ],
        },
        // real engines in a real browser: the adapters are only meaningful against the actual libraries
        test: {
          name: 'engines',
          include: ['test/**/*.browser.test.ts'],
          browser: {
            enabled: true,
            provider: 'playwright',
            headless: true,
            screenshotFailures: false,
            instances: [{ browser: 'chromium', launch: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } }],
          },
        },
      },
    ],
  },
});
