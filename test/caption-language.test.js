import test from 'node:test';
import assert from 'node:assert/strict';
import { inferCaptionLanguage, inferLyricsLanguage } from '../src/core/caption-language.js';

test('uses the YouTube text-track language for Japanese or Korean captions', () => {
  assert.equal(inferCaptionLanguage({ caption: { trackId: 'Japanese (auto-generated)' } }), 'ja');
  assert.equal(inferCaptionLanguage({ caption: { trackId: 'ko' } }), 'ko');
});

test('detects Japanese and Korean scripts when track labels are missing', () => {
  assert.equal(inferCaptionLanguage({ caption: { text: '胸の中' }, title: '歌詞' }), 'ja');
  assert.equal(inferCaptionLanguage({ caption: { text: '별빛을' } }), 'ko');
});

test('infers Japanese from lyric script so Han characters are not assigned Mandarin pinyin', () => {
  assert.equal(inferLyricsLanguage({ lines: [{ text: '胸の中で' }] }), 'ja');
  assert.equal(inferLyricsLanguage({ lines: [{ text: '夢幻' }] }), '');
});
