const MAX_LINES = 3000;
const MAX_TOKEN_TEXT = 300;
const MAX_TOKENS_PER_LINE = 200;

export function parseImportedLyrics(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.lines) || input.lines.length > MAX_LINES) {
    throw new TypeError('lyrics must contain a bounded lines array');
  }
  let hasTokenTiming = false;
  let everyTokenTimed = true;
  const lines = input.lines.map((line, index) => {
    const start = seconds(line.start, `line ${index + 1} start`);
    const end = seconds(line.end, `line ${index + 1} end`);
    if (end <= start) throw new TypeError('line timing must end after it starts');
    let tokens = line.tokens;
    if (!Array.isArray(tokens)) {
      if (typeof line.text !== 'string') throw new TypeError('line needs text or tokens');
      tokens = splitWords(line.text).map(text => ({ text }));
    }
    if (tokens.length > MAX_TOKENS_PER_LINE) throw new TypeError('line has too many tokens');
    let previousEnd = start;
    const parsedTokens = tokens.map((token, tokenIndex) => {
      if (!token || typeof token.text !== 'string' || !token.text.trim() || token.text.length > MAX_TOKEN_TEXT) throw new TypeError('token text is invalid');
      const hasStart = Number.isFinite(token.start);
      const hasEnd = Number.isFinite(token.end);
      if (hasStart !== hasEnd) throw new TypeError('token timing must include start and end');
      if (hasStart) {
        const tokenStart = seconds(token.start, 'token start');
        const tokenEnd = seconds(token.end, 'token end');
        if (tokenStart < start || tokenEnd > end || tokenEnd <= tokenStart || tokenStart < previousEnd) throw new TypeError('token timing is invalid');
        previousEnd = tokenEnd;
        hasTokenTiming = true;
      } else everyTokenTimed = false;
      const estimateSpan = end - start;
      return {
        text: token.text,
        reading: typeof token.reading === 'string' ? token.reading : '',
        start: hasStart ? token.start : null,
        end: hasEnd ? token.end : null,
        readingSource: token.reading ? 'user' : 'none',
        timingSource: hasStart ? 'user' : 'estimated',
        estimatedStart: hasStart ? token.start : start + estimateSpan * tokenIndex / Math.max(1, tokens.length),
        estimatedEnd: hasEnd ? token.end : start + estimateSpan * (tokenIndex + 1) / Math.max(1, tokens.length)
      };
    });
    return { start, end, text: typeof line.text === 'string' ? line.text : parsedTokens.map(t => t.text).join(' '), tokens: parsedTokens, singer: line.singer === 'male' || line.singer === 'female' ? line.singer : null };
  });
  lines.sort((a, b) => a.start - b.start);
  return {
    title: typeof input.title === 'string' ? input.title.slice(0, 240) : '',
    artist: typeof input.artist === 'string' ? input.artist.slice(0, 240) : '',
    language: typeof input.language === 'string' ? input.language.slice(0, 40) : '',
    source: 'user-import', timingGranularity: hasTokenTiming && everyTokenTimed ? 'token' : 'line', lines
  };
}

export function parseLrc(lrc) {
  if (typeof lrc !== 'string' || lrc.length > 1_000_000) throw new TypeError('LRC content is invalid');
  const timed = [];
  const re = /^\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\](.*)$/gm;
  for (const match of lrc.matchAll(re)) {
    const start = Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3] || '0'}`);
    const text = match[4].trim();
    if (timed.length >= MAX_LINES) throw new TypeError('Too many LRC lines');
    timed.push({ start, text });
  }
  timed.sort((a, b) => a.start - b.start);
  let nextStart;
  for (let index = timed.length - 1; index >= 0; index--) {
    if (timed[index + 1]?.start > timed[index].start) nextStart = timed[index + 1].start;
    timed[index].end = nextStart ?? timed[index].start + 6;
  }
  const lines = timed.filter(entry => entry.text && !/^[♪♫\s]+$/u.test(entry.text)).map(entry => {
    // An LRC time stamp marks a start. Avoid treating a long instrumental
    // break as sustained singing when the source supplies no end marker.
    const words = splitWords(entry.text);
    const units = entry.text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[\p{Script=Latin}\d]+/gu)?.length || 1;
    const estimate = Math.max(4.5, Math.min(10, units * 0.55));
    const end = entry.end - entry.start > Math.max(9,estimate * 1.4) ? entry.start + estimate : entry.end;
    const span = end - entry.start;
    return {
      start: entry.start, end, text: entry.text, singer: null,
      tokens: words.map((text, wordIndex) => ({
        text, reading: '', start: null, end: null, readingSource: 'none', timingSource: 'estimated',
        estimatedStart: entry.start + span * wordIndex / words.length,
        estimatedEnd: entry.start + span * (wordIndex + 1) / words.length
      }))
    };
  });
  return { title: '', artist: '', source: 'lrclib', timingGranularity: 'line', lines };
}

export function cacheKey(track, state) {
  const prefix = [track.source || '', Number.isFinite(track.chapterStart) ? track.sourceId + '@' + track.chapterStart : track.sourceId || '', normalize(track.title), normalize(track.artist)].join('|') + '|';
  const duration = Number.isFinite(track.duration) ? Math.round(track.duration) : '';
  const exact = prefix + duration;
  // Spotify Web can round the same recording up or down on pause and resume.
  if (!state || track.source !== 'spotify' || !track.sourceId || !duration) return exact;
  const keys = [exact, prefix + (duration - 1), prefix + (duration + 1)];
  if (keys.includes(state.lastSource)) return state.lastSource;
  return keys.find(k => state.cache[k]?.manual || state.preferences[k]) ??
    keys.find(k => state.cache[k]?.value) ?? exact;
}

function splitWords(text) {
  const words = [];
  for (const [word] of text.matchAll(/\S+/gu)) {
    if (words.length >= MAX_TOKENS_PER_LINE) throw new TypeError('line has too many tokens');
    if (word.length > MAX_TOKEN_TEXT) throw new TypeError('token text is invalid');
    words.push(word);
  }
  return words;
}
function normalize(value) { return String(value || '').normalize('NFKC').toLocaleLowerCase().trim().replace(/\s+/g, ' '); }
function seconds(value, name) {
  if (!Number.isFinite(value) || value < 0 || value > 36000) throw new TypeError(`${name} timing is invalid`);
  return value;
}
