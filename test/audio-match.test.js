import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateAudioOffset } from '../src/core/audio-match.js';

const lines = [
  { start: 10, text: 'The morning light crosses the window' },
  { start: 17, text: 'A quiet river turns toward the sea' },
  { start: 24, text: 'Silver clouds drift over the mountain' },
  { start: 32, text: 'We follow footsteps through the garden' },
  { start: 41, text: 'Another doorway opens in the distance' }
];

function transcribe(input, offset, options = {}) {
  return input.flatMap((line, index) => {
    const start = line.start + offset + (options.jitter?.[index] || 0);
    return line.text.split(' ').map((word, i) => ({
      word: ' ' + word, start: start + i * 0.3, end: start + i * 0.3 + 0.27, probability: 0.91
    }));
  }).sort((a, b) => a.start - b.start);
}

test('finds a large positive delay using distinct beginnings despite partial recognition and noise', () => {
  const words = transcribe(lines, 53, { jitter: [0.1, -0.2, 0.25, 0, -0.1] });
  // Missing trailing words and an inserted ASR word leave the beginnings intact.
  const partial = words.filter(word => !['window', 'sea', 'mountain', 'garden', 'distance'].includes(word.word.trim()));
  partial.push({ word: ' noise', start: 69.5, end: 69.7, probability: 0.8 });
  partial.sort((a, b) => a.start - b.start);
  const result = estimateAudioOffset(lines, partial);
  assert.equal(result.matches, 5);
  assert.ok(Math.abs(result.offset - 53) <= 0.25);
});

test('supports negative and zero offsets without changing input', () => {
  for (const offset of [-8, 0]) {
    const words = transcribe(lines, offset);
    const before = structuredClone({ lines, words });
    assert.deepEqual(estimateAudioOffset(lines, words), { offset, matches: 5 });
    assert.deepEqual({ lines, words }, before);
  }
});

test('normalizes Chinese variants and handles multi-character Whisper words', () => {
  const chinese = [
    { start: 10, text: '清晨的陽光穿過窗邊' },
    { start: 19, text: '遠方的河流靜靜流淌' },
    { start: 28, text: '夜空的星光照亮道路' },
    { start: 37, text: '我們沿著小路慢慢走' }
  ];
  const texts = ['清晨的阳光穿过窗边', '远方的河流静静流淌', '夜空的星光照亮道路', '我们沿着小路慢慢走'];
  const words = texts.flatMap((text, i) => [
    { word: text.slice(0, 4), start: chinese[i].start + 12, end: chinese[i].start + 13, probability: 0.9 },
    { word: text.slice(4), start: chinese[i].start + 13, end: chinese[i].start + 14.2, probability: 0.85 }
  ]);
  assert.deepEqual(estimateAudioOffset(chinese, words), { offset: 12, matches: 4 });
});

test('recovers a missing opening Han character from multiple well-spaced lines', () => {
  const input = [
    { start: 10, text: '清晨的陽光穿過窗邊' },
    { start: 19, text: '遠方的河流靜靜流淌' },
    { start: 28, text: '夜空的星光照亮道路' },
    { start: 37, text: '我們沿著小路慢慢走' }
  ];
  const simplified = ['清晨的阳光穿过窗边', '远方的河流静静流淌', '夜空的星光照亮道路', '我们沿着小路慢慢走'];
  const words = simplified.flatMap((line, i) => [...line].slice(1).map((word, j) => ({
    word, start: input[i].start + 2.5 + (j + 1) * 0.25,
    end: input[i].start + 2.5 + (j + 1) * 0.25 + 0.2, probability: 0.9
  })));
  const result = estimateAudioOffset(input, words);
  assert.equal(result?.offset, 2.5);
  assert.ok(result.matches >= 3);
  assert.equal(estimateAudioOffset(input, words.map(w => ({ ...w, probability: 0.2 }))), null);
  assert.equal(estimateAudioOffset(input, words.filter(w => w.start < 30)), null);
});

test('accepts one internal recognition omission and insertion near a beginning', () => {
  const words = transcribe(lines, 4).filter(word => word.word.trim() !== 'morning');
  words.push({ word: ' uh', start: 21.45, end: 21.5, probability: 0.7 });
  words.sort((a, b) => a.start - b.start);
  assert.deepEqual(estimateAudioOffset(lines, words), { offset: 4, matches: 5 });
});

test('rejects repeated refrains, competing alignments, and too little evidence', () => {
  const repeated = [...lines, ...lines.map(line => ({ ...line, start: line.start + 60 }))];
  assert.equal(estimateAudioOffset(repeated, transcribe(lines, 3)), null);
  const twoVersions = [...transcribe(lines, 0), ...transcribe(lines, 23)].sort((a, b) => a.start - b.start);
  assert.equal(estimateAudioOffset(lines, twoVersions), null);
  assert.equal(estimateAudioOffset(lines, transcribe(lines.slice(0, 2), 3)), null);
  assert.equal(estimateAudioOffset(lines, transcribe(lines, 3).map(word => ({ ...word, probability: 0.2 }))), null);
});

test('rejects inconsistent timing, invalid inputs and excessive input', () => {
  const drifting = lines.flatMap((line, i) => transcribe([line], i * 3));
  assert.equal(estimateAudioOffset(lines, drifting), null);
  assert.equal(estimateAudioOffset(lines, transcribe(lines, 0).reverse()), null);
  assert.equal(estimateAudioOffset(lines, [{ word: 'hello', start: 1, end: NaN, probability: 0.9 }]), null);
  assert.equal(estimateAudioOffset(null, []), null);
  assert.equal(estimateAudioOffset(Array(3001).fill(lines[0]), []), null);
  assert.equal(estimateAudioOffset(lines, Array(12001).fill({})), null);
});
test('recognizes distinct Japanese, Korean and Thai lines with joined scripts', () => {
  for (const phrases of [
    ['窓から光が差す', '静かな川のほとり', '星空を見上げた'],
    ['창가에햇살이가득', '긴강물이흘러가네', '아침바람따라가요'],
    ['สายลมพัดมา', 'ดวงดาวบนฟ้า', 'แสงอาทิตย์ส่อง']
  ]) {
    const input = phrases.map((text, i) => ({ text, start: i * 5 }));
    assert.deepEqual(estimateAudioOffset(input, transcribe(input, 2)), { offset: 2, matches: 3 });
  }
});

test('uncertain first words need full evidence from the following phrase', () => {
  const input = lines.slice(0, 3);
  const words = transcribe(input, 3).map(w => w.start % 1 === 0 ? { ...w, probability: 0.15 } : w);
  assert.deepEqual(estimateAudioOffset(input, words), { offset: 3, matches: 3 });
  const partial = words.filter(w => input.some(line => w.start >= line.start + 3 && w.start <= line.start + 3.61));
  assert.equal(estimateAudioOffset(input, partial), null);
});

test('uses repeated phrases when three distinct beginnings establish a unique sequence', () => {
  const input = [
    lines[0], lines[1], lines[2],
    { ...lines[0], start: 34 }, { ...lines[1], start: 41 },
    { ...lines[3], start: 49 }, { ...lines[4], start: 58 }
  ];
  assert.deepEqual(estimateAudioOffset(input, transcribe(input, 8)), { offset: 8, matches: 5 });
  // The first three beginnings also establish a sequence when the other
  // occurrences have incompatible spacing.
  const repeated = [
    ...lines.slice(0, 3),
    { ...lines[0], start: 42 }, { ...lines[1], start: 54 }, { ...lines[2], start: 70 }
  ];
  assert.deepEqual(estimateAudioOffset(repeated, transcribe(lines.slice(0, 3), 3)), { offset: 3, matches: 3 });
});

test('rejects distant repeated choruses and never counts the same phrase twice', () => {
  const first = lines.slice(0, 3);
  const distant = [...first, ...first.map(line => ({ ...line, start: line.start + 100 }))];
  assert.equal(estimateAudioOffset(distant, transcribe(first, 3)), null);
  const repeated = Array.from({ length: 6 }, (_, i) => ({ ...lines[0], start: 10 + i * 8 }));
  assert.equal(estimateAudioOffset(repeated, transcribe(repeated, 2)), null);
});
test('a known chapter can confirm four nearby anchors despite a distant repeat', () => {
  const repeated = [...lines, ...lines.map(line => ({ ...line, start: line.start + 100 }))];
  const sample = transcribe(lines, 1.2);
  assert.equal(estimateAudioOffset(repeated, sample), null);
  assert.deepEqual(estimateAudioOffset(repeated, sample, { expectedOffset: 0 }), { offset: 1.2, matches: 5 });
  assert.equal(estimateAudioOffset(repeated, sample, { expectedOffset: 9 }), null);
  assert.equal(estimateAudioOffset(repeated, transcribe(lines.slice(0,3), 1.2), { expectedOffset: 0 }), null);
  const closeRepeat = [...lines, ...lines.map(line => ({ ...line, start: line.start + 45 }))];
  assert.equal(estimateAudioOffset(closeRepeat, sample, { expectedOffset: 0 }), null);
});
