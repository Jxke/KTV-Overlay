import test from 'node:test';
import assert from 'node:assert/strict';
import { startBridge } from '../src/bridge.js';

const token = 'b'.repeat(64);
const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const playback = { title: 'Song', artist: 'Artist', duration: 100, position: 2, playing: true, rate: 1, source: 'youtube', sourceId: 'vid' };

test('pairing status distinguishes a stale token from valid playback without exposing credentials', async t => {
  const statuses = [];
  const bridge = await startBridge({ getToken: () => token, onPlayback() {},
    onStatus: status => { if (status.connection) statuses.push(status); } });
  t.after(() => bridge.close());
  const post = key => fetch(`http://127.0.0.1:${bridge.port}/playback`, {
    method: 'POST', headers: { Origin: origin, 'X-KTV-Token': key }, body: JSON.stringify(playback)
  });
  assert.equal((await post('')).status, 403);
  assert.equal((await post('partial')).status, 403);
  assert.equal((await post('a'.repeat(64))).status, 403);
  assert.equal((await post(token)).status, 200);
  assert.deepEqual(statuses, ['missing', 'malformed', 'mismatch', 'paired'].map(connection => ({ connection })));
});

test('pairing check authenticates without changing playback or disclosing the key', async t => {
  let played = false;
  const bridge = await startBridge({ getToken: () => token, onPlayback: () => { played = true; } });
  t.after(() => bridge.close());
  for (const [site, key, expected] of [[origin, token, 204], [origin, 'f'.repeat(64), 403], ['https://example.org', token, 403]]) {
    const r = await fetch(`http://127.0.0.1:${bridge.port}/pairing-check`, {
      method: 'POST', headers: { Origin: site, 'X-KTV-Token': key }
    });
    assert.equal(r.status, expected);
    assert.equal((await r.text()).includes(token), false);
  }
  assert.equal(played, false);
});

test('loopback bridge handles extension CORS preflight and authenticated playback', async t => {
  const received = [];
  let needsCaptions = true;
  const bridge = await startBridge({ getToken: () => token, getNeedsCaptions: () => needsCaptions, onPlayback: value => received.push(value) });
  t.after(() => bridge.close());
  const preflight = await fetch(`http://127.0.0.1:${bridge.port}/playback`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  const response = await fetch(`http://127.0.0.1:${bridge.port}/playback`, { method: 'POST', headers: { Origin: origin, 'X-KTV-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(playback) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { needsCaptions: true });
  needsCaptions = false;
  const second = await fetch(`http://127.0.0.1:${bridge.port}/playback`, { method: 'POST', headers: { Origin: origin, 'X-KTV-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(playback) });
  assert.deepEqual(await second.json(), { needsCaptions: false });
  assert.equal(received[0].sourceId, 'vid');
});

test('loopback bridge rejects page origins and incomplete pairing', async t => {
  const bridge = await startBridge({ getToken: () => token, onPlayback: () => assert.fail('invalid requests are not forwarded') });
  t.after(() => bridge.close());
  const response = await fetch(`http://127.0.0.1:${bridge.port}/playback`, { method: 'POST', headers: { Origin: 'https://youtube.com', 'X-KTV-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify(playback) });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

test('bridge limits incoming bodies and prevents response caching', async t => {
  const bridge = await startBridge({ getToken: () => token, onPlayback: assert.fail });
  t.after(() => bridge.close());
  for (const [path, body] of [['pairing-check', 'unexpected'], ['playback', 'x'.repeat(8193)]]) {
    const result = await fetch('http://127.0.0.1:' + bridge.port + '/' + path, {
      method: 'POST', headers: { Origin: origin, 'X-KTV-Token': token }, body
    });
    assert.equal(result.status, 413);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  }
});
