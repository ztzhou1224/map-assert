import { expect, test } from 'vitest';
import '../src/vitest.js';
import state from './fixtures/qgis-state.json' with { type: 'json' };
import { scenarioAssertions } from './scenario.js';

// The fixture is the unmodified output of tools/qgis_snapshot.py run inside QGIS
// (see test/qgis/run.py): the scenario every browser engine is tested with.
test('QGIS project dump satisfies the shared scenario', () => {
  expect(state.engine).toBe('qgis');
  scenarioAssertions(state);
  expect(state).toHaveFeature('main-st', { layer: 'roads', properties: { name: 'Main St' } });
});
