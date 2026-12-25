import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryPressure } from '../src/memory.mjs';

test('memory pressure uses a 6% threshold with a 512 MB floor', () => {
  assert.deepEqual(memoryPressure(16000, 3350), { thresholdMB: 960, pressure: 'normal' });
  assert.deepEqual(memoryPressure(16000, 1200), { thresholdMB: 960, pressure: 'watch' });
  assert.deepEqual(memoryPressure(16000, 900), { thresholdMB: 960, pressure: 'high' });
  assert.deepEqual(memoryPressure(16000, 960), { thresholdMB: 960, pressure: 'high' });
  assert.deepEqual(memoryPressure(8000, 480), { thresholdMB: 512, pressure: 'high' });
  assert.deepEqual(memoryPressure(32000, 3000), { thresholdMB: 1920, pressure: 'normal' });
});

test('memory threshold override is validated and supports diagnostics', () => {
  assert.deepEqual(memoryPressure(16000, 2147, 3000), { thresholdMB: 3000, pressure: 'high' });
  assert.deepEqual(memoryPressure(16000, 2147, 'invalid'), { thresholdMB: 960, pressure: 'normal' });
  assert.deepEqual(memoryPressure(16000, 2147, -1), { thresholdMB: 960, pressure: 'normal' });
});
