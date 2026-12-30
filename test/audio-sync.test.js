import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioSync, audioTiming, sampleWords } from '../src/core/audio-sync.js';

const lines = ['Yellow flowers grow beside the river', 'Morning sunlight fills the empty room',
  'Every little bird begins to sing', 'Underneath the moon we walk together']
  .map((text, index) => ({ start: 10 + index * 4, text }));
const words = lines.flatMap(line => line.text.split(' ').map((word, i) => ({
  word, start: line.start - 8 + i / 4, end: line.start - 7.8 + i / 4, probability: 0.94
})));
const playback = { rate: 1, position: 10, duration: 160, playing: true, tabId: '42', receivedAt: 100000 };
function setup() {
  const jobs = [], found = [];
  const sync = new AudioSync({
    onMatch: (key, lyrics, result) => found.push({ key, lyrics, result }),
    onStatus() {},
    launch(language, receive, failed) {
      const job = { language, receive, failed, stopped: false, attempts: 0,
        stop() { this.stopped = true; }, sample() { this.attempts++; } };
      jobs.push(job);
      return job;
    }
  });
  const context = { enabled: true, key: 'video', playback, prefs: {}, lyrics: { source: 'lrclib', language: 'en', lines } };
  function tick(seconds, changes = {}) {
    sync.update({ ...context, playback: { ...playback, position: 10 + seconds, receivedAt: 100000 + seconds * 1000 }, ...changes });
  }
  return { sync, jobs, found, context, tick };
}

test('recognition latency cannot move the offset, and cached matches apply only to unchanged lyrics', () => {
  const { tick, jobs, found, context } = setup();
  for (let t = 0; t < 24; t++) tick(t);
  jobs[0].receive({ start: 100000, words });
  assert.equal(jobs[0].stopped, true);
  assert.equal(found[0].result.offset, 2);
  assert.equal(found[0].result.matches, 4);
  const prefs = { audioTiming: found[0].result };
  assert.equal(audioTiming(structuredClone(context.lyrics), prefs).offset, 2);
  assert.equal(audioTiming({ ...context.lyrics, lines: lines.slice(1) }, prefs), null);
  assert.equal(audioTiming({ ...context.lyrics, source: 'other' }, prefs), null);
  assert.equal(audioTiming(context.lyrics, { ...prefs, lyricOffset: 0 }), null);
  assert.deepEqual(Object.keys(prefs.audioTiming).sort(), ['matches', 'offset', 'version']);
  tick(25, { prefs });
  assert.equal(jobs.length, 1);
});

test('Spotify keeps catalog timing within a clock tick for new and cached matches', () => {
  for (const [source, delta, expected] of [['spotify', -0.9, 0], ['spotify', 0.9, 0],
    ['spotify', -1.3, -1.3], ['spotify', 1, 1], ['youtube', -0.9, -0.9]]) {
    const { tick, jobs, found, context } = setup();
    for (let t = 0; t <= 18; t++) {
      tick(t, { playback: { ...playback, source, position: 6 + t, receivedAt: 100000 + t * 1000 } });
    }
    jobs[0].receive({ start: 100000, words: words.map(w => ({
      ...w, start: w.start + 2 + delta, end: w.end + 2 + delta
    })) });
    assert.equal(found[0].result.offset, expected);
    const prefs = { audioTiming: { ...found[0].result, offset: delta } };
    assert.equal(audioTiming(context.lyrics, prefs, { source }).offset, expected);
    assert.equal(prefs.audioTiming.offset, delta);
  }
});

test('pause, seek, tab change, disabling, and track change discard in-flight results', () => {
  for (const changes of [{ playback: { ...playback, playing: false } }, { seek: true },
    { playback: { ...playback, tabId: '77' } }, { enabled: false }, { key: 'other' }]) {
    const { tick, jobs, found, sync } = setup();
    for (let t = 0; t <= 18; t++) tick(t);
    tick(19, changes);
    assert.equal(jobs[0].stopped, true);
    jobs[0].receive({ start: 100000, words });
    jobs[0].failed();
    assert.deepEqual(found, []);
    sync.reset();
  }
});

test('no listening for manual overrides, live captions, missing lyrics, or paused playback', () => {
  const { tick, jobs } = setup();
  for (const changes of [{ enabled: false }, { prefs: { lyricOffset: 0 } }, { lyrics: null },
    { lyrics: { lines, source: 'live-youtube-captions' } }, { lyrics: { lines, source: 'youtube-captions' } },
    { playback: { ...playback, playing: false } }]) tick(0, changes);
  assert.equal(jobs.length, 0);
});

test('stopped clock and stale packets are rejected, playback speed maps word timestamps correctly', () => {
  const clocks = Array.from({ length: 19 }, (_, t) => ({ ...playback, rate: 1.25, position: 10 + t * 1.25, receivedAt: 100000 + t * 1000 }));
  const event = { start: 100000, words };
  assert.equal(sampleWords(event, clocks)[0].start, 12.5);
  assert.equal(sampleWords(event, clocks.slice(5)), null);
  clocks[7].position -= 2;
  assert.equal(sampleWords(event, clocks), null);
});

test('bounded retries, silence, and unavailable helper never replace existing timing', () => {
  const { tick, jobs, found, sync } = setup();
  for (let t = 0; t < 4; t++) {
    for (let s = 0; s <= 18; s++) tick(t * 20 + s);
    jobs[0].receive({ start: 100000 + t * 20000, words: [] });
  }
  tick(85);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].attempts, 4);
  assert.equal(jobs[0].stopped, true);
  assert.match(sync.status, /No reliable/);
  tick(86, { key: 'another' });
  jobs[1].failed();
  tick(87, { key: 'another' });
  assert.equal(jobs.length, 2);
  assert.deepEqual(found, []);
});
test('a correction supported by just three lines needs independent confirmation', () => {
  const { tick, jobs, found } = setup();
  for (let t = 0; t < 4; t++) {
    for (let s = 0; s <= 18; s++) tick(t * 20 + s);
    jobs[0].receive({ start: 100000 + t * 20000, words: t === 0 ? words.filter(w => w.start < 13) : [] });
  }
  assert.equal(jobs[0].attempts, 4);
  assert.equal(jobs[0].stopped, true);
  assert.deepEqual(found, []);
});

test('a fourth distinct line in later audio can confirm a three-line estimate', () => {
  const { tick, jobs, found, context } = setup();
  context.lyrics.lines = [...lines.slice(0, 3), { ...lines[3], start: 30 }];
  for (let t = 0; t <= 18; t++) tick(t);
  jobs[0].receive({ start: 100000, words: words.filter(w => w.start < 13) });
  assert.equal(found.length, 0);
  for (let t = 20; t <= 38; t++) tick(t);
  jobs[0].receive({ start: 120000, words: words.filter(w => w.start >= 14)
    .map(w => ({ ...w, start: w.start - 12, end: w.end - 12 })) });
  assert.equal(found[0].result.offset, 2);
  assert.equal(found[0].result.matches, 4);
});
