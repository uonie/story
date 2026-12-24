import test from 'node:test';
import assert from 'node:assert/strict';
import { pinchCamera, railCollapsed } from '../src/touch-gestures.js';

const close = (actual, expected) => { for (const key of Object.keys(expected)) assert.ok(Math.abs(actual[key] - expected[key]) < 1e-9, `${key}: ${actual[key]} vs ${expected[key]}`); };

test('pinch keeps the canvas point under the finger midpoint', () => {
  const start = { x: 10, y: 20, zoom: 0.5 }, a = { x: 100, y: 200 }, b = { x: 200, y: 200 };
  const next = pinchCamera(start, a, b, { x: 50, y: 200 }, { x: 250, y: 200 });
  assert.equal(next.zoom, 1);
  const world = { x: (150 - start.x) / start.zoom, y: (200 - start.y) / start.zoom };
  close({ x: world.x * next.zoom + next.x, y: world.y * next.zoom + next.y }, { x: 150, y: 200 });
});

test('pinch pans with the midpoint when the distance is unchanged', () => {
  const start = { x: 0, y: 0, zoom: 1 };
  close(pinchCamera(start, { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 30, y: 40 }, { x: 130, y: 40 }), { x: 30, y: 40, zoom: 1 });
});

test('pinch zoom is clamped like wheel zoom', () => {
  const start = { x: 0, y: 0, zoom: 1 }, a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
  assert.equal(pinchCamera(start, a, b, a, { x: 1000, y: 0 }).zoom, 1.8);
  assert.equal(pinchCamera(start, a, b, a, { x: 1, y: 0 }).zoom, 0.15);
  assert.equal(pinchCamera(start, a, a, a, b).zoom, 1);
});

test('desktop rail stays expanded unless a valid collapsed choice was saved', () => {
  assert.equal(railCollapsed(null), false);
  assert.equal(railCollapsed('{"collapsed":true}'), true);
  assert.equal(railCollapsed('{"collapsed":false}'), false);
  assert.equal(railCollapsed('not json'), false);
  assert.equal(railCollapsed('{"collapsed":"yes"}'), false);
});
