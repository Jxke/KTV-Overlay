import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createUniqueBackup, makePatch, parseTranscript } from '../scripts/import-youtube-transcript.mjs';

test('parses exported timestamp lines and closes the final cue at track duration', () => {
  const parsed = parseTranscript('Video title: ignored\nhttps://youtube.com/watch?v=abcdefghijk\n[0:02]First cue\n[1:04.5]Second cue', 90);
  assert.equal(parsed.source, 'youtube-captions');
  assert.equal(parsed.timingGranularity, 'line');
  assert.deepEqual(parsed.lines.map(({ start, end }) => [start, end]), [[2, 64.5], [64.5, 90]]);
  assert.equal(parsed.lines[1].tokens[0].reading, '');
});

test('rejects transcripts without cues or with cues beyond the matched recording', () => {
  assert.throws(() => parseTranscript('Video title: only a header', 90), /No timestamped/);
  assert.throws(() => parseTranscript('[1:31]outside', 90), /outside/);
});

test('uses the exact live lastSource key when the provider error left the cache empty', () => {
  const cacheKey = 'youtube|wlSvIL-H1GQ|song title|artist name|262';
  const patch = makePatch({ cache: {}, lastSource: cacheKey }, 'wlSvIL-H1GQ', '[0:02]First cue');
  assert.equal(patch.cacheKey, cacheKey);
  assert.equal(patch.cacheEntry.value.title, 'song title');
  assert.equal(patch.cacheEntry.value.artist, 'artist name');
  assert.equal(patch.cacheEntry.value.lines[0].end, 262);
});

test('creates collision-safe timestamped backups without replacing prior backups', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ktv-backup-test-'));
  try {
    const statePath = path.join(directory, 'state.json');
    await writeFile(statePath, 'current');
    await writeFile(`${statePath}.bak`, 'older backup');
    const options = { now: Date.UTC(2026, 9, 31, 12), pid: 456 };
    const first = await createUniqueBackup(statePath, options);
    const second = await createUniqueBackup(statePath, options);
    assert.notEqual(first, second);
    assert.equal(await readFile(`${statePath}.bak`, 'utf8'), 'older backup');
    assert.equal(await readFile(first, 'utf8'), 'current');
    assert.equal(await readFile(second, 'utf8'), 'current');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
