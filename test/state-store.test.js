import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadProfile, saveProfile, queueProfileSave } from '../src/core/state-store.js';

test('profile survives a zero-filled save and preserves the damaged file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ktv-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'state.json');
  const saved = { audioSync: true, preferences: { song: { lyricOffset: 1.4 } } };
  assert.deepEqual(await loadProfile(path), {});
  await saveProfile(path, { audioSync: false });
  await saveProfile(path, saved);
  await writeFile(path, Buffer.alloc(2048));
  assert.deepEqual(await loadProfile(path), saved);
  assert.ok((await readdir(dir)).some(name => name.startsWith('state.json.damaged-')));
  await saveProfile(path, saved);
  assert.deepEqual(await loadProfile(path), saved);
});

test('bursts coalesce and the newest profile is saved after an in-flight failure', async () => {
  const snapshots = [];
  let value = 1, fail;
  const save = queueProfileSave(() => {
    snapshots.push(value);
    if (value === 1) return new Promise((_, reject) => { fail = reject; });
  });
  const initial = save();
  assert.equal(save(), initial);
  await Promise.resolve();
  value = 2;
  const followUp = save();
  for (value = 3; value < 40; value++) assert.equal(save(), followUp);
  fail(new Error('disk'));
  await assert.rejects(initial, /disk/);
  await followUp;
  assert.deepEqual(snapshots, [1, 40]);
});
