import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function load(name, context = {}) {
  const source = await readFile(new URL('../extension/' + name, import.meta.url), 'utf8');
  vm.runInNewContext(source.replace(/^\uFEFF/, ''), context);
  return context;
}

test('canonical title requires matching video identity across playlist navigation', async () => {
  const { KtvYouTubeCategory: category } = await load('youtube-category.js');
  const doc = { querySelector: selector => ({
    'meta[itemprop="name"]': { getAttribute: () => 'Original title' },
    'meta[itemprop="videoId"]': { getAttribute: () => 'old' }
  })[selector] };
  assert.equal(category.readVideoTitle(doc, 'Current title', 'new'), 'Current title');
  assert.equal(category.readVideoTitle(doc, 'Translated title', 'old'), 'Original title');
});

test('browser tracks exclude translations and preserve actual cue ends', async () => {
  const { KtvWebPlayback: web } = await load('web-playback.js');
  const cue = { text: '<b>歌詞</b>', startTime: 1, endTime: 3.25 };
  const result = web.originalTrackCue({ currentTime: 2, textTracks: [
    { mode: 'showing', label: 'Translated English', activeCues: [{ ...cue, text: 'Words' }] },
    { mode: 'hidden', label: 'Japanese', language: 'ja', activeCues: [cue] }
  ] });
  assert.equal(result.text, '歌詞');
  assert.equal(result.end, 3.25);
  assert.equal(result.language, 'ja');
  assert.equal(web.originalTrackCue({ currentTime: 4, textTracks: [
    { mode: 'showing', activeCues: [cue] }
  ] }), null);
});

test('visible observations commit actual disappearance and reset independently', async () => {
  const { KtvWebPlayback: web } = await load('web-playback.js');
  const observe = web.visibleObserver();
  assert.equal(observe('First', 1).start, 1);
  const next = observe('Second', 2.25);
  assert.equal(next.text, 'Second');
  assert.equal(next.start, 2.25);
  assert.equal(observe('Second', 2.5).start, 2.25);
  const ended = observe('', 3);
  assert.equal(ended.end, 3);
  assert.equal(ended.ended, true);  assert.equal(observe('', 4), null);
});

test('Spotify clock interpolates between displayed seconds and resets on seek and pause', async () => {
  const { KtvSpotifyHelpers: spotify } = await load('spotify.js');
  assert.equal(spotify.parseClock('1:23'), 83);
  assert.equal(spotify.parseClock(''), null);
  const clock = spotify.createClock();
  assert.equal(clock(10, true, 'a', 1000), 10);
  assert.equal(clock(10, true, 'a', 1500), 10.5);
  assert.equal(clock(11, true, 'a', 2000), 11);
  assert.equal(clock(3, true, 'a', 2500), 3);
  assert.equal(clock(3, false, 'a', 3000), 3);
  assert.equal(clock(0, true, 'b', 4000), 0);
});
test('YouTube navigation settles without permanently trusting stale metadata', async () => {
  let now = 10000, tick, id = 'old', title = 'Old title';
  const sent = [];
  const video = { currentTime: 2, duration: 100, paused: false, ended: false, playbackRate: 1, textTracks: [] };
  const node = value => ({ textContent: value, getAttribute: () => value });
  const document = {
    title: '', addEventListener() {}, dispatchEvent() {},
    querySelector(selector) {
      if (selector.startsWith('video')) return video;
      if (selector === 'meta[itemprop="videoId"]' || selector === 'ytd-watch-flexy') return node('old');
      if (selector.includes('yt-formatted-string')) return node(title);
      if (selector.includes('#channel-name')) return node('Artist');
      if (selector.includes('genre')) return node('Music');
      return null;
    },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({
    document, URL, CustomEvent: class {}, location: { pathname: '/watch', get href() { return 'https://www.youtube.com/watch?v=' + id; } },
    Date: { now: () => now }, setInterval: fn => { tick = fn; },
    chrome: { storage: { local: { get: (_opts, cb) => cb({ captionFallback: true }) } },
      runtime: { sendMessage: (msg, cb) => msg.type === 'caption-preference' ? cb({ captionFallback: true }) : sent.push(msg.playback) } }
  });
  for (const name of ['web-playback.js', 'youtube-category.js', 'youtube.js']) {
    const source = await readFile(new URL('../extension/' + name, import.meta.url), 'utf8');
    vm.runInContext(source, context);
  }
  tick(); now += 1600; tick();
  assert.equal(sent.at(-1).sourceId, 'old');
  id = 'new'; tick();
  assert.equal(sent.at(-1).sourceId, 'old');
  title = 'New title'; now += 1600; tick();
  assert.equal(sent.at(-1).sourceId, 'new');
  assert.equal(sent.at(-1).title, 'New title');
  assert.equal(sent.at(-1).category, '');
});


test('player helper returns only bounded verified metadata and detects translation', async () => {
  const context = await load('youtube-player-main.js', { URL });
  const read = context.KtvYouTubePlayerRead;
  const player = {
    getPlayerResponse: () => ({
      videoDetails: { videoId: 'abc', title: 'Original', author: 'Artist', secret: 'excluded' },
      microformat: { playerMicroformatRenderer: { category: 'Music', defaultAudioLanguage: 'ja' } }
    }),
    getOption: () => ({ languageCode: 'en', translationLanguage: { languageCode: 'en' } })
  };
  assert.equal(read(player, 'https://www.youtube.com/watch?v=other'), null);
  const result = read(player, 'https://music.youtube.com/watch?v=abc');
  assert.equal(result.title, 'Original');
  assert.equal(result.category, 'Music');
  assert.equal(result.language, 'ja');
  assert.equal(result.captionTranslated, true);
  assert.equal(result.captionLanguage, 'en');
  assert.equal(result.secret, undefined);
});

test('extension saves only a verified pairing and keeps the previous settings on failure', async () => {
  let submit, saved, code = 403;
  const key = 'a'.repeat(64);
  const fields = { '#save': { addEventListener: (_, fn) => { submit = fn; } }, '#status': {},
    '#caption-fallback': {}, '#token': {}, '#bridge': {} };
  await load('options.js', { URL, AbortSignal, document: { querySelector: id => fields[id] },
    chrome: { storage: { local: { get: (initial, cb) => cb(initial), set: data => { saved = data; } } } },
    fetch: async (url, opts) => {
      assert.equal(url, 'http://127.0.0.1:51234/pairing-check');
      assert.equal(opts.headers['X-KTV-Token'], key);
      return { status: code };
    }
  });
  fields['#bridge'].value = 'http://127.0.0.1:51234';
  fields['#token'].value = ' ' + key;
  await submit();
  assert.equal(saved, undefined);
  assert.match(fields['#status'].textContent, /mismatch/);
  code = 204;
  await submit();
  assert.equal(saved.token, key);
  assert.match(fields['#status'].textContent, /Paired/);
});

test('worker backs off on bridge failures and attaches the sender tab ID', async () => {
  let listener, now = 1000, requests = 0, body;
  const context = {
    Date: { now: () => now }, AbortSignal,
    chrome: {
      runtime: { id: 'test', onMessage: { addListener: fn => { listener = fn; } } },
      storage: { local: { setAccessLevel() {}, get: (_keys, cb) => cb({ bridge: 'http://127.0.0.1:1234', token: 'a'.repeat(64) }) } }
    },
    fetch: async (_url, options) => {
      requests++; body = JSON.parse(options.body);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      if (requests === 1) throw new Error('offline');
      return { ok: true, status: 200, json: async () => ({}) };
    }
  };
  const source = await readFile(new URL('../extension/service-worker.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, context);
  const send = () => new Promise(resolve => listener({ type: 'ktv-playback', playback: { source: 'youtube', title: 'Song' } }, { id: 'test', origin: 'https://www.youtube.com', frameId: 0, tab: { id: 42 } }, resolve));
  assert.equal((await send()).ok, false);
  assert.equal((await send()).ok, false);
  assert.equal(requests, 1);
  now += 1000;
  assert.equal((await send()).ok, true);
  assert.equal(body.tabId, '42');
  assert.equal(requests, 2);
});

test('native captions choose the original human track and reject translation or foreign URLs', async () => {
  const context = await load('youtube-player-main.js', { URL });
  const select = context.KtvYouTubeSelectTrack;
  const track = (languageCode, baseUrl, kind) => ({ languageCode, baseUrl, kind });
  const response = { videoDetails: { videoId: 'abc' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [
    track('ja', 'https://www.youtube.com/api/timedtext?v=abc&kind=asr', 'asr'),
    track('en', 'https://www.youtube.com/api/timedtext?v=abc&tlang=en'),
    track('ja', 'https://other.example/api/timedtext?v=abc'),
    track('ja', 'https://www.youtube.com/api/timedtext?v=abc')
  ] } } };
  const result = select(response, 'https://www.youtube.com/watch?v=abc');
  assert.equal(result.language, 'ja');
  assert.equal(result.url, 'https://www.youtube.com/api/timedtext?v=abc');
  assert.equal(select(response, 'https://www.youtube.com/watch?v=other'), null);
  response.captions.playerCaptionsTracklistRenderer.captionTracks = [track('en', 'https://www.youtube.com/api/timedtext?v=abc')];
  assert.equal(select(response, 'https://www.youtube.com/watch?v=abc'), null);
});

test('JSON3 parsing keeps bounded real cue times and rejects invalid events', async () => {
  const { KtvYouTubeParseJson3: parse } = await load('youtube-player-main.js', { URL });
  const cues = parse({ events: [
    { tStartMs: 1200, dDurationMs: 1800, segs: [{ utf8: '歌' }, { utf8: '詞', tOffsetMs: 500 }] },
    { tStartMs: 4000, dDurationMs: 90000, segs: [{ utf8: 'Invalid' }] }
  ] });
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, '歌詞');
  assert.equal(cues[0].start, 1.2);
  assert.equal(cues[0].end, 3);
});

test('JSON3 word offsets preserve segment timing and reject invalid offsets', async () => {
  const { KtvYouTubeParseJson3: parse } = await load('youtube-player-main.js', { URL });
  const cue = parse({ events: [{ tStartMs: 1000, dDurationMs: 2000,
    segs: [{ utf8: 'Hello' }, { utf8: ' world', tOffsetMs: 800 }] }] })[0];
  assert.equal(cue.words[0].text, 'Hello');
  assert.equal(cue.words[0].start, 1);
  assert.equal(cue.words[0].end, 1.8);
  assert.equal(cue.words[1].text, ' world');
  assert.equal(cue.words[1].end, 3);
  const invalid = parse({ events: [{ tStartMs: 1000, dDurationMs: 2000,
    segs: [{ utf8: 'Hello' }, { utf8: ' world', tOffsetMs: 3000 }] }] })[0];
  assert.equal(invalid.words, undefined);
});
test('original timed captions supply the next line and reuse the track on playlist replay', async () => {
  const events = new Map(), timers = new Map(), sent = [];
  let id = 'first', requests = 0;
  const player = {
    getCurrentTime: () => 1.5,
    getPlayerResponse: () => ({
      videoDetails: { videoId: id, defaultAudioLanguage: 'ja' },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: [
        { languageCode:'ja', baseUrl:'https://www.youtube.com/api/timedtext?v=' + id }
      ] } }
    })
  };
  const document = {
    getElementById: () => player,
    addEventListener: (name,fn) => events.set(name,fn),
    dispatchEvent: e => { if (e.type === 'ktv-youtube-native-cue') sent.push(JSON.parse(e.detail)); }
  };
  await load('youtube-player-main.js', {
    URL, document, AbortSignal, TextDecoder,
    location: { pathname:'/watch', get href() { return 'https://www.youtube.com/watch?v=' + id; } },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    setInterval: (fn,ms) => timers.set(ms,fn),
    fetch: async () => {
      requests++;
      return Response.json({events:[1,4].map(n=>({ tStartMs:n*1000,dDurationMs:2000,segs:[{utf8:id+n}] }))});
    }
  });
  for (id of ['first','second','first']) {
    await events.get('ktv-youtube-native-request')({detail:id});
    timers.get(250)();
    assert.equal(sent.at(-1).cue.text,id+'1');
    assert.equal(sent.at(-1).next.text,id+'4');
  }
  assert.equal(requests, 2);
});
test('only public timestamped song credits travel from matching video details to the active chapter',async()=>{
  const { KtvYouTubePlayerRead: read } = await load('youtube-player-main.js',{ URL });
  const { KtvYouTubeCategory: parser } = await load('youtube-category.js');
  const player={getPlayerResponse:()=>({ videoDetails:{ videoId:'mix',title:'Mix',author:'Channel',
    shortDescription:'Skip unrelated description\n[00:00:00] - en - 如果這就是愛情\n[00:04:16] - 向思思 - 總會有人\n[00:07:43] - 盧盧快閉嘴 - 字字句句\n00:11:04 Outro' } })};
  const meta=read(player,'https://www.youtube.com/watch?v=mix');
  assert.ok(!meta.chapterText.includes('unrelated'));
  const entries=parser.songChapters(meta.chapterText);
  assert.equal(parser.currentSong(entries,255.99,700).artist,'en');
  const next=parser.currentSong(entries,256,700);
  assert.deepEqual([next.start,next.end,next.artist,next.title],[256,463,'向思思','總會有人']);
  assert.equal(parser.currentSong(entries,665,700),null);
  assert.equal(parser.songChapters('0:00 Introduction\n3:21 Interview').length,0);
  assert.equal(parser.songChapters('0:00 Band - Music\n3:21 Band - Track\n1:21 Band - Track').length,0);
});

test('Spotify reads the current byline and legacy artist field', async () => {
  const { KtvSpotifyHelpers: spotify } = await load('spotify.js');
  const doc = { querySelector: selector => selector.includes('widget-v2-byline') ?
    { querySelectorAll: () => [{ textContent: ' First ' }, { textContent: 'Second' }] } : null };
  assert.equal(spotify.readArtist(doc), 'First, Second');
  assert.equal(spotify.readArtist({ querySelector: s => s.includes('info-artist') ?
    { querySelectorAll: () => [], textContent: ' Original ' } : null }), 'Original');
  assert.equal(spotify.readArtist({ querySelector: () => null }), '');
});

test('trusted extension storage returns only the caption flag to matching tabs', async () => {
  let listener, level, requests = 0;
  const chrome = {
    runtime: { id: 'test', onMessage: { addListener: fn => { listener = fn; } } },
    storage: { local: {
      setAccessLevel: options => { level = options.accessLevel; },
      get: (_keys, cb) => cb({ captionFallback: false, token: 'b'.repeat(64), bridge: 'https://example.org' })
    } }
  };
  await load('service-worker.js', { chrome, AbortSignal, fetch: async () => { requests++; } });
  assert.equal(level, 'TRUSTED_CONTEXTS');
  const sender = { id: 'test', frameId: 0, tab: { id: 1 }, origin: 'https://open.spotify.com' };
  const prefs = await new Promise(resolve => listener({ type: 'caption-preference' }, sender, resolve));
  assert.deepEqual({ ...prefs }, { captionFallback: false });
  const play = { type: 'ktv-playback', playback: { source: 'spotify' } };
  for (const invalid of [{ id: 'other' }, { frameId: 1 }, { origin: 'https://www.youtube.com' }, { origin: 'https://example.org' }]) {
    assert.equal(listener(play, { ...sender, ...invalid }, assert.fail), false);
  }
  assert.equal((await new Promise(resolve => listener(play, sender, resolve))).ok, false);
  assert.equal(requests, 0);
});
