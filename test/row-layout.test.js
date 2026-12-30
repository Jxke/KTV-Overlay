import test from 'node:test';
import assert from 'node:assert/strict';
import { selectLyricRows } from '../src/core/row-layout.js';

const lines = [0, 4, 8, 12, 16].map((start, index) => ({ start, end: start + 4, text: `line ${index}` }));
const indices = position => selectLyricRows(lines, position).map(item => item?.index ?? null);

test('preloads the upcoming even line while an odd line remains in the lower slot', () => {
  assert.deepEqual(indices(0), [0, 1]);
  assert.deepEqual(indices(4), [2, 1]);
  assert.deepEqual(indices(8), [2, 3]);
});

test('keeps the same active and upcoming slots through gaps', () => {
  assert.deepEqual(indices(6), [2, 1]);
  assert.deepEqual(indices(14), [4, 3]);
  assert.deepEqual(indices(30), [4, null]);
});

test('seeking backward deterministically restores the earlier pair', () => {
  assert.deepEqual(indices(10), [2, 3]);
  assert.deepEqual(indices(3), [0, 1]);
  assert.deepEqual(indices(0), [0, 1]);
});

test('shows the first pair before the first cue', () => {
  assert.deepEqual(indices(-1), [0, 1]);
});

test('keeps up to four cues in their assigned rows as the sequence advances', () => {
  const four = position => selectLyricRows(lines, position, 4).map(item => item?.index ?? null);
  assert.deepEqual(four(0), [0, 1, 2, 3]);
  assert.deepEqual(four(4), [4, 1, 2, 3]);
  assert.deepEqual(four(8), [4, null, 2, 3]);
  assert.deepEqual(four(0), [0, 1, 2, 3]);
});

test('supports a single row and bounds invalid counts', () => {
  assert.deepEqual(selectLyricRows(lines, 8, 1).map(item => item?.index ?? null), [2]);
  assert.equal(selectLyricRows(lines, 0, 10).length, 4);
  assert.equal(selectLyricRows(lines, 0, -1).length, 1);
  assert.equal(selectLyricRows(lines, 0, NaN).length, 2);
  assert.deepEqual(selectLyricRows([], 0, 3), [null, null, null]);
});
