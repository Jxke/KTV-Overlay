import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeYouTubeTrackIdentity } from '../src/core/youtube-track-identity.js';
import { selectConfidentRecord } from '../src/core/lrclib-match.js';

test('extracts Japanese song title and vocalist from a YouTube promo title', () => {
  const identity = normalizeYouTubeTrackIdentity({
    title: '【リゼロ】劇中歌『Stay Alive 〜Regain〜』｜高橋李依（エミリア役）スタジオ歌唱映像',
    artist: '「Re:ゼロから始める異世界生活」チャンネル【公式】'
  });
  assert.deepEqual(identity, { lookupTitle: 'Stay Alive 〜Regain〜', lookupArtist: '高橋李依' });
});

test('extracts the song credit before a quoted anime title in a Japanese cover video', () => {
  const identity = normalizeYouTubeTrackIdentity({
    title: '【全身全霊】FIRE!!／和田光司『デジモンフロンティア』OP arrange coverd by Yoru',
    artist: 'Yoru'
  });
  assert.deepEqual(identity, { lookupTitle: 'FIRE!!', lookupArtist: '和田光司' });
});

test('keeps a canonical artist-song video title when its quoted song is followed by MUSIC VIDEO', () => {
  const title = 'DAOKO × 米津玄師『打上花火』MUSIC VIDEO';
  assert.deepEqual(normalizeYouTubeTrackIdentity({ title, artist: 'Daoko' }), {
    lookupTitle: title, lookupArtist: 'Daoko'
  });
});

test('matches the canonical DAOKO title and channel artist to a same-recording timed candidate', () => {
  const title = 'DAOKO × 米津玄師『打上花火』MUSIC VIDEO';
  const identity = normalizeYouTubeTrackIdentity({ title, artist: 'Daoko' });
  const track = { ...identity, title, artist: 'Daoko', duration: 292.64 };
  const candidate = { trackName: title, artistName: 'Daoko', duration: 292.6475, syncedLyrics: '[00:01.00]sample lyric' };
  assert.equal(selectConfidentRecord([candidate], track), candidate);
});

test('uses YouTube music title and strips official suffixes while removing VEVO from artist', () => {
  const identity = normalizeYouTubeTrackIdentity({
    title: 'Blinding Lights (Official Music Video)',
    artist: 'TheWeekndVEVO'
  });
  assert.deepEqual(identity, { lookupTitle: 'Blinding Lights', lookupArtist: 'The Weeknd' });
});

test('extracts the credited artist and original title from an extended music video title', () => {
  assert.deepEqual(normalizeYouTubeTrackIdentity({
    title: 'Pokémon [GOTCHA!] Extended MV | BUMP OF CHICKEN - Acacia (Full Song)',
    artist: 'Gildrop'
  }), { lookupTitle: 'Acacia', lookupArtist: 'BUMP OF CHICKEN' });
});

test('uses channel identity to resolve either title-artist separator order', () => {
  assert.deepEqual(normalizeYouTubeTrackIdentity({ title: 'Song Title - Artist', artist: 'Artist - Topic' }), {
    lookupTitle: 'Song Title', lookupArtist: 'Artist'
  });
  assert.deepEqual(normalizeYouTubeTrackIdentity({ title: 'Artist – Song Title', artist: 'ArtistVEVO' }), {
    lookupTitle: 'Song Title', lookupArtist: 'Artist'
  });
});

test('accepts a near-duration timed candidate only when song title and performer match', () => {
  const track = { title: 'Stay Alive ～Regain～', artist: '高橋李依', duration: 278 };
  const candidate = { trackName: 'Stay Alive ～Regain～', artistName: 'エミリア（CV：高橋李依）', duration: 291, syncedLyrics: '[00:01.00]歌詞' };
  assert.equal(selectConfidentRecord([candidate], track), candidate);
  assert.equal(selectConfidentRecord([{ ...candidate, duration: 320 }], track), null);
  assert.equal(selectConfidentRecord([{ ...candidate, artistName: '別の歌手' }], track), null);
});

test('matches the official Acacia edit and rejects the extended recording', () => {
  const track = { title: 'Acacia', artist: 'BUMP OF CHICKEN', duration: 194.941, language: 'ja' };
  const official = { id: 13120209, trackName: 'Acacia', artistName: 'BUMP OF CHICKEN', duration: 194.952, syncedLyrics: '[00:01.00]日本語' };
  const extended = { ...official, id: 9323431, duration: 262, hasWordSync: true };
  assert.equal(selectConfidentRecord([extended, official], track), official);
  assert.equal(selectConfidentRecord([official], { ...track, duration: 300 }), null);
});

test('matches quoted DAOKO promo and numbered FIRE catalog entries', () => {
  const fireworks = { trackName: '打上花火', artistName: 'DAOKO×米津玄師', duration: 293, syncedLyrics: '[00:01.00]日本語' };
  const track = { ...normalizeYouTubeTrackIdentity({ title: 'DAOKO × 米津玄師『打上花火』MUSIC VIDEO', artist: 'Daoko' }), duration: 292.6475 };
  assert.equal(selectConfidentRecord([fireworks], track), fireworks);
  const fire = { trackName: '01 - FIRE!!', artistName: '和田光司', duration: 249.7338, syncedLyrics: '[00:01.00]日本語' };
  const fireTrack = { ...normalizeYouTubeTrackIdentity({ title: '【全身全霊】FIRE!!／和田光司『デジモンフロンティア』OP arrange coverd by Yoru', artist: 'Yoru' }), duration: 250 };
  assert.equal(selectConfidentRecord([fire], fireTrack), fire);
  assert.equal(selectConfidentRecord([{ ...fire, trackName: 'FIRE!! (instrumental)' }], fireTrack), null);
});

test('prefers the requested lyric script among equally timed records', () => {
  const base = { trackName: 'Acacia', artistName: 'BUMP OF CHICKEN', duration: 195 };
  const romanized = { ...base, syncedLyrics: '[00:01.00]romanized text' };
  const native = { ...base, syncedLyrics: '[00:01.00]日本語かな' };
  assert.equal(selectConfidentRecord([romanized, native], { title: 'Acacia', artist: base.artistName, duration: 195, language: 'ja' }), native);
});

test('matches bilingual titles without accepting different versions or partial artist names', () => {
  const candidate = { trackName: 'アカシア - Acacia', artistName: 'BUMP OF CHICKEN', duration: 262, syncedLyrics: '[00:01.00]日本語' };
  const track = { title: 'Acacia', artist: 'BUMP OF CHICKEN', duration: 262 };
  assert.equal(selectConfidentRecord([candidate], track), candidate);
  assert.equal(selectConfidentRecord([{ ...candidate, artistName: 'BUMP OF CHICKEN Tribute' }], track), null);
  assert.equal(selectConfidentRecord([{ ...candidate, trackName: 'Acacia (Live)' }], track), null);
});

test('retains English punctuation and multiword artist identities for catalog queries', async () => {
  const { searchTerms } = await import('../src/core/lrclib-match.js');
  const track = { title: 'Don’t Stop!', artist: 'The Example Band', duration: 180, language: 'en' };
  assert.deepEqual(searchTerms(track)[0], { title: 'Don’t Stop!', artists: ['The Example Band'] });
  const correct = { trackName: "Don't Stop!", artistName: 'The Example Band', duration: 180, syncedLyrics: '[00:01.00]English words' };
  assert.equal(selectConfidentRecord([correct], track), correct);
  assert.equal(selectConfidentRecord([{ ...correct, artistName: 'The Example Band Tribute' }], track), null);
});

test('matches bilingual artist credits and prefers Chinese text when requested', () => {
  const track = { title: '我沒想過會這樣失去你', artist: '菲道尔 Firdhaus', duration: 327, language: 'zh' };
  const base = { trackName: track.title, artistName: 'Firdhaus', duration: 327 };
  const latin = { ...base, syncedLyrics: '[00:01.00]romanized words' };
  const native = { ...base, syncedLyrics: '[00:01.00]中文歌詞' };
  assert.equal(selectConfidentRecord([latin, native], track), native);
});
