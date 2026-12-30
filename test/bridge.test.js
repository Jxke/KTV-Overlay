import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBridgeRequest } from '../src/bridge.js';

const token = 'a'.repeat(64);
const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const payload = JSON.stringify({ title: 'Song', artist: 'Artist', duration: 200, position: 2, playing: true, rate: 1, source: 'youtube', sourceId: 'video' });

test('accepts only paired extension origins with valid playback JSON', () => {
  assert.equal(validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: payload }).source, 'youtube');
});

test('preserves the YouTube category so the desktop can enforce Music-only playback', () => {
  const playback = validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: JSON.stringify({
    title: 'Song', artist: 'Artist', duration: 200, position: 2, playing: true, rate: 1, source: 'youtube', sourceId: 'video', category: 'Music'
  }) });
  assert.equal(playback.category, 'Music');
});

test('rejects browser page origins, bad tokens, oversized bodies, and invalid payloads', () => {
  assert.throws(() => validateBridgeRequest({ origin: 'https://youtube.com', expectedToken: token, presentedToken: token, body: payload }), /origin/);
  assert.throws(() => validateBridgeRequest({ origin, expectedToken: token, presentedToken: 'wrong', body: payload }), /token/);
  assert.throws(() => validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: 'x'.repeat(9000) }), /size/);
  assert.throws(() => validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: '{' }), /JSON/);
});

test('accepts bounded live YouTube caption cues and rejects malformed or cross-provider captions', () => {
  const base = { title: 'Song', artist: 'Artist', duration: 200, position: 2, playing: true, rate: 1, source: 'youtube', sourceId: 'video' };
  const caption = { text: 'Observed words', start: 1.5, end: 3, trackId: 'English', method: 'text-track' };
  assert.equal(validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: JSON.stringify({ ...base, caption }) }).caption.text, 'Observed words');
  assert.throws(() => validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: JSON.stringify({ ...base, caption: { ...caption, end: 90 } }) }), /caption duration/);
  assert.throws(() => validateBridgeRequest({ origin, expectedToken: token, presentedToken: token, body: JSON.stringify({ ...base, source: 'spotify', caption }) }), /caption/);
});
