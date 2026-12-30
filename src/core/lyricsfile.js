import { parseDocument } from 'yaml';

const MAX_DOCUMENT_BYTES = 1_000_000;
const MAX_LINES = 3000;
const MAX_TOKENS_PER_LINE = 200;
const MAX_LINE_TEXT = 60_000;
const MAX_TOKEN_TEXT = 300;
const MAX_TIME_MS = 36_000_000;
const FALLBACK_LINE_SECONDS = 6;

/** Parse LRCLIB Lyricsfile YAML while retaining only validated playback data. */
export function parseLyricsfile(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new TypeError('Lyricsfile is missing or exceeds the maximum size');
  }

  let document;
  try {
    document = parseDocument(source, { version: '1.2', schema: 'core', uniqueKeys: true, prettyErrors: false });
    if (document.errors.length) throw document.errors[0];
    const input = document.toJS({ maxAliasCount: 0 });
    return convertLyricsfile(input);
  } catch (error) {
    if (error instanceof TypeError && /Lyricsfile|timing|metadata|line|word|version|duration|language|title|artist/i.test(error.message)) throw error;
    throw new TypeError(`Lyricsfile YAML is malformed or unsupported: ${error.message}`);
  }
}

function convertLyricsfile(input) {
  if (!isObject(input)) throw new TypeError('Lyricsfile document must be a mapping');
  if (input.version !== '1.0') throw new TypeError('Lyricsfile version is unsupported');
  const metadata = input.metadata;
  if (!isObject(metadata)) throw new TypeError('Lyricsfile metadata is required');
  const title = boundedString(metadata.title, 'title', 240, true);
  const artist = boundedString(metadata.artist, 'artist', 240, true);
  const album = boundedString(metadata.album, 'album', 240, false);
  const language = boundedString(metadata.language, 'language', 40, false);
  if (language && !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u.test(language)) throw new TypeError('Lyricsfile language is invalid');

  const durationMs = metadata.duration_ms === undefined ? null : integerMs(metadata.duration_ms, 'duration', false);
  if (durationMs !== null && durationMs > MAX_TIME_MS) throw new TypeError('Lyricsfile duration exceeds the supported bounds');
  if (metadata.instrumental !== undefined && typeof metadata.instrumental !== 'boolean') throw new TypeError('Lyricsfile instrumental metadata is invalid');
  if (metadata.offset_ms !== undefined) integerMs(metadata.offset_ms, 'offset', true); // Deliberately not applied: its semantics remain draft.

  if (input.lines !== undefined && !Array.isArray(input.lines)) throw new TypeError('Lyricsfile lines must be a sequence');
  const rawLines = input.lines || [];
  if (rawLines.length > MAX_LINES) throw new TypeError('Lyricsfile has too many lines');
  if (metadata.instrumental === true && rawLines.length) throw new TypeError('Instrumental Lyricsfile cannot contain lyric lines');
  if (!rawLines.length) throw new TypeError('Lyricsfile contains no synchronized lines');

  let previousLineStart = -1;
  const rows = rawLines.map((line, index) => {
    if (!isObject(line)) throw new TypeError(`Lyricsfile line ${index + 1} is invalid`);
    const text = boundedString(line.text, `line ${index + 1} text`, MAX_LINE_TEXT, true);
    const startMs = integerMs(line.start_ms, `line ${index + 1} start`, false);
    if (startMs < previousLineStart) throw new TypeError('Lyricsfile line timing is out of order');
    previousLineStart = startMs;
    const endMs = line.end_ms === undefined || line.end_ms === null ? null : integerMs(line.end_ms, `line ${index + 1} end`, false);
    if (endMs !== null && endMs <= startMs) throw new TypeError(`Lyricsfile line ${index + 1} timing is invalid`);
    if (durationMs !== null && (startMs >= durationMs || endMs !== null && endMs > durationMs)) throw new TypeError(`Lyricsfile line ${index + 1} exceeds the song duration`);

    const words = line.words === undefined || line.words === null ? [] : line.words;
    if (!Array.isArray(words)) throw new TypeError(`Lyricsfile line ${index + 1} words must be a sequence`);
    if (words.length > MAX_TOKENS_PER_LINE) throw new TypeError(`Lyricsfile line ${index + 1} has too many words`);
    let previousWordStart = -1;
    let previousWordEnd = -1;
    const wordTokens = words.map((word, wordIndex) => {
      if (!isObject(word)) throw new TypeError(`Lyricsfile word ${wordIndex + 1} is invalid`);
      const tokenText = boundedString(word.text, `word ${wordIndex + 1} text`, MAX_TOKEN_TEXT, true, true);
      const tokenStartMs = integerMs(word.start_ms, `word ${wordIndex + 1} start`, false);
      const tokenEndMs = word.end_ms === undefined || word.end_ms === null ? null : integerMs(word.end_ms, `word ${wordIndex + 1} end`, false);
      if (tokenStartMs < startMs || tokenStartMs < previousWordStart || tokenStartMs < previousWordEnd ||
          tokenEndMs !== null && (tokenEndMs <= tokenStartMs || endMs !== null && tokenEndMs > endMs || durationMs !== null && tokenEndMs > durationMs)) {
        throw new TypeError(`Lyricsfile word ${wordIndex + 1} timing is invalid or out of order`);
      }
      previousWordStart = tokenStartMs;
      previousWordEnd = tokenEndMs ?? tokenStartMs;
      return { text: tokenText, startMs: tokenStartMs, endMs: tokenEndMs };
    });
    if (wordTokens.length && wordTokens.map(word => word.text).join('') !== text) {
      throw new TypeError(`Lyricsfile line ${index + 1} word text does not match its line text`);
    }
    if (endMs !== null && wordTokens.some(word => word.startMs >= endMs)) throw new TypeError(`Lyricsfile line ${index + 1} word timing exceeds its line`);
    return { text, startMs, endMs, wordTokens };
  });

  const lines = rows.map((row, index) => {
    const nextStartMs = rows.slice(index + 1).find(next => next.startMs > row.startMs)?.startMs;
    const lastWordEndMs = row.wordTokens.at(-1)?.endMs;
    let endMs = row.endMs ?? Math.max(
      nextStartMs ?? row.startMs + FALLBACK_LINE_SECONDS * 1000,
      lastWordEndMs ?? row.startMs
    );
    if (durationMs !== null) endMs = Math.min(endMs, durationMs);
    if (endMs <= row.startMs) endMs = Math.max(row.startMs + 1, lastWordEndMs || row.startMs + 1);
    if (row.wordTokens.at(-1)?.startMs >= endMs) throw new TypeError('Lyricsfile word timing exceeds its line');
    if (endMs > MAX_TIME_MS || row.startMs > MAX_TIME_MS) throw new TypeError('Lyricsfile timing exceeds the supported bounds');

    const count = row.wordTokens.length;
    const pieces = count ? row.wordTokens : splitWords(row.text);
    const span = (endMs - row.startMs) / 1000 / Math.max(1, pieces.length);
    const tokens = pieces.map((word, wordIndex) => {
      const hasStart = Number.isInteger(word.startMs);
      const hasEnd = Number.isInteger(word.endMs);
      const start = hasStart ? word.startMs / 1000 : null;
      const end = hasEnd ? word.endMs / 1000 : null;
      return {
        text: word.text,
        reading: '',
        start,
        end,
        readingSource: 'none',
        timingSource: hasStart && hasEnd ? 'lyricsfile' : 'estimated',
        estimatedStart: start ?? row.startMs / 1000 + span * wordIndex,
        estimatedEnd: end ?? (hasStart ? (pieces[wordIndex + 1]?.startMs ?? endMs) / 1000 : row.startMs / 1000 + span * (wordIndex + 1))
      };
    });
    return { start: row.startMs / 1000, end: endMs / 1000, text: row.text, tokens, singer: null };
  });

  const fullyWordTimed = rows.length > 0 && rows.every(row => row.wordTokens.length > 0 && row.wordTokens.every(word => word.endMs !== null));
  return {
    title, artist, album, language,
    duration: durationMs === null ? null : durationMs / 1000,
    source: 'lrclib',
    timingGranularity: fullyWordTimed ? 'token' : 'line',
    lines
  };
}

function splitWords(text) {
  const pieces = text.trim().split(/\s+/u).filter(Boolean);
  return pieces.map(text => ({ text }));
}

function boundedString(value, field, max, required, preserveWhitespace = false) {
  if (value === undefined || value === null) {
    if (!required) return '';
    throw new TypeError(`Lyricsfile ${field} is invalid`);
  }
  if (typeof value !== 'string' || value.length > max || required && !value.trim()) throw new TypeError(`Lyricsfile ${field} is invalid`);
  if (!preserveWhitespace && value !== value.trim()) return value.trim();
  return value;
}

function integerMs(value, field, allowNegative) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0) || value < -MAX_TIME_MS || value > MAX_TIME_MS) {
    throw new TypeError(`Lyricsfile ${field} timing is invalid`);
  }
  return value;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
