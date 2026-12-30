import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrclibRecord } from '../src/core/lrclib-record.js';

const playback = { title: 'Still Alive', artist: 'Jonathan Coulton' };
const lyricsfile = `version: '1.0'
metadata: { title: Still Alive, artist: Jonathan Coulton, language: en }
lines:
  - text: 'This was a triumph.'
    start_ms: 290
    end_ms: 3840
    words:
      - { text: 'This ', start_ms: 290, end_ms: 536 }
      - { text: 'was ', start_ms: 536, end_ms: 784 }
      - { text: 'a ', start_ms: 784, end_ms: 923 }
      - { text: triumph., start_ms: 923, end_ms: 3840 }
`;

test('uses LRCLIB native word timing when the record declares word sync', () => {
  const result = parseLrclibRecord({ id: 123, hasWordSync: true, lyricsfile, syncedLyrics: '[00:00.29]This was a triumph.' }, playback);
  assert.equal(result.timingGranularity, 'token');
  assert.equal(result.title, playback.title);
  assert.equal(result.artist, playback.artist);
  assert.equal(result.recordingId, '123');
  assert.deepEqual(result.lines[0].tokens.map(({ text, start, end, timingSource }) => [text, start, end, timingSource]), [
    ['This ', 0.29, 0.536, 'lyricsfile'], ['was ', 0.536, 0.784, 'lyricsfile'], ['a ', 0.784, 0.923, 'lyricsfile'], ['triumph.', 0.923, 3.84, 'lyricsfile']
  ]);
});

test('uses word-synced Lyricsfile when LRCLIB has no LRC mirror', () => {
  const result = parseLrclibRecord({ id: 124, hasWordSync: true, lyricsfile }, playback);
  assert.equal(result.timingGranularity, 'token');
  assert.equal(result.lines[0].tokens[0].start, 0.29);
});

test('falls back to synced LRC when native word timing is absent or malformed', () => {
  const lineOnly = parseLrclibRecord({ hasWordSync: false, lyricsfile, syncedLyrics: '[00:00.29]This was a triumph.' }, playback);
  assert.equal(lineOnly.timingGranularity, 'line');
  assert.equal(lineOnly.lines[0].tokens[0].timingSource, 'estimated');
  const malformed = parseLrclibRecord({ hasWordSync: true, lyricsfile: 'not: [valid', syncedLyrics: '[00:00.29]This was a triumph.' }, playback);
  assert.equal(malformed.timingGranularity, 'line');
  assert.equal(malformed.lines[0].start, 0.29);
});

test('returns null when the record has no synchronized lyrics', () => {
  assert.equal(parseLrclibRecord({ hasWordSync: false, plainLyrics: 'plain' }, playback), null);
});
