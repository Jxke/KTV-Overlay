import test from 'node:test';
import assert from 'node:assert/strict';
import { isPlaybackEligible } from '../src/core/playback-filter.js';

test('accepts YouTube Music only, while keeping Spotify playback eligible', () => {
  assert.equal(isPlaybackEligible({ source: 'youtube', category: 'Music' }), true);
  assert.equal(isPlaybackEligible({ source: 'youtube', category: 'Sports' }), false);
  assert.equal(isPlaybackEligible({ source: 'youtube', category: '' }), false);
  assert.equal(isPlaybackEligible({ source: 'youtube' }), false);
  assert.equal(isPlaybackEligible({ source: 'spotify' }), true);
});

test('admits clearly labeled music videos with a misassigned YouTube category', () => {
  assert.equal(isPlaybackEligible({
    source: 'youtube', category: 'People & Blogs',
    title: 'DAOKO × Kenshi Yonezu “Fireworks” MUSIC VIDEO'
  }), true);
  assert.equal(isPlaybackEligible({
    source: 'youtube', category: 'People & Blogs',
    title: 'Pokémon [GOTCHA!] Extended MV | BUMP OF CHICKEN - Acacia (Full Song)'
  }), true);
});

test('recognizes explicit Chinese, Japanese, Korean, and Thai lyric or music-video titles', () => {
  for (const title of [
    '林俊杰《修炼爱情》官方歌词版',
    '【歌詞付】FIRE!! / 和田光司',
    '전영호 - Butter-Fly 뮤직비디오 가사',
    'เพลงใหม่ มิวสิควิดีโอ เนื้อเพลง'
  ]) {
    assert.equal(isPlaybackEligible({ source: 'youtube', category: 'People & Blogs', title }), true, title);
  }
});

test('does not treat captions or generic official labels as music evidence', () => {
  assert.equal(isPlaybackEligible({ source: 'youtube', category: 'People & Blogs', title: 'Official travel vlog', caption: { text: 'Hello everyone' } }), false);
  assert.equal(isPlaybackEligible({ source: 'youtube', category: 'People & Blogs', title: 'My conversation with a musician', caption: { text: 'Here is the chorus' } }), false);
  assert.equal(isPlaybackEligible({ source: 'youtube', category: '', title: 'Weekend in Tokyo' }), false);
});
test('a missing playlist category can use a matching artist credit on a song-length video', () => {
  const video = { source: 'youtube', title: 'Joji - Die For You', artist: 'Joji', duration: 212, category: '' };
  assert.equal(isPlaybackEligible(video), true);
  assert.equal(isPlaybackEligible({ ...video, artist: 'Travel channel' }), false);
  assert.equal(isPlaybackEligible({ ...video, duration: 1800 }), false);
  assert.equal(isPlaybackEligible({ ...video, category: 'News' }), false);
});
