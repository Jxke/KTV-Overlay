import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc } from '../src/core/lyrics.js';
import { addMandarinPinyin } from '../src/core/pinyin.js';
import { projectLyricsPosition } from '../src/core/clock.js';

test('adds tone marked pinyin above each Han character and keeps punctuation and Latin text', () => {
  const source = parseLrc('[00:02]我願變成童話裡！Hello');
  source.source = 'youtube-captions';
  const enriched = addMandarinPinyin(source);
  assert.deepEqual(enriched.lines[0].tokens.map(({ text, reading }) => [text, reading]), [
    ['我', 'wǒ'], ['願', 'yuàn'], ['變', 'biàn'], ['成', 'chéng'], ['童', 'tóng'], ['話', 'huà'], ['裡', 'lǐ'], ['！', ''], ['Hello', '']
  ]);
  assert.ok(enriched.lines[0].tokens.every(token => token.readingSource === 'generated-pinyin-pro' || !token.reading));
  assert.equal(enriched.lines[0].tokens[0].start, null);
  assert.equal(enriched.lines[0].tokens[0].estimatedStart, 2);
  assert.equal(enriched.timingGranularity, 'line');
  assert.equal(addMandarinPinyin(enriched).lines[0].tokens.length, enriched.lines[0].tokens.length);
});

test('shares true token timing across its character readings without claiming syllable precision', () => {
  const source = { language: 'zh-Hant', lines: [{ start: 1, end: 5, tokens: [{ text: '银行', start: 2, end: 4, estimatedStart: 2, estimatedEnd: 4 }] }] };
  const tokens = addMandarinPinyin(source).lines[0].tokens;
  assert.deepEqual(tokens.map(token => [token.text, token.reading, token.start, token.end, token.timingSource]), [
    ['银', 'yín', 2, 4, 'shared-token'], ['行', 'háng', 2, 4, 'shared-token']
  ]);
});

test('preserves supplied readings and skips explicitly non-Mandarin captions', () => {
  const supplied = { text: '银行', reading: 'yin hang', readingSource: 'user' };
  const english = { text: 'Bank' };
  const mixed = addMandarinPinyin({ language: 'zh', lines: [{ start: 1, end: 3, tokens: [supplied, english] }] });
  assert.deepEqual(mixed.lines[0].tokens.map(t => t.reading), ['yin', 'hang', undefined]);
  assert.equal(mixed.lines[0].tokens[2], english);
  const source = { source: 'youtube-captions', language: 'ja', lines: [{ start: 0, end: 3, tokens: [{ text: '星', reading: 'hoshi' }] }] };
  assert.equal(addMandarinPinyin(source).lines[0].tokens[0].reading, 'hoshi');
  const withMandarin = { ...source, language: 'yue' };
  assert.equal(addMandarinPinyin(withMandarin).lines[0].tokens[0].reading, 'hoshi');
  const japanese = parseLrc('[00:01]星を見上げる');
  assert.equal(addMandarinPinyin(japanese).lines[0].tokens[0].reading, '');
  for (const language of ['jpn', 'ko', 'kor']) {
    const hanOnly = { language, lines: [{ start: 0, end: 2, tokens: [{ text: '星' }] }] };
    assert.equal(addMandarinPinyin(hanOnly).lines[0].tokens[0].reading || '', '', `${language} lyrics must not receive Mandarin readings`);
  }
});

test('leaves English lyrics unchanged and never labels them as generated pinyin', () => {
  const source = { language: 'en', lines: [{ start: 0, end: 2, text: 'Hello there', tokens: [{ text: 'Hello' }, { text: 'there' }] }] };
  const result = addMandarinPinyin(source);
  assert.equal(result, source);
  assert.ok(result.lines[0].tokens.every(token => !token.reading));
});

test('uses phrase context for polyphonic characters and enriches Mandarin LRCLIB lines', () => {
  const source = parseLrc('[00:02]银行 重复');
  const enriched = addMandarinPinyin(source);
  assert.deepEqual(enriched.lines[0].tokens.map(token => token.reading), ['yín', 'háng', 'chóng', 'fù']);
});

test('applies lyric offset to the playback projection without changing source clock', () => {
  const playback = { duration: 100, position: 10, playing: false, receivedAt: 1000, rate: 1 };
  assert.equal(projectLyricsPosition(playback, 2, 1000), 8);
  assert.equal(projectLyricsPosition(playback, -1.5, 1000), 11.5);
});
test('Traditional Chinese keeps original characters and reads the train compound correctly', () => {
  const tokens = addMandarinPinyin(parseLrc('[00:01]列車開')).lines[0].tokens;
  assert.equal(tokens.map(t=>t.text).join(''), '列車開');
  assert.equal(tokens.map(t=>t.reading).join(' '), 'liè chē kāi');
});
