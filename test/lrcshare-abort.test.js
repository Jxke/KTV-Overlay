import test from 'node:test';
import assert from 'node:assert/strict';
import { createLrcShareProvider } from '../src/core/lrcshare.js';

test('changing tracks during rate limiting skips the stale request', async () => {
  const controller = new AbortController();
  const calls = [];
  const provider = createLrcShareProvider({
    apiKey: 'test-key', now: () => 0,
    wait: async () => controller.abort(),
    fetch: async url => {
      calls.push(new URL(url).pathname);
      return Response.json({ code: 200, data: { session_token: 'session' } });
    }
  });
  await assert.rejects(provider.lookup({ title: 'Song', artist: 'Artist' }, { signal: controller.signal }),
    { name: 'AbortError' });
  assert.deepEqual(calls, ['/v1/catalog']);
});

test('passes an optional abort signal to every provider fetch request', async () => {
  const controller = new AbortController();
  const signals = [];
  const payloads = [
    { code: 200, data: { session_token: 'session' } },
    { code: 200, data: { items: [{ id: 'song_1', title: 'Song', artists: [{ name: 'Artist' }] }] } },
    { code: 200, data: { lyric_lines: { primary_lang: 'en', versions: [{ lang: 'en', kind: 'original', rows: [{ seq: 1, time_ms: 1000, end_ms: 2000, text: 'Hello' }] }] } } }
  ];
  const provider = createLrcShareProvider({ apiKey: 'user-key', minRequestIntervalMs: 0, fetch: async (_url, options) => {
    signals.push(options.signal);
    return { ok: true, status: 200, text: async () => JSON.stringify(payloads[signals.length - 1]) };
  }});
  const result = await provider.lookup({ title: 'Song', artist: 'Artist' }, { signal: controller.signal });
  assert.equal(result.lines[0].text, 'Hello');
  assert.deepEqual(signals, [controller.signal, controller.signal, controller.signal]);
});
