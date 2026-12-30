import test from 'node:test';
import assert from 'node:assert/strict';
import { parseImportedLyrics } from '../src/core/lyrics.js';
import { mergePronunciations } from '../src/core/pronunciation.js';

test('merges alternating source and pronunciation lines across repeated lyrics without changing line times', () => {
  const source = parseImportedLyrics({ lines: [
    { start: 1, end: 2, text: '星光', tokens: [{ text: '星光' }] },
    { start: 3, end: 4, text: '星光', tokens: [{ text: '星光' }] },
    { start: 5, end: 6, text: '別處', tokens: [{ text: '別處' }] }
  ] });
  const result = mergePronunciations(source, '星光\nxīng guāng\n星光\nxīng guāng\n失われた\nushinawareta');
  assert.deepEqual([result.matchedLines, result.unmatchedPairs, result.unmatchedLyrics], [2, 1, 1]);
  assert.deepEqual(result.lyrics.lines.slice(0, 2).map(line => line.start), [1, 3]);
  assert.deepEqual(result.lyrics.lines[0].tokens.map(token => [token.text, token.reading]), [['星', 'xīng'], ['光', 'guāng']]);
  assert.equal(result.lyrics.lines[0].tokens[0].start, null);
  assert.equal(result.lyrics.lines[0].tokens[0].timingSource, 'estimated');
});

test('uses a phrase reading if syllables do not align and preserves exact token timings when aligned', () => {
  const source = parseImportedLyrics({ lines: [
    { start: 1, end: 3, text: '風來', tokens: [{ text: '風來' }] },
    { start: 4, end: 6, text: '星光', tokens: [{ text: '星', start: 4, end: 5 }, { text: '光', start: 5, end: 6 }] }
  ] });
  const result = mergePronunciations(source, '風來\nkaze ga kita\n星光\nxīng guāng');
  assert.equal(result.lyrics.lines[0].tokens.length, 1);
  assert.equal(result.lyrics.lines[0].tokens[0].reading, 'kaze ga kita');
  assert.deepEqual(result.lyrics.lines[1].tokens.map(token => [token.start, token.end, token.reading]), [[4, 5, 'xīng'], [5, 6, 'guāng']]);
});

test('rejects unpaired pronunciation lines instead of silently shifting later pairs', () => {
  assert.throws(() => mergePronunciations({ lines: [] }, '星光\nxīng\n孤行'), /pairs/);
});
