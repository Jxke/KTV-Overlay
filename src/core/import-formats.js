import { parseImportedLyrics, parseLrc } from './lyrics.js';

const MAX_FILE_LENGTH = 1_000_000;
const MAX_SOURCE_LINES = 20_000;

export function parseLyricsFile(filename, content) {
  if (typeof filename !== 'string' || typeof content !== 'string' || content.length > MAX_FILE_LENGTH) {
    throw new TypeError('Lyrics file is invalid or too large.');
  }
  const extension = filename.split('.').pop()?.toLowerCase();
  if (extension === 'txt') return parseUltraStar(content);
  if (extension === 'ass' || extension === 'ssa') return parseAssKaraoke(content);
  if (extension === 'lrc') return { ...parseLrc(content), source: 'lrc-import' };
  if (extension === 'json') {
    let value;
    try { value = JSON.parse(content.replace(/^\uFEFF/, '')); }
    catch { throw new TypeError('The JSON lyrics file could not be read.'); }
    return parseImportedLyrics(value);
  }
  throw new TypeError('Choose a .txt, .ass, .ssa, .lrc, or .json lyrics file.');
}

export function parseUltraStar(input) {
  const lines = sourceLines(input, 'UltraStar');
  const headers = new Map();
  let bodyAt = lines.length;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line) continue;
    const header = line.match(/^#([A-Z0-9_]+)\s*:\s*(.*)$/i);
    if (header) { headers.set(header[1].toUpperCase(), header[2].trim()); continue; }
    bodyAt = index;
    break;
  }
  const version = headers.get('VERSION');
  if (version && !/^1\.\d+\.\d+$/.test(version)) {
    const major = Number(version.split('.')[0]);
    if (Number.isFinite(major) && major > 1) throw new TypeError(`UltraStar format version ${version} is not supported; use unversioned or version 1 files.`);
    throw new TypeError(`Invalid UltraStar #VERSION value "${version}"; use unversioned or version 1 files.`);
  }
  const relative = String(headers.get('RELATIVE') || '').toLowerCase();
  if (relative && !['yes', 'no'].includes(relative)) throw new TypeError('UltraStar #RELATIVE must be yes or no.');
  if (relative === 'yes') {
    throw new TypeError('UltraStar #RELATIVE mode is not supported yet; export this song in absolute timing mode.');
  }
  const rawBpm = Number(String(headers.get('BPM') || '').replace(',', '.'));
  if (!(rawBpm > 0 && Number.isFinite(rawBpm))) throw new TypeError('UltraStar file needs a valid #BPM header.');
  const secPerBeat = 60 / (rawBpm * 4);
  const gap = Number(String(headers.get('GAP') || '0').replace(',', '.')) / 1000;
  if (!Number.isFinite(gap) || gap < 0) throw new TypeError('UltraStar #GAP must be a non-negative millisecond value.');
  const parsed = [];
  let phrase = [];
  let voice = null;
  for (const raw of lines.slice(bodyAt)) {
    const line = raw;
    if (!line.trim()) continue;
    if (line.trim() === 'E') break;
    if (/^P[1-9]$/i.test(line.trim())) {
      if (phrase.length) parsed.push(makePhrase(phrase));
      phrase = [];
      voice = line.trim().toUpperCase();
      continue;
    }
    if (/^#/.test(line.trim())) continue;
    const marker = line.trim().match(/^-\s+(\d+)(?:\s+(\d+))?\s*$/);
    if (marker) {
      if (phrase.length) parsed.push(makePhrase(phrase, beatTime(gap, Number(marker[1]), secPerBeat)));
      phrase = [];
      continue;
    }
    const note = line.match(/^([^\s#])\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(.*)$/u);
    if (!note) throw new TypeError(`Unsupported or malformed UltraStar body line: ${line.slice(0, 80)}`);
    const start = beatTime(gap, Number(note[2]), secPerBeat);
    const end = beatTime(gap, Number(note[2]) + Number(note[3]), secPerBeat);
    if (end <= start) throw new TypeError('UltraStar note duration must be positive.');
    const text = note[5];
    if (text.trim()) phrase.push({ text, start, end, voice });
  }
  if (phrase.length) parsed.push(makePhrase(phrase));
  if (!parsed.length) throw new TypeError('UltraStar file has no timed lyric notes.');
  const lyrics = validateSingleTrack(parseImportedLyrics({
    title: headers.get('TITLE') || '', artist: headers.get('ARTIST') || '', language: normalizeLanguage(headers.get('LANGUAGE') || ''), lines: parsed
  }), 'UltraStar');
  const voiceByTiming = new Map(parsed.map(line => [`${line.start}:${line.end}`, line.voiceId || null]));
  lyrics.lines = lyrics.lines.map(line => ({ ...line, voiceId: voiceByTiming.get(`${line.start}:${line.end}`) || null }));
  return { ...lyrics, source: 'ultrastar-import' };
}

function makePhrase(notes, markerEnd = null) {
  const start = Math.min(...notes.map(note => note.start));
  const end = Math.max(markerEnd ?? 0, ...notes.map(note => note.end));
  return {
    start, end, text: notes.map(note => note.text).join('').trim(), singer: null, voiceId: notes[0]?.voice || null,
    tokens: notes.map(({ text, start: tokenStart, end: tokenEnd }) => ({ text, start: tokenStart, end: tokenEnd }))
  };
}

function beatTime(gap, beat, secondsPerBeat) { return Math.round((gap + beat * secondsPerBeat) * 1_000_000) / 1_000_000; }

export function parseAssKaraoke(input) {
  const lines = sourceLines(input, 'ASS');
  let title = '';
  let inEvents = false;
  let eventFields = null;
  const result = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue; }
    if (!inEvents) {
      const titleMatch = line.match(/^Title\s*:\s*(.*)$/i);
      if (titleMatch) title = titleMatch[1].trim();
      continue;
    }
    if (/^Format\s*:/i.test(line)) {
      eventFields = line.slice(line.indexOf(':') + 1).split(',').map(field => field.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue\s*:/i.test(line)) continue;
    if (!eventFields?.includes('text') || !eventFields.includes('start') || !eventFields.includes('end')) {
      throw new TypeError('ASS [Events] must declare Start, End, and Text fields.');
    }
    const fields = splitAssFields(line.slice(line.indexOf(':') + 1), eventFields.length);
    const start = assTime(fields[eventFields.indexOf('start')]);
    const end = assTime(fields[eventFields.indexOf('end')]);
    if (end <= start) throw new TypeError('ASS Dialogue end time must be after its start time.');
    const karaoke = parseAssText(fields[eventFields.indexOf('text')], start);
    if (!karaoke.tokens.length) continue;
    result.push({ start, end, text: karaoke.text, tokens: karaoke.tokens });
  }
  if (!result.length) throw new TypeError('ASS file has no timed karaoke Dialogue events.');
  if (!result.length) throw new TypeError('ASS file has no timed karaoke Dialogue events.');
  return { ...validateSingleTrack(parseImportedLyrics({ title, lines: result }), 'ASS'), source: 'ass-import' };
}

function splitAssFields(value, count) {
  const fields = [];
  let cursor = 0;
  for (let i = 0; i < count - 1; i++) {
    const comma = value.indexOf(',', cursor);
    if (comma < 0) throw new TypeError('ASS Dialogue line has fewer fields than its Format declaration.');
    fields.push(value.slice(cursor, comma));
    cursor = comma + 1;
  }
  fields.push(value.slice(cursor));
  return fields;
}

function parseAssText(value, lineStart) {
  const chunks = [];
  const tokens = [];
  let elapsed = 0;
  let nextDuration = null;
  const re = /\{([^}]*)\}|([^{}]+)/gu;
  for (const match of value.matchAll(re)) {
    if (match[1] !== undefined) {
      const tags = [...match[1].matchAll(/\\(k|K|kf|ko|kt)(-?\d+)/g)];
      if (tags.some(tag => tag[1].toLowerCase() === 'kt')) throw new TypeError('ASS \\kt timing is not supported; use cumulative \\k, \\kf, or \\ko tags.');
      for (const tag of tags) {
        if (nextDuration !== null) throw new TypeError('ASS karaoke syllable has no text.');
        nextDuration = Number(tag[2]) / 100;
        if (nextDuration < 0) throw new TypeError('ASS karaoke duration cannot be negative.');
      }
      continue;
    }
    const text = match[2].replace(/\\[Nn]/g, ' ').replace(/\\h/g, ' ').replace(/\\./g, '.').replace(/\\{/g, '{').replace(/\\}/g, '}');
    if (!text.trim()) { if (nextDuration !== null) chunks.push(text); continue; }
    if (nextDuration === null) throw new TypeError('ASS dialogue contains untimed lyric text; every sung syllable needs a karaoke timing tag.');
    if (nextDuration === 0) throw new TypeError('ASS lyric syllables must have a positive karaoke duration.');
    const tokenText = text.trim();
    const tokenStart = lineStart + elapsed;
    const tokenEnd = tokenStart + nextDuration;
    tokens.push({ text: tokenText, start: tokenStart, end: tokenEnd });
    chunks.push(text);
    elapsed += nextDuration;
    nextDuration = null;
  }
  if (nextDuration !== null) throw new TypeError('ASS karaoke timing tag has no following syllable text.');
  const total = chunks.join('').replace(/\s+/g, ' ').trim();
  return { text: total, tokens };
}

function assTime(value) {
  const match = String(value).trim().match(/^(\d+):(\d{2}):(\d{2})[.](\d{2})$/);
  if (!match) throw new TypeError(`Invalid ASS timestamp: ${value}`);
  const [, hours, minutes, seconds, centiseconds] = match;
  if (Number(minutes) > 59 || Number(seconds) > 59) throw new TypeError(`Invalid ASS timestamp: ${value}`);
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(centiseconds) / 100;
}

function validateSingleTrack(lyrics, format) {
  const sorted = [...lyrics.lines].sort((a, b) => a.start - b.start);
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index].start < sorted[index - 1].end) {
      throw new TypeError(`${format} overlapping lyric lines are not supported by the single-line overlay.`);
    }
  }
  return { ...lyrics, lines: sorted };
}

function normalizeLanguage(value) {
  const language = String(value || '').trim();
  if (/^(?:japanese|日本語)$/i.test(language)) return 'ja';
  if (/^(?:korean|한국어)$/i.test(language)) return 'ko';
  if (/^(?:cantonese|廣東話|粤语)$/i.test(language)) return 'yue';
  if (/^(?:mandarin|chinese|中文|國語|普通话)$/i.test(language)) return 'zh';
  return language;
}

function sourceLines(value, format) {
  if (typeof value !== 'string' || value.length > MAX_FILE_LENGTH) throw new TypeError(`${format} lyrics file is invalid or too large.`);
  const lines = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > MAX_SOURCE_LINES) throw new TypeError(`${format} lyrics file has too many lines.`);
  return lines;
}
