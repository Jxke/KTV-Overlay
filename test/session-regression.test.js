import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePlayback } from '../src/core/clock.js';
import { isPlaybackEligible, playbackAction } from '../src/core/playback-filter.js';
import { LiveCaptionSession, captionSnapshot } from '../src/core/live-caption-session.js';
import { canUseLiveCaptionFallback } from '../src/core/caption-fallback.js';
import { inferLyricsLanguage, acceptsCaption } from '../src/core/caption-language.js';
import { parseLrc } from '../src/core/lyrics.js';
import { normalizeYouTubeTrackIdentity } from '../src/core/youtube-track-identity.js';
import { lookupLrclib } from '../src/core/catalog-search.js';

const track = { source: 'youtube', sourceId: 'one', tabId: '12', title: 'Song', artist: 'Band', category: 'Music', duration: 200, position: 3, playing: true, rate: 1, receivedAt: 1000 };
const cue = { start: 2, end: 5, text: 'Observed lyric', method: 'visible-caption', trackId: '' };
test('paused tabs, other videos and other ads cannot clear a playing session', () => {
  for (const patch of [{ playing: false }, { category: 'News' }, { sourceId: 'advertisement' }, {}]) {
    assert.equal(playbackAction(track, { ...track, sourceId: 'two', tabId: '15', ...patch }, 1200), 'ignore');
  }
  assert.equal(playbackAction(track, { ...track, category: 'News' }, 1200), 'clear');
  assert.equal(playbackAction(track, { ...track, sourceId: 'two' }, 1200), 'accept');
  assert.equal(playbackAction(null, { ...track, playing: false }, 1200), 'ignore');
  assert.equal(playbackAction(track, { ...track, tabId: '15' }, 8000), 'accept');
  assert.equal(isPlaybackEligible({ ...track, sourceId: 'advertisement' }), false);
});
test('Spotify visible lyrics and language hints survive the bridge', () => {
  const { receivedAt, ...base } = track;
  const result = validatePlayback({ ...base, source: 'spotify', language: 'ja', caption: { ...cue, language: 'ja' } });
  assert.equal(result.tabId, '12');
  assert.equal(result.caption.language, 'ja');
  assert.ok(canUseLiveCaptionFallback({ source: 'live-spotify-lyrics' }));
});
test('a changed caption end is published and live history stays small without reversing slots', () => {
  const session = new LiveCaptionSession();
  session.update({ ...track, caption: cue });
  const first = captionSnapshot(session.lines);
  session.update({ ...track, caption: { ...cue, ended: true, end: 3 } });
  assert.notEqual(captionSnapshot(session.lines).signature, first.signature);
  for (let i = 4; i < 42; i++) session.update({ ...track, position: i, caption: { ...cue, start: i, end: i+1 } });
  const { lines } = captionSnapshot(session.lines);
  assert.ok(lines.length <= 8);
  assert.equal(lines.length % 2, session.lines.length % 2);
});
test('original language is independent of user-selected subtitles', () => {
  assert.equal(inferLyricsLanguage({ lines: [{ text: '별빛' }] }, { caption: { trackId: 'Japanese' } }), 'ko');
  assert.equal(acceptsCaption({ ...track, language: 'ja', caption: { ...cue, language: 'en' } }), false);
  assert.equal(acceptsCaption({ ...track, language: 'en', caption: { ...cue, language: 'en' } }), true);
  assert.equal(acceptsCaption({ ...track, caption: { ...cue, trackId: 'Auto-translated English' } }), false);
});
test('LRC empty timestamps end a lyric across an instrumental break', () => {
  const lyrics = parseLrc('[00:02.00]First\n[00:04.00]\n[00:24.00]Second');
  assert.equal(lyrics.lines[0].end, 4);
  assert.equal(lyrics.lines.length, 2);
});
test('official quoted project prefix does not replace the final artist and song credit', async () => {
  const playback = { ...track, duration: 194.941, title: '【Official】Pokémon Special Music Video 「GOTCHA！」 | BUMP OF CHICKEN - Acacia', artist: 'ポケモン公式YouTubeチャンネル' };
  Object.assign(playback, normalizeYouTubeTrackIdentity(playback));
  assert.equal(playback.lookupTitle, 'Acacia');
  const result = await lookupLrclib(playback, { request: async url => {
    assert.equal(url.searchParams.get('artist_name'), 'BUMP OF CHICKEN');
    assert.equal(url.searchParams.get('track_name'), 'Acacia');
    return Response.json([{ trackName: 'Acacia', artistName: 'BUMP OF CHICKEN', duration: 194.952, syncedLyrics: '[00:01.00]花が咲く' }]);
  } });
  assert.equal(result.lines.length, 1);
});
test('recognizes Japanese slashed song credits before a bracketed anime name', () => {
  assert.deepEqual(normalizeYouTubeTrackIdentity({ title: '【歌詞付】FIRE!! / 和田光司【デジモンフロンティアOP】', artist: 'Uploader' }), { lookupTitle: 'FIRE!!', lookupArtist: '和田光司' });
});
test('native word offsets survive the bridge and repeated samples without corrupting tokens', () => {
  const { receivedAt, ...base } = track;
  const words = [{ text: 'Observed', start: 2, end: 2.7 }, { text: 'lyric', start: 2.7, end: 5 }];
  const playback = validatePlayback({ ...base, caption: { ...cue, method: 'text-track', words } });
  const session = new LiveCaptionSession();
  session.update(playback);
  session.update(playback);
  assert.deepEqual(session.lines[0].tokens.map(({ text,start,end }) => ({ text,start,end })), words);
  assert.throws(() => validatePlayback({ ...base, caption: { ...cue, method: 'text-track', words: words.reverse() } }), /word/);
});
test('a direct visible text change closes the previous line at the new cue', () => {
  const session = new LiveCaptionSession();
  session.update({ ...track, caption: cue });
  session.update({ ...track, caption: { ...cue, start: 3, end: 7, text: 'Another line' } });
  assert.equal(session.lines[0].end, 3);
  assert.equal(session.lines[0].tokens[0].end, 3);
});
test('catalog rejects translated text when the song is identified as Japanese', async () => {
  const result = await lookupLrclib({ ...track, language: 'ja' }, { request: async () => Response.json([
    { trackName: 'Song', artistName: 'Band', duration: 200, syncedLyrics: '[00:02.00]English translation' },
    { trackName: 'Song', artistName: 'Band', duration: 204, syncedLyrics: '[00:02.00]星が輝く' }
  ]) });
  assert.equal(result.lines[0].text, '星が輝く');
});
test('YouTube look-ahead keeps the next cue in its slot when it starts', () => {
  const { receivedAt, ...base } = track;
  const nextCaption = { ...cue, text: 'Upcoming', start: 5, end: 8, method: 'text-track' };
  const first = validatePlayback({ ...base, caption: { ...cue, method: 'text-track' }, nextCaption });
  const session = new LiveCaptionSession();
  session.update(first);
  const preview = captionSnapshot(session.lines, first.nextCaption);
  assert.equal(session.lines.length, 1);
  assert.equal(preview.lines[1].preview, true);
  session.update({ ...first, position: 5, caption: first.nextCaption });
  assert.equal(captionSnapshot(session.lines).lines[1].text, preview.lines[1].text);
  assert.equal(captionSnapshot(session.lines, { ...nextCaption, text: '[Music]', start: 8 }).lines.length, 2);
  assert.throws(() => validatePlayback({ ...base, nextCaption: { ...nextCaption, start: 16, end: 18 } }), /upcoming/);
});
test('a Mandarin catalog alternate prevents visible English subtitles replacing original lyrics', () => {
  const language = inferLyricsLanguage({lines:[{text:'春風吹過'},{text:'月光如水'},{text:'一起唱歌'}]});
  assert.ok(language.startsWith('zh'));
  assert.equal(acceptsCaption({ language, caption: {text:'Translated text', trackId:''} }), false);
});
