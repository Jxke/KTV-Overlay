import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { windowsMediaPlayback, WindowsMediaMonitor } from '../src/core/windows-media.js';

const sample = { id: 'Chrome', title: 'Mushoku Tensei Season 3 Opening 3 Full "Song of Light" 光の唄 by Yuiko Ôhara',
  artist: 'MeloFull - Anime Opening - Ending', status: 'Playing', position: 25, end: 275.681,
  updated: '2026-12-25T12:00:00Z', rate: 1 };
const now = Date.parse('2026-12-25T12:00:05Z');

test('converts live browser media metadata and projects the SMTC timestamp', () => {
  const result = windowsMediaPlayback(sample, now);
  assert.equal(result.lookupTitle, '光の唄');
  assert.equal(result.lookupArtist, '大原ゆい子');
  assert.equal(result.position, 30);
  assert.equal(result.source, 'youtube');
  assert.equal(result.transport, 'windows-media');
  assert.equal(result.sourceId, windowsMediaPlayback({ ...sample, position: 42 }, now).sourceId);
});
test('rejects nonmusic, unrelated apps, invalid timelines and advertisements', () => {
  for (const item of [{ ...sample, id: 'Other' }, { ...sample, title: 'News interview' },
    { ...sample, title: 'Watch this video' }, { ...sample, end: 0 }, { ...sample, position: -1 },
    { ...sample, status: 'Changing' }, { ...sample, title: 'Song reaction' }])
    assert.equal(windowsMediaPlayback(item, now), null);
});
test('supports native Spotify, pause, rate and bounds', () => {
  const result = windowsMediaPlayback({ ...sample, id: 'Spotify.exe', title: '夜曲', artist: '周杰倫',
    status: 'Paused', position: 50, rate: 2 }, now);
  assert.equal(result.source, 'spotify');
  assert.equal(result.position, 50);
  assert.equal(result.playing, false);
  assert.equal(windowsMediaPlayback({ ...sample, position: 274 }, now), null);
});
test('monitor selects a playing session, signals idle once and stops its child', () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  let kills = 0, idle = 0;
  child.kill = () => kills++;
  const received = [];
  const monitor = new WindowsMediaMonitor({ platform: 'win32', spawnProcess: () => child,
    onPlayback: item => received.push(item), onIdle: () => idle++ });
  monitor.start();
  child.stdout.write(JSON.stringify([{...sample,updated:new Date().toISOString()}]) + '\n');
  assert.equal(received.length, 1);
  child.stdout.write('[]\n[]\n');
  assert.equal(idle, 1);
  monitor.stop();
  assert.equal(kills, 1);
  child.emit('close');
});
test('does not launch Windows APIs on other platforms', () => {
  const monitor = new WindowsMediaMonitor({ platform: 'darwin', spawnProcess: () => { throw Error('unexpected'); } });
  monitor.start();
  monitor.stop();
});

test('only expands generic browser media with album metadata or explicit opt-in', () => {
  const plain = {...sample, title:'Those Eyes', artist:'New West', end:220};
  assert.equal(windowsMediaPlayback(plain,now),null);
  assert.equal(windowsMediaPlayback({...plain,album:'Those Eyes'},now).plain,true);
  assert.equal(windowsMediaPlayback(plain,now,true).lookupTitle,'Those Eyes');
  assert.equal(windowsMediaPlayback({...plain,title:'News interview'},now,true),null);
});
test('recognizes a YouTube Music Topic channel even with a plain title',()=>{
 const item = windowsMediaPlayback({...sample,title:'Stay Alive ～Regain～',artist:'エミリア（CV：高橋李依） - Topic'}, now);
 assert.equal(item.lookupArtist,'エミリア（CV：高橋李依）');
 assert.equal(item.plain,false);
});

