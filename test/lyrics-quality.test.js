import test from 'node:test';
import assert from 'node:assert/strict';
import { selectBestTimedLyrics } from '../src/core/lyrics-quality.js';

const wordTimed = (source, readings = false) => ({ source, timingGranularity: 'token', lines: [
  { tokens: [
    { start: 1, end: 1.5, timingSource: 'user', reading: readings ? 'one' : '' },
    { start: 1.5, end: 2, timingSource: 'user', reading: '' }
  ] }
] });
const lineTimed = source => ({ source, timingGranularity: 'line', lines: [
  { tokens: [{ start: null, end: null, estimatedStart: 1, estimatedEnd: 2, timingSource: 'estimated', reading: '' }] }
] });

test('prefers native word timing over line-only timing even when line-only source came first', () => {
  const result = selectBestTimedLyrics([lineTimed('lrcshare'), wordTimed('karaoke-mugen')]);
  assert.equal(result.source, 'karaoke-mugen');
});

test('uses native starts when a catalog omits word ends, ahead of line-only timing', () => {
  const partial = { source: 'lyricsfile-partial', lines: [{ tokens: [
    { start: 1, end: null, reading: '' }, { start: 1.5, end: null, reading: '' }
  ] }] };
  assert.equal(selectBestTimedLyrics([lineTimed('lrcshare'), partial]).source, 'lyricsfile-partial');
});

test('prefers supplied pronunciation when native timing coverage is equal', () => {
  const result = selectBestTimedLyrics([wordTimed('karaoke-mugen'), wordTimed('lrcshare', true)]);
  assert.equal(result.source, 'lrcshare');
});

test('keeps the first stable provider when timing and readings tie', () => {
  const first = wordTimed('first');
  assert.equal(selectBestTimedLyrics([first, wordTimed('second')]), first);
});

test('returns null for an empty candidate list', () => {
  assert.equal(selectBestTimedLyrics([]), null);
});
