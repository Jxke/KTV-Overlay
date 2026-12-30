import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findLocalLyrics, clearLocalLibraryCache } from '../src/core/local-library.js';

const track = { title: 'Song', artist: 'Singer', source: 'youtube', sourceId: 'abcdefghijk' };
const lrc = '[00:01.00]hello\n[00:03.00]world';
const ultra = '#TITLE:Song\n#ARTIST:Singer\n#BPM:120\n: 0 4 0 hello\n- 4\nE';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ktv-library-'));
  t.after(async () => { clearLocalLibraryCache(); await rm(root, { recursive: true, force: true }); });
  return root;
}

test('matches nested UltraStar metadata and prefers word timing', async t => {
  const root = await fixture(t);
  await mkdir(path.join(root, 'album', 'disc'), { recursive: true });
  await writeFile(path.join(root, 'album', 'disc', 'track.txt'), ultra);
  await writeFile(path.join(root, 'Singer - Song.lrc'), lrc);
  const result = await findLocalLyrics(root, track);
  assert.equal(result.source, 'local-library');
  assert.equal(result.timingGranularity, 'token');
  assert.equal(result.lines[0].tokens[0].start, 0);
});

test('matches either filename order and exact ID overrides', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'Song - Singer.lrc'), lrc);
  assert.equal((await findLocalLyrics(root, track)).lines[0].text, 'hello');
  await writeFile(path.join(root, '[abcdefghijk].lrc'), '[00:01.00]override');
  assert.equal((await findLocalLyrics(root, track)).lines[0].text, 'override');
});

test('one word-timed file resolves a line-timed tie but a second makes the match ambiguous', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'Song - Singer.lrc'), lrc);
  await writeFile(path.join(root, 'Singer - Song.lrc'), lrc);
  await writeFile(path.join(root, 'first.txt'), ultra);
  assert.equal((await findLocalLyrics(root, track)).timingGranularity, 'token');
  await writeFile(path.join(root, 'second.txt'), ultra);
  clearLocalLibraryCache();
  assert.equal(await findLocalLyrics(root, track), null);
});

test('rejects partial matches, alternate versions and ambiguous equal candidates', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'Singer - Song (Live).txt'), ultra);
  await writeFile(path.join(root, 'Other - Song.lrc'), lrc);
  assert.equal(await findLocalLyrics(root, track), null);
  await writeFile(path.join(root, 'Singer - Song.lrc'), lrc);
  await mkdir(path.join(root, 'other'));
  await writeFile(path.join(root, 'other', 'Song - Singer.lrc'), lrc);
  clearLocalLibraryCache();
  assert.equal(await findLocalLyrics(root, track), null);
});

test('skips malformed files, handles missing directories and honors cancellation', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'Singer - Song.txt'), 'not an UltraStar file');
  await writeFile(path.join(root, 'Song - Singer.lrc'), lrc);
  assert.equal((await findLocalLyrics(root, track)).lines.length, 2);
  assert.equal(await findLocalLyrics(path.join(root, 'missing'), track), null);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(findLocalLyrics(root, track, { signal: controller.signal }), { name: 'AbortError' });
});

test('parses ASS karaoke using the filename and title metadata', async t => {
  const root = await fixture(t);
  const ass = '[Script Info]\nTitle: Song\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\k100}hello';
  await writeFile(path.join(root, 'Singer - Song.ASS'), ass);
  const result = await findLocalLyrics(root, track);
  assert.equal(result.lines[0].text, 'hello');
  assert.equal(result.lines[0].tokens[0].start, 1);
});
