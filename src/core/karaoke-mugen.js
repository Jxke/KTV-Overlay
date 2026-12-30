const API_ROOT = 'https://kara.moe';
const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_CANDIDATES = 100;
const MAX_ROWS = 3000;
const MAX_TEXT = 300;
const DURATION_TOLERANCE_SECONDS = 5;
const MAX_K_TIMING_ROUNDING_OVERFLOW = 0.1;

export function createKaraokeMugenProvider({ fetch: fetchImpl = globalThis.fetch, baseUrl = API_ROOT, maxResponseBytes = MAX_RESPONSE_BYTES } = {}) {
  async function request(path, query, signal) {
    if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for Karaoke Mugen requests.');
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, value);
    const timeout = AbortSignal.timeout(12000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const response = await fetchImpl(url.toString(), { method: 'GET', signal: requestSignal, headers: { Accept: 'application/json' } });
    const length = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(length) && length > maxResponseBytes) throw new TypeError('Karaoke Mugen response is too large.');
    const body = await readBoundedBody(response, maxResponseBytes);
    if (typeof body !== 'string' || new TextEncoder().encode(body).byteLength > maxResponseBytes) throw new TypeError('Karaoke Mugen response is too large.');
    if (!response.ok) throw new Error(`Karaoke Mugen request failed (HTTP ${response.status}).`);
    try { return JSON.parse(body); } catch { throw new TypeError('Karaoke Mugen returned malformed JSON.'); }
  }

  return {
    async lookup(track, { signal } = {}) {
      const title = bounded(track?.title, 240).trim();
      const artist = bounded(track?.artist, 240).trim();
      const duration = Number(track?.duration);
      if (!title || !artist || !Number.isFinite(duration) || duration <= 0) throw new TypeError('Karaoke Mugen requires a title, artist, and duration.');
      // Search terms are intentionally derived only from the playback title and artist.
      const candidates = await request('/api/karas/search', { filter: `${title} ${artist}`.slice(0, 500), size: '20' }, signal);
      const records = Array.isArray(candidates) ? candidates : candidates?.content || candidates?.items || candidates?.results;
      if (!Array.isArray(records) || records.length > MAX_CANDIDATES) return null;
      const matching = records.find(candidate => {
        if (!candidate || !safeId(candidate.kid ?? candidate.id)) return false;
        if (!sameTitle(title, [...titleValues(candidate.titles), ...(Array.isArray(candidate.titles_aliases) ? candidate.titles_aliases : [])])) return false;
        const candidateDuration = Number(candidate.duration);
        if (!Number.isFinite(candidateDuration) || Math.abs(candidateDuration - duration) > DURATION_TOLERANCE_SECONDS) return false;
        const candidateArtists = performerNames(candidate);
        return compatibleVersion(candidate, title) && performerMatches(candidate, artist);
      });
      if (!matching) return null;
      const kid = matching.kid ?? matching.id;
      const detail = await request(`/api/karas/${encodeURIComponent(kid)}`, {}, signal);
      if (!detail || !sameTitle(title, [...titleValues(detail.titles), ...(Array.isArray(detail.titles_aliases) ? detail.titles_aliases : [])])) return null;
      const detailDuration = Number(detail.duration);
      if (!Number.isFinite(detailDuration) || Math.abs(detailDuration - duration) > DURATION_TOLERANCE_SECONDS) return null;
      const detailArtists = performerNames(detail);
      if (!compatibleVersion(detail, title) || !performerMatches(detail, artist)) return null;
      return convertDetail(detail);
    }
  };
}

function convertDetail(detail) {
  const rows = detail.lyrics ?? detail.lyricRows ?? detail.rows;
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new TypeError('Karaoke Mugen lyric rows are invalid.');
  let allTimed = true;
  const lines = rows.map(row => {
    if (!row || typeof row.text !== 'string' || !row.text.trim() || row.text.length > MAX_TEXT) throw new TypeError('Karaoke Mugen lyric row is invalid.');
    const start = seconds(row.start, 'row start');
    let end = seconds(row.end, 'row end');
    if (end <= start) throw new TypeError('Karaoke Mugen row timing is invalid.');
    const sourceTokens = row.fullText;
    if (!Array.isArray(sourceTokens) || sourceTokens.length > 200) throw new TypeError('Karaoke Mugen fullText tokens are invalid.');
    let cursor = start;
    const tokens = [];
    let leadingSpace = '';
    for (const token of sourceTokens) {
      if (!token || typeof token.text !== 'string' || token.text.length > MAX_TEXT || !Array.isArray(token.tags)) throw new TypeError('Karaoke Mugen fullText token is invalid.');
      const tag = token.tags.find(item => item && Object.hasOwn(item, 'k'));
      if (!tag) {
        if (token.text.trim()) allTimed = false;
        if (token.text.trim()) {
          tokens.push(makeToken(leadingSpace + token.text, null, null));
          leadingSpace = '';
        } else if (tokens.length) tokens.at(-1).text += token.text;
        else leadingSpace += token.text;
        continue;
      }
      const centiseconds = Number(tag.k);
      if (!Number.isSafeInteger(centiseconds) || centiseconds < 0 || centiseconds > 3600000) throw new TypeError('Karaoke Mugen token timing is invalid.');
      const tokenEnd = cursor + centiseconds / 100;
      if (tokenEnd > end + MAX_K_TIMING_ROUNDING_OVERFLOW) throw new TypeError('Karaoke Mugen token timing exceeds its lyric row.');
      if (!token.text.trim()) {
        if (tokens.length) tokens.at(-1).text += token.text;
        else leadingSpace += token.text;
        cursor = tokenEnd;
        continue;
      }
      if (centiseconds === 0) throw new TypeError('Karaoke Mugen token timing is invalid.');
      tokens.push(makeToken(leadingSpace + token.text, cursor, tokenEnd));
      leadingSpace = '';
      cursor = tokenEnd;
    }
    if (!tokens.length) throw new TypeError('Karaoke Mugen lyric row has no timed tokens.');
    if (cursor > end) end = cursor;
    const reading = bounded(row.reading ?? row.romanization ?? row.romanized ?? row.romaji, MAX_TEXT);
    return { start, end, text: row.text, tokens, textJoin: 'source', singer: null, ...(reading ? { reading } : {}) };
  });
  lines.sort((a, b) => a.start - b.start);
  const kid = bounded(detail.kid, 128);
  const authors = artistNames(detail.authors);
  const language = bounded(detail.language ?? detail.langs?.[0]?.name, 40);
  const romanizedOnly = isRomanizedOnly(language, lines);
  const repository = bounded(detail.repository, 160);
  const attribution = [authors.length ? `Karaoke author: ${authors.join(', ')}` : '', repository ? `Repository: ${repository}` : '', 'Karaoke Mugen database: ODbL / CC-BY-SA 4.0'].filter(Boolean).join(' · ');
  return {
    title: titleValues(detail.titles)[0] || '', artist: performerNames(detail).join(', ').slice(0, 240),
    language, romanizedOnly, source: 'karaoke-mugen', sourceUrl: bounded(detail.url ?? detail.sourceUrl ?? detail.source?.url, 1000) || (kid ? `https://kara.moe/kara/${encodeURIComponent(kid)}` : 'https://kara.moe'),
    attribution: bounded(detail.attribution ?? detail.credit ?? detail.source?.attribution, 1000) || attribution,
    catalog: { kid: bounded(detail.kid, 128), titles: boundedTitles(detail.titles), titles_aliases: boundedStringArray(detail.titles_aliases, 50, 240), singers: boundedStringArray(performerNames(detail), 50, 240), duration: seconds(detail.duration, 'duration') },
    timingGranularity: allTimed ? 'token' : 'line', lines
  };
}

function makeToken(text, start, end) {
  if (!text.trim()) throw new TypeError('Karaoke Mugen token text is invalid.');
  return { text, reading: '', start, end, readingSource: 'none', timingSource: start === null ? 'estimated' : 'user', estimatedStart: start, estimatedEnd: end };
}
function artistNames(artists) { return (Array.isArray(artists) ? artists : []).map(artist => typeof artist === 'string' ? artist : artist?.name).filter(name => typeof name === 'string' && name.trim()); }
function performerNames(detail) { return [...new Set([...artistNames(detail.singers), ...artistNames(detail.singergroups)])]; }
function performerMatches(detail, artist) {
  const performers = [...(Array.isArray(detail.singers) ? detail.singers : []), ...(Array.isArray(detail.singergroups) ? detail.singergroups : [])];
  return performers.some(performer => {
    const names = typeof performer === 'string' ? [performer] : [
      performer?.name, ...Object.values(performer?.i18n || {}), ...(Array.isArray(performer?.aliases) ? performer.aliases : [])
    ];
    return names.some(name => typeof name === 'string' && sameName(name, artist));
  });
}
async function readBoundedBody(response, limit) {
  if (!response.body?.getReader) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new TypeError('Karaoke Mugen response is too large.');
      }
      body += decoder.decode(value, { stream: true });
    }
    return body + decoder.decode();
  } finally { reader.releaseLock(); }
}
function compatibleVersion(detail, title) {
  const versions = artistNames(detail.versions);
  return versions.every(version => /^(?:default|original|official)$/iu.test(version.trim()) || normalize(title).includes(normalize(version)));
}
function isRomanizedOnly(language, lines) {
  const lang = language.toLowerCase();
  const text = lines.map(line => line.text).join(' ');
  const native = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  return /^(?:jpn|ja|chi|zho|zh|kor|ko)(?:$|[-_])/u.test(lang) &&
    /\p{Script=Latin}/u.test(text) && !native.test(text);
}
function titleValues(titles) { return titles && typeof titles === 'object' && !Array.isArray(titles) ? Object.values(titles).flatMap(value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).filter(item => typeof item === 'string') : []) : []; }
function boundedTitles(titles) { return Object.fromEntries(Object.entries(titles && typeof titles === 'object' && !Array.isArray(titles) ? titles : {}).filter(([, value]) => typeof value === 'string').slice(0, 20).map(([key, value]) => [bounded(key, 20), bounded(value, 240)])); }
function boundedStringArray(values, count, max) { return (Array.isArray(values) ? values : []).slice(0, count).filter(value => typeof value === 'string').map(value => bounded(value, max)); }
function sameTitle(value, alternatives) { const target = normalize(value); return !!target && alternatives.some(item => normalize(item) === target); }
function sameName(a, b) { return normalize(a) === normalize(b); }
function normalize(value) { return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '').trim(); }
function safeId(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value); }
function bounded(value, max) { return typeof value === 'string' ? value.slice(0, max) : ''; }
function seconds(value, label) { if (!Number.isFinite(value) || value < 0 || value > 36000) throw new TypeError(`Karaoke Mugen ${label} timing is invalid.`); return value; }
