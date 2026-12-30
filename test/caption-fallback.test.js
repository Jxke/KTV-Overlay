import test from 'node:test';
import assert from 'node:assert/strict';
import { canUseLiveCaptionFallback, shouldRequestLiveCaptions } from '../src/core/caption-fallback.js';

test('live captions fill a missing source and refresh only their own fallback', () => {
  assert.equal(canUseLiveCaptionFallback(null), true);
  assert.equal(canUseLiveCaptionFallback({ source: 'live-youtube-captions' }), true);
});

test('timed catalog lookup gets first chance before captions replace the lyric display', () => {
  assert.equal(canUseLiveCaptionFallback(null, { state: 'loading' }), false);
  assert.equal(canUseLiveCaptionFallback(null, { state: 'no-match' }), true);
  assert.equal(canUseLiveCaptionFallback(null, { state: 'error' }), true);
  assert.equal(canUseLiveCaptionFallback({ source: 'live-youtube-captions' }, { state: 'loading' }), false);
});

test('caption request bypasses only cached imported transcript ends, not exact timed lyric cache', () => {
  const playback = { source: 'youtube', sourceId: 'video' };
  const cache = (source) => ({ value: { source }, expiresAt: 5000 });
  assert.equal(shouldRequestLiveCaptions(playback, { sameSource: true, cached: cache('youtube-captions'), now: 1000 }), true);
  assert.equal(shouldRequestLiveCaptions(playback, { sameSource: true, cached: cache('ultrastar-import'), now: 1000 }), false);
  assert.equal(shouldRequestLiveCaptions(playback, { sameSource: true, currentLyrics: { source: 'youtube-captions' }, now: 1000 }), true);
  assert.equal(shouldRequestLiveCaptions({ ...playback, sourceId: 'advertisement' }, { sameSource: false, now: 1000 }), false);
});

test('live captions never replace imported, cached, or LRCLIB timed lyrics', () => {
  for (const source of ['user-import', 'ultrastar-import', 'ass-import', 'youtube-captions', 'lrclib']) {
    assert.equal(canUseLiveCaptionFallback({ source }), false, `${source} should have priority`);
  }
});
