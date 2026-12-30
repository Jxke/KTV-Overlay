import test from 'node:test';
import assert from 'node:assert/strict';
import { addRomanization, addRomanizationAsync } from '../src/core/romanization.js';

test('romanizes clear kana while keeping original tokens and cue timing', () => {
  const source = { language: 'ja', lines: [{ start: 1, end: 3, tokens: [{ text: 'ひらがな', start: 1.2, end: 2.8 }] }] };
  const result = addRomanization(source);
  assert.deepEqual(result.lines[0].tokens.map(({ text, reading, start, end }) => [text, reading, start, end]), [['ひらがな', 'hiragana', 1.2, 2.8]]);
});

test('romanizes Hangul with Revised Romanization and preserves source text', () => {
  const result = addRomanization({ lines: [{ start: 0, end: 2, tokens: [{ text: '행복' }] }] });
  assert.equal(result.lines[0].tokens[0].text, '행복');
  assert.equal(result.lines[0].tokens[0].reading, 'haengbok');
});

test('does not infer readings for Han-only Japanese or overwrite supplied readings', () => {
  const source = { language: 'ja', lines: [{ tokens: [{ text: '星' }, { text: 'かな', reading: 'kana-user' }] }] };
  const result = addRomanization(source);
  assert.deepEqual(result.lines[0].tokens.map(token => token.reading || ''), ['', 'kana-user']);
});

test('leaves mixed kanji and kana unresolved rather than guessing a kanji reading', () => {
  const result = addRomanization({ lines: [{ tokens: [{ text: '食べる' }] }] });
  assert.equal(result.lines[0].tokens[0].reading || '', '');
});

test('uses the local Japanese analyzer for mixed kanji and kana without changing source or timing', async () => {
  const source = {
    language: 'ja',
    lines: [{ start: 1, end: 3, tokens: [{ text: '食べる', start: 1.2, end: 2.8 }] }],
  };
  const result = await addRomanizationAsync(source);
  const token = result.lines[0].tokens[0];
  assert.deepEqual([token.text, token.reading, token.start, token.end], ['食べる', 'taberu', 1.2, 2.8]);
});

test('leaves analyzer-unknown Japanese text unresolved', async () => {
  const source = { lines: [{ tokens: [{ text: '𠮷べる' }] }] };
  const result = await addRomanizationAsync(source);
  assert.equal(result.lines[0].tokens[0].reading || '', '');
});

test('does not apply the Japanese dictionary to explicitly Chinese Han lyrics', async () => {
  const source = { language: 'zh-Hans', lines: [{ tokens: [{ text: '我爱你' }] }] };
  const result = await addRomanizationAsync(source);
  assert.equal(result.lines[0].tokens[0].reading || '', '');
});

test('does not reinterpret Chinese or Korean Han characters as Japanese', async () => {
  for (const language of ['zh-Hant', 'yue', 'ko-KR']) {
    const source = { language, lines: [{ tokens: [{ text: '東京', start: 1, end: 2 }] }] };
    const result = await addRomanizationAsync(source);
    assert.equal(result.lines[0].tokens[0].reading || '', '');
    assert.deepEqual(result.lines[0].tokens[0], source.lines[0].tokens[0]);
  }
});

test('adds Thai RTGS readings without changing supplied readings or timing', () => {
  const source = { language: 'th', lines: [{ start: 1, end: 4, tokens: [
    { text: 'สวัสดี', start: 1, end: 2 },
    { text: 'รักเธอ', start: 2, end: 3 },
    { text: 'เธอ', reading: 'thoe-user', start: 3, end: 4 }
  ] }] };
  const tokens = addRomanization(source).lines[0].tokens;
  assert.deepEqual(tokens.map(t => [t.text, t.reading, t.start, t.end]), [
    ['สวัสดี', 'sawatdi', 1, 2], ['รักเธอ', 'rak thoe', 2, 3], ['เธอ', 'thoe-user', 3, 4]
  ]);
  assert.equal(tokens[0].readingSource, 'generated-thai-rtgs');
});
test('Japanese words get separate readings and subdivide a real cue without losing its bounds', async () => {
  const lyric = { language: 'ja', lines: [{ text: '星が輝く', tokens: [{ text: '星が輝く', start: 2, end: 5 }] }] };
  const { tokens } = (await addRomanizationAsync(lyric)).lines[0];
  assert.equal(tokens.map(t => t.text).join(''), '星が輝く');
  assert.ok(tokens.length >= 2);
  assert.ok(tokens.every(t => t.reading && t.start === 2 && t.end === 5 && t.timingSource === 'shared-token'));
  assert.equal(tokens[0].estimatedStart, 2);
  assert.equal(tokens.at(-1).estimatedEnd, 5);
});
