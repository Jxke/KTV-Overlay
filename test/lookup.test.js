import test from 'node:test';
import assert from 'node:assert/strict';
import { LookupCoordinator } from '../src/core/lookup.js';

test('a cached track also cancels pending work for a different track', async () => {
  const store = { saved: { value: 'cached', expiresAt: 2000 } };
  const coordinator = new LookupCoordinator({ store, now: () => 1000 });
  let signal;
  const stale = coordinator.getOrFetch('stale', async s => { signal = s; return 'old'; });
  assert.equal(await coordinator.getOrFetch('saved', assert.fail), 'cached');
  assert.equal(signal.aborted, true);
  assert.equal(await stale, undefined);
  assert.equal(store.stale, undefined);
});

test('synchronous provider errors leave the same track available for retry', async () => {
  const coordinator = new LookupCoordinator();
  await assert.rejects(coordinator.getOrFetch('track', () => { throw new Error('unavailable'); }), /unavailable/);
  assert.equal(await coordinator.getOrFetch('track', async () => 'success'), 'success');
});

test('automatic lookup cache stays bounded across restarts without evicting imported or edited lyrics', async () => {
  let now = 1000;
  const store = {
    edited: { manual: true, value: 'edited', expiresAt: Number.MAX_SAFE_INTEGER },
    imported: { value: { source: 'lrc-import' }, expiresAt: Number.MAX_SAFE_INTEGER }
  };
  for (let i = 0; i < 150; i++) store['song-' + i] = { value: i, expiresAt: 2000 };
  const coordinator = new LookupCoordinator({ store, now: () => now });
  assert.equal(Object.keys(store).length, 130);
  await coordinator.getOrFetch('next', async () => 'latest');
  assert.equal(Object.keys(store).length, 130);
  assert.equal(store['song-22'], undefined);
  assert.equal(store['song-149'].value, 149);
  now = 2000;
  await coordinator.getOrFetch('missing', async () => null);
  assert.deepEqual(Object.keys(store), ['edited', 'imported', 'next', 'missing']);
});

test('deduplicates concurrent requests for one recording key', async () => {
  const coordinator = new LookupCoordinator();
  let calls = 0;
  let release;
  const fetcher = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  const first = coordinator.getOrFetch('track', fetcher);
  const second = coordinator.getOrFetch('track', fetcher);
  release({ lines: [] });
  assert.deepEqual(await first, { lines: [] });
  assert.deepEqual(await second, { lines: [] });
  assert.equal(calls, 1);
});

test('does not commit a stale track result after a newer lookup begins', async () => {
  const store = {};
  const coordinator = new LookupCoordinator({ store });
  let finishOld;
  const old = coordinator.getOrFetch('old', () => new Promise(resolve => { finishOld = resolve; }));
  const current = coordinator.getOrFetch('new', async () => ({ lines: ['new'] }));
  finishOld({ lines: ['stale'] });
  assert.equal(await old, undefined);
  assert.deepEqual(await current, { lines: ['new'] });
  assert.equal(store.old, undefined);
  assert.equal(store.new.value.lines[0], 'new');
});

test('does not cache provider failures as missing lyrics', async () => {
  const store = {};
  const coordinator = new LookupCoordinator({ store });
  await assert.rejects(coordinator.getOrFetch('track', async () => {
    throw new Error('HTTP 503');
  }), /HTTP 503/);
  assert.equal(store.track, undefined);
  assert.deepEqual(await coordinator.getOrFetch('track', async () => ({ lines: ['recovered'] })), { lines: ['recovered'] });
  assert.deepEqual(store.track.value, { lines: ['recovered'] });
});

test('caches an explicit no-match briefly', async () => {
  const store = {};
  const coordinator = new LookupCoordinator({ store, now: () => 1000 });
  let calls = 0;
  assert.equal(await coordinator.getOrFetch('missing', async () => { calls++; return null; }), null);
  assert.equal(await coordinator.getOrFetch('missing', async () => { calls++; return { lines: [] }; }), null);
  assert.equal(calls, 1);
  assert.equal(store.missing.expiresAt, 1000 + 6 * 3600000);
});
