import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportedLyrics, parseLrc, cacheKey } from '../src/core/lyrics.js';
import { validatePlayback, projectPosition } from '../src/core/clock.js';
import { selectConfidentRecord, selectDirectRecord, trackAliases } from '../src/core/lrclib-match.js';

test('preserves user token readings and exact timing provenance', () => {
  const lyrics = parseImportedLyrics({
    title: 'Test Song', artist: 'Test Artist',
    lines: [{ start: 2, end: 5, tokens: [{ text: 'hello', reading: 'heh-loh', start: 2.1, end: 2.7 }] }]
  });
  assert.equal(lyrics.lines[0].tokens[0].reading, 'heh-loh');
  assert.equal(lyrics.lines[0].tokens[0].start, 2.1);
  assert.equal(lyrics.timingGranularity, 'token');
  assert.equal(lyrics.lines[0].tokens[0].readingSource, 'user');
});

test('rejects malformed tokens instead of inventing readings', () => {
  assert.throws(() => parseImportedLyrics({ lines: [{ start: 0, end: 1, tokens: [{ text: 'x', start: 0.5, end: 0.2 }] }] }), /timing/);
  const lyrics = parseImportedLyrics({ lines: [{ start: 0, end: 1, tokens: [{ text: 'word', start: 0, end: 1 }] }] });
  assert.equal(lyrics.lines[0].tokens[0].reading, '');
});

test('parses LRC as line-timed lyrics and records no phonetic reading', () => {
  const parsed = parseLrc('[00:01.20]First phrase\n[00:03.50]Second phrase');
  assert.equal(parsed.timingGranularity, 'line');
  assert.deepEqual(parsed.lines.map(line => line.start), [1.2, 3.5]);
  assert.equal(parsed.lines[0].tokens[0].text, 'First');
  assert.equal(parsed.lines[0].tokens[0].reading, '');
  assert.equal(parsed.lines[0].tokens[0].timingSource, 'estimated');
});

test('LRC keeps the same token bounds as imported lyrics before generating readings', () => {
  assert.throws(() => parseLrc('[00:01]' + '字'.repeat(301)), /token text/);
  assert.throws(() => parseLrc('[00:01]' + 'word '.repeat(201)), /too many tokens/);
  assert.equal(parseLrc('[00:01]' + 'word '.repeat(200)).lines[0].tokens.length, 200);
});

test('LRCLIB fixture flows through confident match and into renderer-ready timed lines', () => {
  const playback = { title: 'I Want to Live', artist: 'Borislav Slavov', duration: 233, source: 'spotify', sourceId: 'fixture' };
  const record = { id: 3396226, trackName: 'I Want to Live', artistName: 'Borislav Slavov', duration: 233, syncedLyrics: '[00:17.12]I feel your breath\n[00:20.31]upon my neck' };
  const matched = selectConfidentRecord([record], playback);
  assert.equal(matched.id, 3396226);
  const lyrics = parseLrc(matched.syncedLyrics);
  lyrics.title = playback.title;
  assert.equal(lyrics.source, 'lrclib');
  assert.equal(lyrics.lines[0].start, 17.12);
  assert.equal(lyrics.lines[0].end, 20.31);
  assert.equal(lyrics.lines[0].tokens[0].text, 'I');
  assert.equal(lyrics.lines[0].tokens[0].estimatedStart, 17.12);
});

test('Spotify rounding reuses the playing track and its saved timing without merging other songs', () => {
  const track = { source: 'spotify', sourceId: '/album/example', artist: 'Singer', title: 'One', duration: 131 };
  const key = cacheKey(track);
  const shorter = { ...track, duration: 130 };
  const state = { lastSource: key, cache: {}, preferences: {} };
  assert.equal(cacheKey(shorter, state), key);
  state.lastSource = null;
  state.cache[key] = { value: {} };
  assert.equal(cacheKey(shorter, state), key);
  state.cache[cacheKey(shorter)] = { value: {} };
  state.preferences[key] = { audioTiming: { offset: 0 } };
  assert.equal(cacheKey(shorter, state), key);
  for (const change of [{ duration: 129 }, { title: 'Two' }, { artist: 'Other' }, { sourceId: '/album/other' }]) {
    assert.notEqual(cacheKey({ ...shorter, ...change }, state), key);
  }
});

test('cache identity distinguishes duration and playback source', () => {
  const base = { title: ' Song ', artist: 'Artist', duration: 180, source: 'youtube', sourceId: 'abc' };
  assert.notEqual(cacheKey(base), cacheKey({ ...base, duration: 181 }));
  assert.notEqual(cacheKey(base), cacheKey({ ...base, source: 'spotify' }));
});

test('LRCLIB aliases separate parenthetical Chinese title and Latin artist name', () => {
  const aliases = trackAliases({ title: '菲道尔 Firdhaus - WMXGHZYSQN （我沒想過會這樣失去你）', artist: '菲道尔 Firdhaus', duration: 327 });
  assert.ok(aliases.titles.includes('我沒想過會這樣失去你'));
  assert.ok(aliases.artists.includes('firdhaus'));
  const candidate = { trackName: '我沒想過會這樣失去你', artistName: 'Firdhaus', duration: 329, syncedLyrics: '[00:01.00]line' };
  assert.equal(selectConfidentRecord([candidate], { title: '菲道尔 Firdhaus - WMXGHZYSQN （我沒想過會這樣失去你）', artist: '菲道尔 Firdhaus', duration: 327 }), candidate);
});

test('accepts an LRCLIB word-synced Lyricsfile even when no LRC mirror is present', () => {
  const record = { trackName: 'Still Alive', artistName: 'Jonathan Coulton', duration: 176.4, hasWordSync: true, lyricsfile: `version: '1.0'\nmetadata: { title: 'Still Alive', artist: 'Jonathan Coulton' }\nlines:\n  - { text: 'This was a triumph', start_ms: 100, end_ms: 2100 }` };
  assert.equal(selectConfidentRecord([record], { title: 'Still Alive', artist: 'Jonathan Coulton', duration: 176 }), record);
});

test('LRCLIB fallback rejects mismatched title, artist, and duration', () => {
  const track = { title: 'Track (正確歌名)', artist: 'Artist Latin 中文名', duration: 327 };
  const plausible = { trackName: '正確歌名', artistName: 'Artist', duration: 334, syncedLyrics: '[00:01.00]line' };
  assert.equal(selectConfidentRecord([plausible], track), null);
  assert.equal(selectConfidentRecord([{ ...plausible, duration: 333 }], track), null);
  assert.equal(selectConfidentRecord([{ ...plausible, duration: 327, trackName: 'Other song' }], track), null);
  assert.equal(selectConfidentRecord([{ ...plausible, duration: 327, artistName: 'Different artist' }], track), null);
});

test('LRCLIB direct get response is held to the same title, artist, and duration match', () => {
  const playback = { title: 'Golden', artist: 'Harry Styles', duration: 208 };
  const correct = { trackName: 'Golden', artistName: 'Harry Styles', duration: 208, syncedLyrics: '[00:01.00]Right song' };
  const wrong = { ...correct, trackName: 'Golden Hour', artistName: 'JVKE' };
  assert.equal(selectDirectRecord(correct, playback), correct);
  assert.equal(selectDirectRecord(wrong, playback), null);
  assert.equal(selectDirectRecord({ ...correct, duration: 300 }, playback), null);
});

test('rejects placeholder synced lyrics and falls through to a real timed catalog result', () => {
  const playback = { title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 214 };
  const placeholder = { trackName: playback.title, artistName: playback.artist, duration: 214, syncedLyrics: '[00:00.00]probe' };
  const real = { ...placeholder, id: 2, syncedLyrics: '[00:18.90]We\'re no strangers to love\n[00:22.61]You know the rules and so do I' };
  assert.equal(selectDirectRecord(placeholder, playback), null);
  assert.equal(selectConfidentRecord([placeholder, real], playback), real);
});

test('validates bounded playback payload and projects a running clock', () => {
  const playback = validatePlayback({ title: 'Song', artist: 'Artist', duration: 100, position: 10, playing: true, rate: 1, source: 'youtube', sourceId: 'vid' });
  assert.equal(projectPosition(playback, playback.receivedAt + 3000), 13);
  assert.throws(() => validatePlayback({ title: 'Song', artist: 'Artist', duration: 100, position: -5, playing: true, rate: 1, source: 'youtube' }), /position/);
});

