export function mergePronunciations(lyrics, pairsText) {
  if (!lyrics || !Array.isArray(lyrics.lines)) throw new TypeError('timed lyrics are required');
  if (typeof pairsText !== 'string' || pairsText.length > 100000) throw new TypeError('pronunciation text is invalid');
  const inputLines = pairsText.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (inputLines.length % 2 !== 0) throw new TypeError('pronunciation lines must be source and reading pairs');
  const pairs = [];
  for (let i = 0; i < inputLines.length; i += 2) {
    const key = normalizeLine(inputLines[i]);
    const reading = inputLines[i + 1];
    if (!key || !reading) throw new TypeError('pronunciation pairs cannot be empty');
    pairs.push({ key, reading, used: false });
  }
  const groups = new Map();
  for (const pair of pairs) {
    const group = groups.get(pair.key) || [];
    group.push(pair);
    groups.set(pair.key, group);
  }
  const cursors = new Map();
  let matchedLines = 0;
  const lines = lyrics.lines.map(line => {
    const sourceText = line.text || (line.tokens || []).map(token => token.text).join('');
    const key = normalizeLine(sourceText);
    const group = groups.get(key);
    if (!group?.length) return line;
    const index = cursors.get(key) || 0;
    const pair = group[Math.min(index, group.length - 1)];
    cursors.set(key, index + 1);
    pair.used = true;
    matchedLines++;
    return applyReading(line, sourceText, pair.reading);
  });
  const unmatchedPairs = pairs.filter(pair => !pair.used).length;
  const unmatchedLyrics = lyrics.lines.length - matchedLines;
  return {
    lyrics: { ...lyrics, lines }, matchedLines, unmatchedPairs, unmatchedLyrics
  };
}

function applyReading(line, sourceText, reading) {
  const syllables = reading.split(/\s+/).filter(Boolean);
  const tokens = line.tokens || [];
  const timed = tokens.some(token => Number.isFinite(token.start) && Number.isFinite(token.end));
  if (tokens.length === syllables.length) {
    return { ...line, reading: '', tokens: tokens.map((token, index) => ({ ...token, reading: syllables[index], readingSource: 'user' })) };
  }
  if (timed) return { ...line, reading, readingSource: 'user', tokens };
  const characters = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(sourceText), part => part.segment);
  if (characters.length === syllables.length && characters.length > 1) {
    const span = line.end - line.start;
    return {
      ...line, reading: '',
      tokens: characters.map((text, index) => ({
        text, reading: syllables[index], start: null, end: null, readingSource: 'user', timingSource: 'estimated',
        estimatedStart: line.start + span * index / characters.length,
        estimatedEnd: line.start + span * (index + 1) / characters.length
      }))
    };
  }
  return {
    ...line, reading: '',
    tokens: [{ text: sourceText, reading, start: null, end: null, readingSource: 'user', timingSource: 'estimated', estimatedStart: line.start, estimatedEnd: line.end }]
  };
}

function normalizeLine(text) {
  return String(text || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]/gu, '');
}
