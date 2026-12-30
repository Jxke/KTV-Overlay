import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLyricsfile } from '../src/core/lyricsfile.js';

test('parses word-synced Lyricsfile and preserves exact millisecond boundaries', () => {
  const source = `version: '1.0'
metadata:
  title: Still Alive
  artist: Jonathan Coulton
  album: Portal
  language: en
  duration_ms: 176457
lines:
  - text: 'This was a triumph.'
    start_ms: 290
    end_ms: 3840
    words:
      - text: 'This '
        start_ms: 290
        end_ms: 536
      - text: 'was '
        start_ms: 536
        end_ms: 784
      - text: 'a '
        start_ms: 784
        end_ms: 923
      - text: triumph.
        start_ms: 923
        end_ms: 3840
`;

  const result = parseLyricsfile(source);
  assert.deepEqual(
    [result.title, result.artist, result.album, result.language, result.duration, result.source, result.timingGranularity],
    ['Still Alive', 'Jonathan Coulton', 'Portal', 'en', 176.457, 'lrclib', 'token']
  );
  assert.deepEqual([result.lines[0].start, result.lines[0].end, result.lines[0].text], [0.29, 3.84, 'This was a triumph.']);
  assert.deepEqual(result.lines[0].tokens.map(({ text, start, end, timingSource }) => [text, start, end, timingSource]), [
    ['This ', 0.29, 0.536, 'lyricsfile'],
    ['was ', 0.536, 0.784, 'lyricsfile'],
    ['a ', 0.784, 0.923, 'lyricsfile'],
    ['triumph.', 0.923, 3.84, 'lyricsfile']
  ]);
});

test('keeps line-only Lyricsfile timing at line granularity', () => {
  const result = parseLyricsfile(`version: '1.0'
metadata: { title: Song, artist: Singer, language: en }
lines:
  - { text: 'Hello there', start_ms: 1000, end_ms: 2400 }
`);
  assert.equal(result.timingGranularity, 'line');
  assert.deepEqual(result.lines[0].tokens.map(token => [token.text, token.start, token.end, token.timingSource]), [
    ['Hello', null, null, 'estimated'], ['there', null, null, 'estimated']
  ]);
  assert.deepEqual([result.lines[0].tokens[0].estimatedStart, result.lines[0].tokens[1].estimatedEnd], [1, 2.4]);
});

test('reports line granularity when even one word is missing a true boundary', () => {
  const result = parseLyricsfile(`version: '1.0'
metadata: { title: Song, artist: Singer }
lines:
  - text: 'one two'
    start_ms: 1000
    end_ms: 3000
    words:
      - { text: 'one ', start_ms: 1000, end_ms: 1800 }
      - { text: two, start_ms: 1800 }
`);
  assert.equal(result.timingGranularity, 'line');
  assert.equal(result.lines[0].tokens[1].start, 1.8);
  assert.equal(result.lines[0].tokens[1].end, null);
  assert.equal(result.lines[0].tokens[1].timingSource, 'estimated');
});

test('rejects unsupported versions, missing metadata, malformed YAML, duplicate keys, and oversized documents', () => {
  assert.throws(() => parseLyricsfile('version: "2.0"\nmetadata: {title: Song, artist: Singer}\n'), /version/i);
  assert.throws(() => parseLyricsfile('version: "1.0"\nlines: []\n'), /metadata/i);
  assert.throws(() => parseLyricsfile('version: [\nmetadata: {}'), /yaml|parse|malformed/i);
  assert.throws(() => parseLyricsfile('version: "1.0"\nmetadata:\n  title: Song\n  title: Again\n  artist: Singer\n'), /duplicate|yaml/i);
  assert.throws(() => parseLyricsfile('x'.repeat(1_000_001)), /large|size/i);
});

test('rejects invalid or out-of-order line and word timing and invalid metadata bounds', () => {
  const parse = (line, metadata = 'metadata: { title: Song, artist: Singer, duration_ms: 5000 }') =>
    parseLyricsfile(`version: '1.0'\n${metadata}\nlines:\n${line}`);
  assert.throws(() => parse("  - { text: bad, start_ms: -1, end_ms: 100 }"), /line.*timing/i);
  assert.throws(() => parse("  - { text: bad, start_ms: 1000, end_ms: 900 }"), /line.*timing/i);
  assert.throws(() => parse("  - text: bad\n    start_ms: 1000\n    end_ms: 2000\n    words:\n      - { text: x, start_ms: 1000, end_ms: 1500 }\n      - { text: y, start_ms: 1400, end_ms: 1800 }"), /word.*timing/i);
  assert.throws(() => parse("  - { text: bad, start_ms: 1000, end_ms: 6000 }"), /duration|timing/i);
  assert.throws(() => parse("  - { text: bad, start_ms: 1000, end_ms: 2000 }", 'metadata: { title: Song, artist: Singer, duration_ms: -1 }'), /duration/i);
  assert.throws(() => parse("  - { text: later, start_ms: 2000, end_ms: 2500 }\n  - { text: earlier, start_ms: 1000, end_ms: 1500 }"), /line.*order/i);
  assert.throws(() => parse("  - text: words\n    start_ms: 1000\n    end_ms: 2000\n    words:\n      - { text: words, end_ms: 1800 }"), /word.*start/i);
  assert.throws(() => parse("  - text: mismatch\n    start_ms: 1000\n    end_ms: 2000\n    words:\n      - { text: other, start_ms: 1000, end_ms: 1800 }"), /word text/i);
});
