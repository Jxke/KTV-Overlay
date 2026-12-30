const API_ROOT = 'https://api.lrcshare.com';
const MAX_BODY_BYTES = 2_000_000;
const MAX_VERSIONS = 32;
const MAX_ROWS = 3000;
const MAX_TEXT = 300;

export function createLrcShareProvider({ apiKey = '', fetch: fetchImpl = globalThis.fetch, baseUrl = API_ROOT,
  minRequestIntervalMs = 300, maxResponseBytes = MAX_BODY_BYTES, now = Date.now, wait = delay } = {}) {
  let lastRequestAt = -Infinity;
  let requestQueue = Promise.resolve();
  let sessionToken = '';
  let sessionExpiresAt = 0;

  async function request(path, { session, query, signal } = {}) {
    if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('LrcShare API key is required.');
    if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for LrcShare requests.');
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, value);
    const operation = requestQueue.then(async () => {
      const remaining = Math.max(0, minRequestIntervalMs - (now() - lastRequestAt));
      if (remaining > 0) await wait(remaining);
      lastRequestAt = now();
      const headers = { 'X-API-Key': apiKey.trim() };
      if (session) headers['X-LrcShare-Session'] = session;
      const response = await fetchImpl(url.toString(), { method: 'GET', headers, signal });
      const contentLength = Number(response.headers?.get?.('content-length'));
      if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) throw new TypeError('LrcShare response is too large.');
      const text = await response.text();
      if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > maxResponseBytes) throw new TypeError('LrcShare response is too large.');
      if (!response.ok) {
        const error = new Error(`LrcShare request failed (HTTP ${response.status}).`);
        error.status = response.status;
        throw error;
      }
      let payload;
      try { payload = JSON.parse(text); } catch { throw new TypeError('LrcShare returned malformed JSON.'); }
      if (!payload || payload.code !== 200 || !payload.data || typeof payload.data !== 'object') throw new TypeError('LrcShare returned an invalid response.');
      return payload.data;
    });
    requestQueue = operation.catch(() => {});
    return operation;
  }

  async function getSession(signal, force = false) {
    if (!force && sessionToken && sessionExpiresAt > now()) return sessionToken;
    const catalog = await request('/v1/catalog', { signal });
    if (typeof catalog.session_token !== 'string' || !catalog.session_token.trim() || catalog.session_token.length > 512) {
      throw new TypeError('LrcShare catalog session is invalid.');
    }
    sessionToken = catalog.session_token;
    sessionExpiresAt = now() + 23 * 60 * 60 * 1000;
    return sessionToken;
  }

  async function sessionRequest(path, { query, signal } = {}) {
    let session = await getSession(signal);
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await request(path, { session, signal, query }); }
      catch (error) {
        if (error.status !== 419 || attempt > 0) throw error;
        sessionExpiresAt = 0;
        session = await getSession(signal, true);
      }
    }
  }

  return {
    async lookup(track, { signal } = {}) {
      if (typeof track?.title !== 'string' || !track.title.trim() || typeof track?.artist !== 'string' || !track.artist.trim()) {
        throw new TypeError('LrcShare requires a title and artist.');
      }
      const search = await sessionRequest('/v1/search', { signal, query: { type: 'song', title: track.title.trim().slice(0, 240), artist: track.artist.trim().slice(0, 240), limit: '20' } });
      if (!Array.isArray(search.items) || search.items.length === 0) return null;
      const item = search.items.find(candidate => candidateMatchesTrack(candidate, track));
      if (!item) return null;
      if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(item.id)) throw new TypeError('LrcShare song id is invalid.');
      const lyricData = await sessionRequest(`/v1/lyric/${encodeURIComponent(item.id)}`, { signal, query: { lyric_lines: '1' } });
      return convertLyrics(lyricData.lyric_lines, item);
    }
  };
}

function candidateMatchesTrack(item, track) {
  if (!item || typeof item.title !== 'string' || typeof item.id !== 'string') return false;
  const expectedTitle = normalizeTrackText(track.title);
  const expectedArtist = normalizeTrackText(track.artist);
  const actualTitle = normalizeTrackText(item.title);
  const artistNames = (Array.isArray(item.artists) ? item.artists : [])
    .map(artist => typeof artist === 'string' ? artist : artist?.name)
    .filter(value => typeof value === 'string')
    .map(normalizeTrackText);
  return !!expectedTitle && actualTitle === expectedTitle && !!expectedArtist && artistNames.includes(expectedArtist);
}

function normalizeTrackText(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '').trim();
}

function convertLyrics(data, song) {
  if (!data || !Array.isArray(data.versions) || data.versions.length > MAX_VERSIONS) throw new TypeError('LrcShare lyric versions are invalid.');
  const normalized = data.versions.filter(version => version && ['original', 'translation', 'romanization'].includes(version.kind))
    .map(version => ({
      lang: boundedString(version.lang, 40), kind: version.kind,
      source: boundedString(version.source, 120), comment: boundedString(version.comment, 500),
      lines: convertRows(version.rows)
    }));
  if (!normalized.length || !normalized.some(version => version.kind === 'original' && version.lines.length)) return null;
  const primaryLang = boundedString(data.primary_lang, 40);
  const original = normalized.find(version => version.kind === 'original' && version.lang === primaryLang && version.lines.length)
    || normalized.find(version => version.kind === 'original' && version.lines.length);
  const romanization = normalized.find(version => version.kind === 'romanization' && version.lines.length);
  const lines = romanization ? attachReadings(original.lines, romanization.lines) : original.lines;
  return {
    title: boundedString(song.title, 240), artist: Array.isArray(song.artists) ? song.artists.map(a => a?.name).filter(n => typeof n === 'string').join(', ').slice(0, 240) : '',
    language: original.lang, source: 'lrcshare', comment: original.comment,
    attribution: [...new Set(normalized.map(v => v.comment).filter(Boolean))],
    timingGranularity: lines.every(line => line.tokens.length && line.tokens.every(token => token.timingSource === 'user')) ? 'token' : 'line',
    lines,
    versions: normalized.map(({ lang, kind, source, comment, lines }) => ({ lang, kind, source, comment, lines }))
  };
}

function attachReadings(originalLines, romanizationLines) {
  const romanizedBySequence = new Map(romanizationLines.filter(line => Number.isSafeInteger(line.seq)).map(line => [line.seq, line]));
  return originalLines.map((line, lineIndex) => {
    const romanized = Number.isSafeInteger(line.seq) ? romanizedBySequence.get(line.seq) : romanizationLines[lineIndex];
    if (!romanized) return line;
    const readings = romanized.tokens.map(token => token.text);
    if (readings.length === line.tokens.length) {
      return { ...line, tokens: line.tokens.map((token, index) => ({ ...token, reading: readings[index], readingSource: 'user' })) };
    }
    if (line.tokens.length === 1) {
      return { ...line, tokens: [{ ...line.tokens[0], reading: romanized.text, readingSource: 'user' }] };
    }
    return line;
  });
}

function convertRows(rows) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new TypeError('LrcShare lyric rows are invalid.');
  const converted = rows.map(row => {
    if (!row || row.time_ms === null) return null;
    const start = milliseconds(row.time_ms, 'row start');
    const end = row.end_ms === null || row.end_ms === undefined ? null : milliseconds(row.end_ms, 'row end');
    if (end !== null && end <= start) throw new TypeError('LrcShare row timing is invalid.');
    if (typeof row.text !== 'string' || row.text.length > MAX_TEXT) throw new TypeError('LrcShare lyric text is invalid.');
    const parsed = parseRowText(row.text, start, end);
    return { seq: Number.isSafeInteger(row.seq) ? row.seq : null, start, end, text: parsed.text, tokens: parsed.tokens, singer: null };
  }).filter(Boolean).sort((a, b) => a.start - b.start);
  return converted.map((line, index) => {
    const next = converted.slice(index + 1).find(candidate => candidate.start > line.start);
    const end = line.end ?? next?.start ?? line.start + 6;
    if (end <= line.start || end > 36000) throw new TypeError('LrcShare row timing is invalid.');
    let previousEnd = line.start;
    const allTimed = line.tokens.length > 0 && line.tokens.every(token => Number.isFinite(token.start));
    const tokens = line.tokens.map((token, tokenIndex) => {
      const estimatedStart = line.start + (end - line.start) * tokenIndex / line.tokens.length;
      const estimatedEnd = line.start + (end - line.start) * (tokenIndex + 1) / line.tokens.length;
      const tokenStart = Number.isFinite(token.start) ? token.start : estimatedStart;
      const tokenEnd = Number.isFinite(token.end) ? token.end : (allTimed ? end : estimatedEnd);
      if (tokenStart < line.start || tokenEnd > end || tokenEnd <= tokenStart || tokenStart < previousEnd) throw new TypeError('LrcShare word timing is invalid.');
      previousEnd = tokenEnd;
      return { ...token, start: tokenStart, end: tokenEnd, reading: '', readingSource: 'none', timingSource: allTimed ? 'user' : 'estimated', estimatedStart: tokenStart, estimatedEnd: tokenEnd };
    });
    return { ...line, end, tokens };
  });
}

function parseRowText(text, lineStart, lineEnd) {
  const tokens = [];
  let clean = '';
  let cursor = 0;
  const marker = /<(\d+)(?::(\d+))?>/g;
  let pending = null;
  for (const match of text.matchAll(marker)) {
    const chunk = text.slice(cursor, match.index);
    clean += chunk;
    if (chunk.trim()) {
      const start = pending ? lineStart + pending.offset / 1000 : null;
      const end = pending?.length !== null && pending?.length !== undefined ? lineStart + (pending.offset + pending.length) / 1000 : null;
      for (const word of chunk.trim().split(/\s+/u)) tokens.push({ text: word, start, end });
    }
    pending = { offset: Number(match[1]), length: match[2] === undefined ? null : Number(match[2]) };
    if (!Number.isSafeInteger(pending.offset) || (pending.length !== null && !Number.isSafeInteger(pending.length))) throw new TypeError('LrcShare word timing is invalid.');
    if (pending.offset > 36000000 || pending.length !== null && pending.length > 36000000) throw new TypeError('LrcShare word timing is invalid.');
    cursor = match.index + match[0].length;
  }
  const tail = text.slice(cursor);
  clean += tail;
  if (tail.trim()) {
    const start = pending ? lineStart + pending.offset / 1000 : null;
    const end = pending?.length !== null && pending?.length !== undefined ? lineStart + (pending.offset + pending.length) / 1000 : null;
    for (const word of tail.trim().split(/\s+/u)) tokens.push({ text: word, start, end });
  }
  clean = clean.replace(/\s+/gu, ' ').trim();
  if (!tokens.length && clean) tokens.push({ text: clean, start: null, end: null });
  if (!clean || tokens.length > 200) throw new TypeError('LrcShare lyric row is invalid.');
  return { text: clean, tokens };
}

function milliseconds(value, label) {
  if (!Number.isFinite(value) || value < 0 || value > 36000000) throw new TypeError(`LrcShare ${label} timing is invalid.`);
  return value / 1000;
}
function boundedString(value, limit) { return typeof value === 'string' ? value.slice(0, limit) : ''; }
function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

