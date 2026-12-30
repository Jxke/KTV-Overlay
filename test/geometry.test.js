import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleBoundsFromCenter } from '../src/core/geometry.js';

test('resizes the overlay around its center', () => {
  const bounds = { x: 100, y: 200, width: 800, height: 300 };
  const resized = scaleBoundsFromCenter(bounds, 1.5);
  assert.deepEqual(resized, { x: -100, y: 125, width: 1200, height: 450 });
  assert.equal(resized.x + resized.width / 2, bounds.x + bounds.width / 2);
  assert.equal(resized.y + resized.height / 2, bounds.y + bounds.height / 2);
});

test('applies configured offsets after keeping the resized overlay centered', () => {
  assert.deepEqual(scaleBoundsFromCenter({ x: 0, y: 0, width: 800, height: 300 }, 2, 25, -30), {
    x: -375, y: -180, width: 1600, height: 600
  });
});

test('rejects invalid geometry', () => {
  assert.throws(() => scaleBoundsFromCenter({ x: 0, y: 0, width: -1, height: 4 }, 2), /finite/);
  assert.throws(() => scaleBoundsFromCenter({ x: 0, y: 0, width: 4, height: 4 }, 0), /finite/);
});
