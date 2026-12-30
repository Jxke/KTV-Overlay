import traditional from '@pinyin-pro/data/traditional';

const MAX_LINES = 3000;
const MAX_WORDS = 12000;
const MAX_ATOMS = 30000;
const MAX_TEXT = 500;
const MAX_CANDIDATES = 4000;
const MAX_CHECKS = 180000;
const MAX_OFFSET = 65;
const MAX_SONG_SECONDS = 36000;
const TOLERANCE = 0.9;
const MIN_PROBABILITY = 0.45;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
const CJK_GLOBAL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu;

// Return a fixed shift in song seconds. A positive shift delays the lyrics.
// Each distinct line beginning gets at most one vote per alignment.
export function estimateAudioOffset(lines, words, { expectedOffset } = {}) {
  if (!Array.isArray(lines) || !Array.isArray(words) || lines.length > MAX_LINES ||
      words.length > MAX_WORDS || lines.length < 3 || words.length < 3) return null;

  const source = [];
  let sourceAtoms = 0;
  for (const line of lines) {
    if (typeof line?.text !== 'string' || line.text.length > MAX_TEXT) return null;
    const atoms = tokenize(line.text).slice(0, 7);
    sourceAtoms += atoms.length;
    if (sourceAtoms > MAX_ATOMS) return null;
    const prefix = prefixKey(atoms);
    source.push({ start: line?.start, atoms, prefix });
  }

  const observed = [];
  const positions = new Map();
  let lastStart = -Infinity;
  for (const word of words) {
    if (typeof word?.word !== 'string' || word.word.length > MAX_TEXT ||
        !Number.isFinite(word.start) || !Number.isFinite(word.end) ||
        word.start < 0 || word.end > MAX_SONG_SECONDS || word.end < word.start || word.start < lastStart) return null;
    lastStart = word.start;
    const atoms = tokenize(word.word);
    for (let i = 0; i < atoms.length; i++) {
      const index = observed.length;
      if (index >= MAX_ATOMS) return null;
      const atom = {
        key: atoms[i],
        start: word.start + (word.end - word.start) * i / atoms.length,
        usable: Number.isFinite(word.probability) && word.probability >= MIN_PROBABILITY && word.probability <= 1
      };
      observed.push(atom);
      if (atom.usable || (word.probability >= 0.1 && word.probability < MIN_PROBABILITY)) {
        if (!positions.has(atom.key)) positions.set(atom.key, []);
        positions.get(atom.key).push(index);
      }
    }
  }

  const candidates = [];
  let checks = 0;
  for (let index = 0; index < source.length; index++) {
    const line = source[index];
    if (!Number.isFinite(line.start) || line.start < 0 || line.start > MAX_SONG_SECONDS || !line.prefix) continue;
    for (const position of positions.get(line.atoms[0]) || []) {
      if (++checks > MAX_CHECKS) return null;
      const offset = observed[position].start - line.start;
      // Retain out-of-range matches to detect a competing chorus at a distant
      // source position. Such a match can never be returned as the correction.
      if (!matchesBeginning(line.atoms, observed, position)) continue;
      candidates.push({ index, position, offset });
      if (candidates.length > MAX_CANDIDATES) return null;
    }
    // Singing recognition sometimes omits the first Han character of a line.
    // Infer its boundary only from a longer run of consecutive, confident
    // characters with plausible spacing. The normal multi-line vote still
    // decides whether this can be used.
    if (CJK.test(line.atoms[0]) && line.atoms.length >= 6) {
      for (const position of positions.get(line.atoms[1]) || []) {
        if (++checks > MAX_CHECKS) return null;
        const start = inferredBeginning(line.atoms, observed, position);
        if (start === null) continue;
        candidates.push({ index, position, offset: start - line.start });
        if (candidates.length > MAX_CANDIDATES) return null;
      }
    }
  }
  if (candidates.length < 3) return null;

  // Fixed-width buckets keep the search bounded even with long repeated recordings.
  const buckets = new Map();
  for (const candidate of candidates) {
    const bucket = Math.floor(candidate.offset / TOLERANCE);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(candidate);
  }
  const proposals = [];
  for (const bucket of buckets.keys()) {
    const center = (bucket + 0.5) * TOLERANCE;
    const byLine = new Map();
    for (let b = bucket - 1; b <= bucket + 1; b++) {
      for (const candidate of buckets.get(b) || []) {
        if (Math.abs(candidate.offset - center) > TOLERANCE) continue;
        const previous = byLine.get(candidate.index);
        if (!previous || Math.abs(candidate.offset - center) < Math.abs(previous.offset - center)) {
          byLine.set(candidate.index, candidate);
        }
      }
    }
    const group = [...byLine.values()].sort((a, b) => a.index - b.index);
    if (group.length < 3 || !inOrder(group, source, observed)) continue;
    const byPrefix = new Map();
    for (const item of group) {
      const prefix = source[item.index].prefix;
      const previous = byPrefix.get(prefix);
      if (!previous || Math.abs(item.offset - center) < Math.abs(previous.offset - center)) byPrefix.set(prefix, item);
    }
    const distinct = [...byPrefix.values()].sort((a, b) => a.index - b.index);
    if (distinct.length < 3) continue;
    const offset = median(distinct.map(item => item.offset));
    const consistent = distinct.filter(item => Math.abs(item.offset - offset) <= TOLERANCE);
    if (consistent.length < 3 || source[consistent.at(-1).index].start - source[consistent[0].index].start < 5) continue;
    proposals.push({ offset: median(consistent.map(item => item.offset)), matches: consistent.length });
  }
  proposals.sort((a, b) => b.matches - a.matches);
  const best = proposals.find(proposal => Math.abs(proposal.offset) <= MAX_OFFSET);
  if (!best) return null;
  // A second, separate alignment with comparable support makes the shift ambiguous.
  const competitors = proposals.filter(other => Math.abs(other.offset - best.offset) > TOLERANCE * 2 &&
      other.matches >= 3 && other.matches >= best.matches * 0.75);
  if (competitors.length) {
    // For a known song chapter we can make small refinements when only a
    // different verse far outside the correction range competes for the vote.
    if (!Number.isFinite(expectedOffset) || best.matches < 4 || Math.abs(best.offset - expectedOffset) > 3 ||
        competitors.some(other => Math.abs(other.offset) <= MAX_OFFSET || other.matches > best.matches)) return null;
  }
  return { offset: Math.round(best.offset * 100) / 100, matches: best.matches };
}

function inferredBeginning(expected, observed, position) {
  const spacing = [];
  for (let i = 1; i <= 4; i++) {
    const atom = observed[position + i - 1];
    if (!atom?.usable || atom.key !== expected[i]) return null;
    if (i > 1) {
      const delta = atom.start - observed[position + i - 2].start;
      if (delta < 0.08 || delta > 0.8) return null;
      spacing.push(delta);
    }
  }
  // If the opening character is present, use its actual timestamp instead.
  const previous = observed[position - 1];
  if (previous?.key === expected[0] && observed[position].start - previous.start <= 0.8) return null;
  if (Math.max(...spacing) - Math.min(...spacing) > 0.45) return null;
  return Math.max(0, observed[position].start - median(spacing));
}

function tokenize(text) {
  const normalized = text.normalize('NFKC').toLowerCase()
    .replace(CJK_GLOBAL, char => ` ${traditional[char] || hiragana(char)} `)
    .replace(/[’']/gu, '');
  return normalized.match(/[\p{L}\p{N}\p{M}]+/gu) || [];
}

function hiragana(char) {
  const code = char.codePointAt(0);
  return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : char;
}

function prefixKey(atoms) {
  if (!atoms.length) return '';
  const cjk = CJK.test(atoms[0]);
  const count = cjk ? 4 : 3;
  if (atoms.length < count) return '';
  const prefix = atoms.slice(0, count);
  if (prefix.join('').length < (cjk ? 4 : 10) && (cjk || atoms.slice(0, 5).join('').length < 12)) return '';
  return prefix.join('\u0000');
}

function matchesBeginning(expected, observed, position) {
  const required = CJK.test(expected[0]) ? 4 : 3;
  let cursor = position + 1;
  // A model often gives an isolated pickup word low confidence. It may
  // establish the boundary only if the following words carry the full vote.
  let matched = observed[position].usable ? 1 : 0;
  let skippedExpected = 0;
  // Allow a small amount of inserted ASR noise or one missing lyric unit.
  for (let i = 1; i < Math.min(expected.length, required + 2); i++) {
    let found = -1;
    for (let j = cursor; j < Math.min(observed.length, cursor + 3); j++) {
      if (observed[j].start - observed[position].start > 4.5) break;
      if (observed[j].usable && observed[j].key === expected[i]) { found = j; break; }
    }
    if (found < 0) {
      if (++skippedExpected > 1) break;
      continue;
    }
    matched++;
    cursor = found + 1;
    if (matched >= required) return true;
  }
  return false;
}

function inOrder(group, source, observed) {
  return group.every((item, index) => !index ||
    (source[item.index].start > source[group[index - 1].index].start &&
     observed[item.position].start > observed[group[index - 1].position].start));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
