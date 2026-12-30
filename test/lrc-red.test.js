import test from 'node:test';
import assert from 'node:assert/strict';
import { createLrcRedProvider } from '../src/core/lrc-red.js';

const lyricsfile = `version: '1.0'
metadata:
  title: Still Alive
  artist: Jonathan Coulton
  album: Portal
  language: en
  duration_ms: 176457
lines:
  - text: 'This was a triumph.'
    start_ms: 290
    end_ms: 3840
    words:
      - text: 'This '
        start_ms: 290
        end_ms: 536
      - text: 'was '
        start_ms: 536
        end_ms: 784
      - text: 'a '
        start_ms: 784
        end_ms: 923
      - text: triumph.
        start_ms: 923
        end_ms: 3840
`;

const track = { title: 'Still Alive', artist: 'Jonathan Coulton', duration: 176.9 };
const detail = {
  isrc: 'US8UQ1710001', title: 'Still Alive', artist: 'Jonathan Coulton', album: 'Portal',
  duration: 176.457, language: 'en', page: 'https://lrc.red/s/US8UQ1710001',
  files: { lyricsfile: 'https://lrc.red/s/US8UQ1710001.lyricsfile.yaml' }
};
const hit = { isrc: detail.isrc, title: detail.title, artist: detail.artist, album: detail.album, duration: detail.duration };
const json = value => JSON.stringify(value);
function response(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => headers[name.toLowerCase()] ?? null },
    text: async () => typeof body === 'string' ? body : json(body)
  };
}
function providerFor(responses, options = {}) {
  const calls = [];
  const provider = createLrcRedProvider({
    contactEmail: 'lyrics-dev@example.test',
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init });
      const next = responses.shift();
      return typeof next === 'function' ? next(url, init) : next;
    },
    ...options
  });
  return { provider, calls };
}

test('searches by title and artist, fetches details then Lyricsfile sequentially, and preserves word timing', async () => {
  const { provider, calls } = providerFor([
    response({ hits: [hit] }), response(detail), response(lyricsfile)
  ]);
  const result = await provider.lookup(track);

  assert.deepEqual(calls.map(({ url }) => url.pathname), [
    '/search.json', '/s/US8UQ1710001.json', '/s/US8UQ1710001.lyricsfile.yaml'
  ]);
  assert.equal(calls[0].url.searchParams.get('q'), 'Still Alive Jonathan Coulton');
  assert.match(calls[0].init.headers['User-Agent'], /KTV Overlay/i);
  assert.match(calls[0].init.headers['User-Agent'], /https:\/\/github\.com\/Jxke\/KTV-Overlay/i);
  assert.ok(calls.every(({ init }) => init.redirect === 'error' && init.credentials === 'omit'));
  assert.match(calls[0].init.headers['User-Agent'], /lyrics-dev@example\.test/i);
  assert.deepEqual(calls.map(({ init }) => init.signal), [undefined, undefined, undefined]);
  assert.deepEqual(result.lines[0].tokens.map(({ text, start, end }) => [text, start, end]), [
    ['This ', 0.29, 0.536], ['was ', 0.536, 0.784], ['a ', 0.784, 0.923], ['triumph.', 0.923, 3.84]
  ]);
  assert.equal(result.source, 'lrc-red');
  assert.equal(result.timingGranularity, 'token');
  assert.match(result.attribution, /lrc\.red/i);
  assert.equal(result.sourceUrl, detail.page);
});

test('uses an ISRC directly and skips the search endpoint', async () => {
  const { provider, calls } = providerFor([response(detail), response(lyricsfile)]);
  const result = await provider.lookup({ ...track, isrc: detail.isrc });
  assert.deepEqual(calls.map(({ url }) => url.pathname), [
    '/s/US8UQ1710001.json', '/s/US8UQ1710001.lyricsfile.yaml'
  ]);
  assert.equal(result.catalog.isrc, detail.isrc);
});

test('rejects wrong title, artist, or duration before fetching lyrics', async () => {
  for (const falseHit of [
    { ...hit, title: 'Still Alive (Live)' },
    { ...hit, artist: 'Another Singer' },
    { ...hit, duration: 230 }
  ]) {
    const { provider, calls } = providerFor([response({ hits: [falseHit] })]);
    assert.equal(await provider.lookup(track), null);
    assert.equal(calls.length, 1);
  }
});

test('uses the closest qualifying result and validates fetched metadata again', async () => {
  const farther = { ...hit, isrc: 'US8UQ1710002', duration: 184.5 };
  const nearer = { ...hit, isrc: 'US8UQ1710003', duration: 177.2 };
  const farDetail = { ...detail, ...farther };
  const nearDetail = { ...detail, ...nearer };
  const { provider, calls } = providerFor([
    response({ hits: [farther, nearer] }), response(nearDetail), response(lyricsfile)
  ]);
  const result = await provider.lookup(track);
  assert.equal(calls[1].url.pathname, '/s/US8UQ1710003.json');
  assert.equal(result.catalog.isrc, 'US8UQ1710003');

  const mismatchedDetail = { ...detail, title: 'Different Song' };
  const invalid = providerFor([response({ hits: [hit] }), response(mismatchedDetail)]);
  assert.equal(await invalid.provider.lookup(track), null);
  assert.equal(invalid.calls.length, 2);
});

test('returns null for missing tracks and absent Lyricsfile data', async () => {
  assert.equal(await providerFor([response({ hits: [] })]).provider.lookup(track), null);
  assert.equal(await providerFor([response({ hits: [hit] }), response(detail), response('', 404)]).provider.lookup(track), null);
});

test('bounds response sizes and rejects cross-origin Lyricsfile URLs', async () => {
  const oversized = providerFor([response({ hits: [hit] }, 200, { 'content-length': '10000' })], { maxResponseBytes: 100 });
  await assert.rejects(oversized.provider.lookup(track), /large|size/i);

  const crossOrigin = providerFor([response({ hits: [hit] }), response({ ...detail, files: { lyricsfile: 'https://evil.example/song.yaml' } })]);
  await assert.rejects(crossOrigin.provider.lookup(track), /origin|URL/i);
});

test('passes the caller abort signal to each sequential request', async () => {
  const controller = new AbortController();
  const { provider, calls } = providerFor([response({ hits: [hit] }), response(detail), response(lyricsfile)]);
  await provider.lookup(track, { signal: controller.signal });
  assert.deepEqual(calls.map(({ init }) => init.signal), [controller.signal, controller.signal, controller.signal]);
});

test('allows app-specific User-Agent and contact values but requires a contact email', async () => {
  const custom = providerFor([response({ hits: [] })], {
    userAgent: 'My Karaoke App/2.0', projectUrl: 'https://example.org/app', contact: 'support@example.org'
  });
  await custom.provider.lookup(track);
  assert.equal(custom.calls[0].init.headers['User-Agent'], 'My Karaoke App/2.0 (https://example.org/app; contact: support@example.org)');
  assert.throws(() => createLrcRedProvider({ fetch: async () => response({ hits: [] }) }), /contact email/i);
});
