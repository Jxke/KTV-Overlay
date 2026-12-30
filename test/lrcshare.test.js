import test from 'node:test';
import assert from 'node:assert/strict';
import { createLrcShareProvider } from '../src/core/lrcshare.js';

function response(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
}
const catalog = { code: 200, data: { session_token: 'session-test' } };
const search = { code: 200, data: { items: [{ id: 's_song_1', title: 'Song', artists: [{ name: 'Artist' }] }] } };
const lyric = { code: 200, data: { lyric_lines: { primary_lang: 'ja', versions: [
  { lang: 'ja', kind: 'original', source: 'ttml-hub', comment: 'credit original', rows: [
    { seq: 1, time_ms: 1000, end_ms: 2200, text: '<0:400>こんにちは<400:800>世界' },
    { seq: 2, time_ms: 2500, end_ms: 3000, text: 'またね' }
  ] },
  { lang: 'en', kind: 'translation', source: 'user', comment: 'credit translation', rows: [
    { seq: 1, time_ms: 1000, end_ms: 2200, text: 'Hello world' }
  ] },
  { lang: 'ja-Latn', kind: 'romanization', source: 'ttml-hub', comment: 'credit romaji', rows: [
    { seq: 1, time_ms: 1000, end_ms: 2200, text: 'Konnichiwa sekai' }
  ] }
] } } };

test('uses catalog session, structured title and artist search, then requests structured lyrics', async () => {
  const calls = [];
  const provider = createLrcShareProvider({ apiKey: 'ls_user_key', minRequestIntervalMs: 0, fetch: async (url, options) => {
    calls.push({ url: new URL(url), options });
    return response(calls.length === 1 ? catalog : calls.length === 2 ? search : lyric);
  }});
  const result = await provider.lookup({ title: 'Song', artist: 'Artist' });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ options }) => options.redirect === 'error' && options.credentials === 'omit'));
  assert.equal(calls[0].url.pathname, '/v1/catalog');
  assert.equal(calls[0].options.headers['X-API-Key'], 'ls_user_key');
  assert.equal(calls[1].url.searchParams.get('title'), 'Song');
  assert.equal(calls[1].url.searchParams.get('artist'), 'Artist');
  assert.equal(calls[1].options.headers['X-LrcShare-Session'], 'session-test');
  assert.equal(calls[2].url.pathname, '/v1/lyric/s_song_1');
  assert.equal(calls[2].url.searchParams.get('lyric_lines'), '1');
  assert.equal(result.source, 'lrcshare');
  assert.equal(result.language, 'ja');
  assert.equal(result.comment, 'credit original');
  assert.deepEqual(result.lines[0].tokens.map(token => [token.text, token.start, token.end]), [
    ['こんにちは', 1, 1.4], ['世界', 1.4, 2.2]
  ]);
  assert.deepEqual(result.lines[0].tokens.map(token => token.reading), ['Konnichiwa', 'sekai']);
  assert.deepEqual(result.lines[0].tokens.map(token => token.readingSource), ['user', 'user']);
  assert.deepEqual(result.versions.map(version => version.kind), ['original', 'translation', 'romanization']);
  assert.equal(result.versions[1].lines[0].text, 'Hello world');
  assert.equal(result.versions[2].lines[0].text, 'Konnichiwa sekai');
  assert.equal(result.timingGranularity, 'line');
});

test('requires an explicitly supplied API key before making requests', async () => {
  let called = false;
  const provider = createLrcShareProvider({ fetch: async () => { called = true; } });
  await assert.rejects(provider.lookup({ title: 'Song', artist: 'Artist' }), /API key/i);
  assert.equal(called, false);
});

test('does not search when either structured query field is empty', async () => {
  const provider = createLrcShareProvider({ apiKey: 'key', fetch: async () => response(catalog) });
  await assert.rejects(provider.lookup({ title: 'Song', artist: '' }), /title and artist/i);
});

test('returns null when catalog search has no candidates', async () => {
  let calls = 0;
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async () => {
    calls++;
    return response(calls === 1 ? catalog : { code: 200, data: { items: [] } });
  }});
  assert.equal(await provider.lookup({ title: 'Song', artist: 'Artist' }), null);
  assert.equal(calls, 2);
});

test('skips nonmatching LrcShare results before choosing a title and artist match', async () => {
  const calls = [];
  const candidates = { code: 200, data: { items: [
    { id: 'wrong_song', title: 'Different Song', artists: [{ name: 'Different Artist' }] },
    { id: 's_song_1', title: 'Song', artists: [{ name: 'Artist' }] }
  ] } };
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async url => {
    calls.push(new URL(url).pathname);
    return response(calls.length === 1 ? catalog : calls.length === 2 ? candidates : lyric);
  }});
  const result = await provider.lookup({ title: 'Song', artist: 'Artist' });
  assert.equal(result.title, 'Song');
  assert.deepEqual(calls, ['/v1/catalog', '/v1/search', '/v1/lyric/s_song_1']);
});

test('rejects malformed row timing, unsafe song ids, and oversized response bodies', async () => {
  let calls = 0;
  const malformedSearch = { code: 200, data: { items: [{ id: '../secret', title: 'Song', artists: [{ name: 'Artist' }] }] } };
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async () => {
    calls++;
    return response(calls === 1 ? catalog : malformedSearch);
  }});
  await assert.rejects(provider.lookup({ title: 'Song', artist: 'Artist' }), /song id/i);
  const oversized = createLrcShareProvider({ apiKey: 'key', maxResponseBytes: 32, minRequestIntervalMs: 0,
    fetch: async () => ({ ok: true, status: 200, text: async () => ' '.repeat(33) }) });
  await assert.rejects(oversized.lookup({ title: 'Song', artist: 'Artist' }), /large/i);

  const badLyric = structuredClone(lyric);
  badLyric.data.lyric_lines.versions[0].rows[0].time_ms = -1;
  let invalidCalls = 0;
  const invalid = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async () => {
    invalidCalls++;
    return response(invalidCalls === 1 ? catalog : invalidCalls === 2 ? search : badLyric);
  }});
  await assert.rejects(invalid.lookup({ title: 'Song', artist: 'Artist' }), /timing/i);
});


test('serializes requests and observes the configured minimum interval', async () => {
  const waits = [];
  let calls = 0;
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 250,
    now: () => 1, wait: async ms => waits.push(ms), fetch: async () => {
      calls++;
      return response(calls === 1 ? catalog : calls === 2 ? search : lyric);
    }});
  await provider.lookup({ title: 'Song', artist: 'Artist' });
  assert.deepEqual(waits, [250, 250]);
});

test('aligns romanization by catalog sequence when versions sort differently by time', async () => {
  const reordered = structuredClone(lyric);
  reordered.data.lyric_lines.versions[0].rows = [
    { seq: 10, time_ms: 1000, end_ms: 1600, text: '<0:300>你<300:300>好' },
    { seq: 20, time_ms: 2000, end_ms: 2600, text: '<0:300>世<300:300>界' }
  ];
  reordered.data.lyric_lines.versions[2].rows = [
    { seq: 20, time_ms: 1000, end_ms: 1600, text: '<0:300>shi<300:300>jie' },
    { seq: 10, time_ms: 2000, end_ms: 2600, text: '<0:300>ni<300:300>hao' }
  ];
  let calls = 0;
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async () => {
    calls++;
    return response(calls === 1 ? catalog : calls === 2 ? search : reordered);
  }});
  const result = await provider.lookup({ title: 'Song', artist: 'Artist' });
  assert.deepEqual(result.lines.map(line => line.tokens.map(token => token.reading)), [['ni', 'hao'], ['shi', 'jie']]);
});


test('reuses the catalog session across lookups on one provider instance', async () => {
  let catalogCalls = 0;
  const provider = createLrcShareProvider({ apiKey: 'user-key', minRequestIntervalMs: 0, fetch: async url => {
    const path = new URL(url).pathname;
    if (path === '/v1/catalog') {
      catalogCalls++;
      return response({ code: 200, data: { session_token: 'shared-session' } });
    }
    if (path === '/v1/search') return response({ code: 200, data: { items: [{ id: 'song_1', title: 'Song', artists: [{ name: 'Artist' }] }] } });
    return response({ code: 200, data: { lyric_lines: { primary_lang: 'en', versions: [
      { lang: 'en', kind: 'original', rows: [{ seq: 1, time_ms: 1000, end_ms: 2000, text: 'Hello' }] }
    ] } } });
  }});
  await provider.lookup({ title: 'Song', artist: 'Artist' });
  await provider.lookup({ title: 'Song', artist: 'Artist' });
  assert.equal(catalogCalls, 1);
});

test('refreshes the cached catalog session and retries once after HTTP 419', async () => {
  let catalogCalls = 0;
  let searchCalls = 0;
  const provider = createLrcShareProvider({ apiKey: 'key', minRequestIntervalMs: 0, fetch: async url => {
    const path = new URL(url).pathname;
    if (path === '/v1/catalog') {
      catalogCalls++;
      return response({ code: 200, data: { session_token: `session-${catalogCalls}` } });
    }
    if (path === '/v1/search') {
      searchCalls++;
      if (searchCalls === 1) return response({ code: 419, message: 'expired' }, 419);
      return response({ code: 200, data: { items: [] } });
    }
    throw new Error(`unexpected request ${path}`);
  }});
  assert.equal(await provider.lookup({ title: 'Song', artist: 'Artist' }), null);
  assert.equal(catalogCalls, 2);
  assert.equal(searchCalls, 2);
});
