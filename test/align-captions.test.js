import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCaptionLyrics } from '../src/core/align-captions.js';

function fixture() {
  return { source: 'catalog', timingGranularity: 'token', lines: Array.from({ length: 8 }, (_, i) => ({
    text: `Caption sample ${i}`, start: i * 5 + 10, end: i * 5 + 13,
    tokens: [{ text: `Caption sample ${i}`, start: i * 5 + 10.2, end: i * 5 + 12,
      estimatedStart: i * 5 + 10.2, estimatedEnd: i * 5 + 12, timingSource: 'lyricsfile' }]
  })) };
}

test('aligns a supported intro offset without mutating native token timing', () => {
  const input = fixture();
  const original = structuredClone(input);
  const cues = input.lines.map(line => ({ text: line.text.toUpperCase() + '!', start: line.start + 4 }));
  const result = alignCaptionLyrics(input, cues, 60);
  assert.equal(result.captionAligned, true);
  assert.equal(result.lines.length, 8);
  assert.equal(result.lines[0].start, 14);
  assert.equal(result.lines[0].tokens[0].start, 14.2);
  assert.equal(result.lines[0].tokens[0].timingSource, 'caption-aligned');
  assert.equal(result.lines[0].tokens[0].originalTimingSource, 'lyricsfile');
  assert.deepEqual(input, original);
});

test('supports abrupt edits with independently anchored sections and omits uncertain boundaries', () => {
  const input = fixture();
  const cues = input.lines.filter((_, i) => i !== 3).map(line => ({
    text: line.text, start: line.start + (line.start >= 30 ? 12 : 2)
  }));
  const result = alignCaptionLyrics(input, cues, 80);
  assert.ok(result);
  assert.equal(result.lines.length, 7);
  assert.equal(result.lines.at(-1).start, 57);
  assert.ok(!result.lines.some(line => line.text === input.lines[3].text));
});

test('rejects repeated, translated, reordered, and drifting cues', () => {
  const input = fixture();
  assert.equal(alignCaptionLyrics(input, input.lines.slice(0, 2), 60), null);
  assert.equal(alignCaptionLyrics(input, input.lines.map((line, i) => ({ text: `Translation ${i}`, start: line.start })), 60), null);
  assert.equal(alignCaptionLyrics(input, [...input.lines].reverse(), 60), null);
  assert.equal(alignCaptionLyrics(input, input.lines.map((line, i) => ({ text: line.text, start: line.start + i * 0.6 })), 60), null);
  const repeated = { ...input, lines: input.lines.map(line => ({ ...line, text: 'Repeated chorus' })) };
  assert.equal(alignCaptionLyrics(repeated, repeated.lines, 60), null);
});

test('only aligns intervals with nearby evidence and drops lines outside playback', () => {
  const input = fixture();
  const cues = [input.lines[0], input.lines[1], input.lines[7]].map(line => ({ text: line.text, start: line.start - 11 }));
  const result = alignCaptionLyrics(input, [cues[1], { text: input.lines[2].text, start: 9 }, cues[2]], 60);
  assert.ok(result);
  assert.ok(result.lines.every(line => line.start >= 0 && line.end <= 60));
  assert.equal(alignCaptionLyrics(input, cues, NaN), null);
});

test('matches simplified captions to traditional catalog text without changing displayed lyrics', () => {
  const input = { source: 'catalog', lines: [
    { text: '清晨的陽光穿過窗邊', start: 10, end: 14 },
    { text: '遠方的河流靜靜流淌', start: 16, end: 20 },
    { text: '夜空的星光照亮道路', start: 22, end: 26 }
  ] };
  const cues = [
    { text: '清晨的阳光穿过窗边', start: 12 },
    { text: '远方的河流静静流淌', start: 18 },
    { text: '夜空的星光照亮道路', start: 24 }
  ];
  const result = alignCaptionLyrics(input, cues, 40);
  assert.ok(result);
  assert.deepEqual(result.lines.map(line => line.start), [12, 18, 24]);
  assert.equal(matchingCaptionLine(result, cues[1]), result.lines[1]);
  assert.equal(matchingCaptionLine(result, {...cues[1], start: 20}), undefined);
  assert.deepEqual(result.lines.map(line => line.text), input.lines.map(line => line.text));
});
import { matchingCaptionLine, canPreviewEdit, cueCorrection } from '../src/core/align-captions.js';
test('short music video edits can be corrected with one cue without stretching the clock', () => {
  const lyrics = { catalogDuration: 214, lines: [{start: 12.81}] };
  const video = { source:'youtube', title:'Artist - Song | Official Music Video', duration:233 };
  assert.equal(canPreviewEdit(lyrics,video),true);
  assert.equal(canPreviewEdit(lyrics,{...video,title:'Artist - Song (extended)'}),false);
  assert.equal(canPreviewEdit(lyrics,{...video,duration:300}),false);
  assert.equal(cueCorrection(lyrics.lines,0,17.81),5);
  assert.equal(cueCorrection(lyrics.lines,0,10.81),-2);
  assert.throws(()=>cueCorrection(lyrics.lines,0,200));
});
