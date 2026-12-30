import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveCaptionSession } from '../src/core/live-caption-session.js';

const playback = (sourceId, position, caption = null) => ({ source: 'youtube', sourceId, position, caption });
const cue = (text, start, end, trackId = 'en') => ({ text, start, end, trackId, method: 'text-track' });

test('caption session resets across videos and backward seeks, retaining only the current session', () => {
  const session = new LiveCaptionSession();
  assert.equal(session.update(playback('one', 1, cue('first', 1, 2))).lines.length, 1);
  assert.equal(session.update(playback('one', 2, cue('second', 2, 3))).lines.length, 2);
  assert.equal(session.update(playback('two', 1, cue('new video', 1, 2))).lines.length, 1);
  assert.equal(session.update(playback('two', 20)).lines.length, 1);
  assert.equal(session.update(playback('two', 3, cue('after seek', 3, 4))).lines.length, 1);
  assert.equal(session.lines[0].text, 'after seek');
});

test('caption session updates line and token ends and caps history without shifting cue indices', () => {
  const session = new LiveCaptionSession(2);
  session.update(playback('one', 1, cue('same', 1, 2)));
  session.update(playback('one', 1.5, cue('same', 1, 3)));
  assert.equal(session.lines[0].end, 3);
  assert.equal(session.lines[0].tokens[0].end, 3);
  session.update(playback('one', 3, cue('second', 3, 4)));
  session.update(playback('one', 4, cue('third', 4, 5)));
  assert.deepEqual(session.lines.map(line => line.text), ['same', 'second']);
});

test('an explicit DOM caption end clamps an extended observation to disappearance time', () => {
  const session = new LiveCaptionSession();
  session.update(playback('one', 1, cue('caption', 1, 3)));
  const ended = { ...cue('caption', 1, 3), end: 2.25, ended: true };
  session.update(playback('one', 2.25, ended));
  assert.equal(session.lines[0].end, 2.25);
  assert.equal(session.lines[0].tokens[0].end, 2.25);
});

test('revising a text-track cue in place replaces its text without advancing the lyric row', () => {
  const session = new LiveCaptionSession();
  session.update(playback('one', 1, cue('胸', 1, 3)));
  session.update(playback('one', 1.5, cue('胸の', 1, 3)));
  assert.equal(session.lines.length, 1);
  assert.equal(session.lines[0].text, '胸の');
  assert.equal(session.lines[0].start, 1);
  assert.equal(session.lines[0].end, 3);
});

test('music-description captions do not enter the lyric sequence', () => {
  const session = new LiveCaptionSession();
  session.update(playback('one', 1, cue('[音楽]', 1, 3)));
  session.update(playback('one', 2, cue('胸の中', 2, 4)));
  assert.deepEqual(session.lines.map(line => line.text), ['胸の中']);
});
