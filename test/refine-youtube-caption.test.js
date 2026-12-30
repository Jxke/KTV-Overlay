import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc } from '../src/core/lyrics.js';
import { refineYoutubeCaptionCue } from '../src/core/refine-youtube-caption.js';

const cue = { text: 'hello there', start: 1.02, end: 2.1, method: 'text-track' };

test('live cue end refines matching exported YouTube captions and their estimated token sweep', () => {
  const source = parseLrc('[00:01.00]hello there\n[00:04.00]next line');
  source.source = 'youtube-captions';
  const refined = refineYoutubeCaptionCue(source, cue);
  assert.equal(refined.lines[0].end, 2.1);
  assert.equal(refined.lines[0].tokens.at(-1).estimatedEnd, 2.1);
  assert.equal(source.lines[0].end, 4);
  assert.equal(refined.lines[1].end, 10);
});

test('live cue never changes other imported sources or actual token-timed lines', () => {
  const source = { source: 'ass-import', lines: [{ start: 1, end: 4, text: cue.text, tokens: [{ text: cue.text, start: 1, end: 4 }] }] };
  assert.equal(refineYoutubeCaptionCue(source, cue), source);
  const exact = { source: 'youtube-captions', lines: [{ start: 1, end: 4, text: cue.text, tokens: [{ text: cue.text, start: 1, end: 4 }] }] };
  assert.equal(refineYoutubeCaptionCue(exact, cue), exact);
});

test('DOM caption timing is committed only after the visible text ends', () => {
  const source = parseLrc('[00:01.00]hello there\n[00:04.00]next line');
  source.source = 'youtube-captions';
  assert.equal(refineYoutubeCaptionCue(source, { ...cue, method: 'visible-caption', ended: false }), source);
  const ended = refineYoutubeCaptionCue(source, { ...cue, method: 'visible-caption', end: 2.3, ended: true });
  assert.equal(ended.lines[0].end, 2.3);
});
