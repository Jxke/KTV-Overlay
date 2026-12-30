import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseUltraStar, parseAssKaraoke, parseLyricsFile } from '../src/core/import-formats.js';

test('UltraStar uses quarter-beat BPM conversion, millisecond gap, and exact note intervals', () => {
  const txt = '\uFEFF#TITLE:Fixture\n#ARTIST:Local\n#BPM:120\n#GAP:250\n: 8 4 0 hello \n: 12 8 0 world\n- 20\n';
  const lyrics = parseUltraStar(txt);
  assert.equal(lyrics.title, 'Fixture');
  assert.equal(lyrics.lines.length, 1);
  assert.equal(lyrics.lines[0].start, 1.25);
  assert.equal(lyrics.lines[0].tokens[0].start, 1.25);
  assert.equal(lyrics.lines[0].tokens[0].end, 1.75);
  assert.equal(lyrics.lines[0].tokens[1].start, 1.75);
  assert.equal(lyrics.lines[0].end, 2.75);
  assert.equal(lyrics.timingGranularity, 'token');
});

test('UltraStar rejects relative mode with an actionable error', () => {
  assert.throws(() => parseUltraStar('#BPM:100\n#RELATIVE:yes\n: 0 4 0 hi\n- 4 4'), /RELATIVE.*not supported/i);
  assert.throws(() => parseUltraStar('#VERSION:2.0.0\n#BPM:100\n: 0 4 0 hi\n- 4'), /version 2\.0\.0 is not supported/i);
  assert.throws(() => parseUltraStar('#BPM:100\n#RELATIVE:maybe\n: 0 4 0 hi'), /RELATIVE must be yes or no/i);
});

test('UltraStar stops at E, retains inter-note spacing, and exposes neutral voice IDs', () => {
  const lyrics = parseUltraStar('#LANGUAGE:Japanese\n#BPM:100\nP1\n: 0 4 0 hello \n: 4 4 0 world\n- 8\nP2\n: 8 4 0 ignored\nE\n: 12 4 0 after-end\n');
  assert.equal(lyrics.language, 'ja');
  assert.equal(lyrics.lines[0].text, 'hello world');
  assert.equal(lyrics.lines[0].tokens[0].text, 'hello ');
  assert.equal(lyrics.lines[0].voiceId, 'P1');
  assert.equal(lyrics.lines[1].voiceId, 'P2');
  assert.equal(lyrics.lines.length, 2);
  assert.equal(lyrics.lines[0].singer, null);
});

test('UltraStar rejects empty and overlapping duet phrases clearly', () => {
  assert.throws(() => parseUltraStar('#BPM:100\nE\n'), /no timed lyric notes/i);
  assert.throws(() => parseUltraStar('#BPM:100\nP1\n: 0 8 0 one\n- 8\nP2\n: 4 8 0 two\n- 12'), /overlapping lyric lines/i);
});

test('ASS reads Dialogue event field order and karaoke centiseconds, including BOM', () => {
  const ass = '\uFEFF[Script Info]\nTitle: Fixture\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default, Arial\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\k25}hello {\\kf50}world!\n';
  const lyrics = parseAssKaraoke(ass);
  assert.equal(lyrics.title, 'Fixture');
  assert.equal(lyrics.lines[0].start, 1);
  assert.equal(lyrics.lines[0].end, 2.5);
  assert.deepEqual(lyrics.lines[0].tokens.map(token => [token.text, token.start, token.end]), [
    ['hello', 1, 1.25], ['world!', 1.25, 1.75]
  ]);
});

test('ASS rejects untimed lyrics, empty syllable tags, and unsupported absolute karaoke timing', () => {
  const prefix = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  assert.throws(() => parseAssKaraoke(`${prefix}Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,plain text`), /untimed lyric text/i);
  assert.throws(() => parseAssKaraoke(`${prefix}Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,{\\k10}hi{\\k20}`), /no following syllable text/i);
  assert.throws(() => parseAssKaraoke(`${prefix}Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,{\\kt10}hi`), /\\kt timing is not supported/i);
});

test('file dispatcher identifies supported lyric extensions', () => {
  assert.equal(parseLyricsFile('song.txt', '#BPM:120\n: 0 4 0 hi\n- 4').source, 'ultrastar-import');
  assert.equal(parseLyricsFile('song.ass', '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,{\\k100}hi').source, 'ass-import');
  assert.equal(parseLyricsFile('song.lrc', '[00:01.00]hi').source, 'lrc-import');
});

test('bundled original-demo UltraStar sample uses the same invented phrase and cue span', () => {
  const samplePath = fileURLToPath(new URL('../examples/original-demo-ultrastar.txt', import.meta.url));
  const lyrics = parseUltraStar(readFileSync(samplePath, 'utf8'));
  assert.equal(lyrics.title, 'Original KTV Overlay Demo - Mandarin Phrase');
  assert.equal(lyrics.lines[0].text, '星光轻轻落在静静的河面上');
  assert.deepEqual(lyrics.lines[0].tokens.map(token => [token.start, token.end]), [
    [0, 0.6], [0.6, 1.2], [1.2, 1.8], [1.8, 2.4], [2.4, 4]
  ]);
});
