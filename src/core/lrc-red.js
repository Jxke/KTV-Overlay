import { parseLyricsfile } from './lyricsfile.js';

const API_ROOT = 'https://lrc.red';
const DEFAULT_PROJECT_URL = 'https://github.com/Jxke/jxke.co-apps/tree/main/apps/ktv-overlay';
const DEFAULT_USER_AGENT = 'KTV Overlay/0.5.1';
const DEFAULT_MAX_RESPONSE_BYTES = 2_000_000;
const MAX_HITS = 200;
const MAX_DETAILS_TO_CHECK = 5;
const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

export function createLrcRedProvider({
  fetch: fetchImpl = globalThis.fetch,
  baseUrl = API_ROOT,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  userAgent = DEFAULT_USER_AGENT,
  projectUrl = DEFAULT_PROJECT_URL,
  contactEmail = '',
  contact = contactEmail
} = {}) {
  const root = new URL(baseUrl);
  if (root.protocol !== 'https:' && root.hostname !== 'localhost' && root.hostname !== '127.0.0.1') {
    throw new TypeError('lrc.red API URL must use HTTPS.');
  }
  const ua = buildUserAgent(userAgent, projectUrl, contact);

  async function requestText(url, signal) {
    if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable for lrc.red requests.');
    const response = await fetchImpl(url.toString(), {
      method: 'GET',
      signal,
      headers: { Accept: 'application/json, application/yaml, text/yaml, text/plain', 'User-Agent': ua }
    });
    const length = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(length) && length > maxResponseBytes) throw new TypeError('lrc.red response is too large.');
    const text = await response.text();
    if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > maxResponseBytes) {
      throw new TypeError('lrc.red response is too large.');
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`lrc.red request failed (HTTP ${response.status}).`);
    return text;
  }

  async function requestJson(url, signal) {
    const text = await requestText(url, signal);
    if (text === null) return null;
    try { return JSON.parse(text); }
    catch { throw new TypeError('lrc.red returned malformed JSON.'); }
  }

  async function lookup(track, { signal } = {}) {
    const title = clean(track?.lookupTitle || track?.title);
    const artist = clean(track?.lookupArtist || track?.artist);
    const duration = Number(track?.duration);
    const hasDuration = Number.isFinite(duration) && duration > 0;
    const suppliedIsrc = String(track?.isrc || '').trim().toUpperCase();
    if (!title || !artist) return null;
    if (suppliedIsrc && !ISRC_PATTERN.test(suppliedIsrc)) return null;

    let candidates;
    if (suppliedIsrc) {
      candidates = [{ isrc: suppliedIsrc }];
    } else {
      const searchUrl = new URL('/search.json', root);
      searchUrl.searchParams.set('q', `${title} ${artist}`.slice(0, 500));
      const searchResult = await requestJson(searchUrl, signal);
      const hits = searchResult?.hits;
      if (!Array.isArray(hits) || hits.length > MAX_HITS) return null;
      candidates = hits
        .filter(hit => hitMatchesTrack(hit, title, artist, duration, hasDuration))
        .map(hit => ({ isrc: String(hit.isrc || '').trim().toUpperCase(), difference: durationDifference(hit.duration, duration, hasDuration) }))
        .filter(hit => ISRC_PATTERN.test(hit.isrc))
        .sort((a, b) => a.difference - b.difference)
        .slice(0, MAX_DETAILS_TO_CHECK);
    }
    if (!candidates.length) return null;

    // Keep requests sequential: the search result is small, while a track lookup
    // and its YAML file can be reused by HTTP caches and the app's song cache.
    for (const candidate of candidates) {
      const detailUrl = new URL(`/s/${encodeURIComponent(candidate.isrc)}.json`, root);
      const detail = await requestJson(detailUrl, signal);
      if (!detail || !detailMatchesTrack(detail, title, artist, duration, hasDuration, suppliedIsrc)) continue;

      const lyricsUrl = getLyricsfileUrl(detail, candidate.isrc, root);
      if (!lyricsUrl) throw new TypeError('lrc.red returned an unsafe Lyricsfile URL.');
      const document = await requestText(lyricsUrl, signal);
      if (document === null || !document.trim()) continue;

      const lyrics = parseLyricsfile(document);
      if (!detailMatchesTrack({
        title: lyrics.title || detail.title,
        artist: lyrics.artist || detail.artist,
        duration: lyrics.duration || detail.duration
      }, title, artist, duration, hasDuration, suppliedIsrc)) continue;

      const page = safePage(detail.page, candidate.isrc, root);
      return {
        ...lyrics,
        title: lyrics.title || detail.title,
        artist: lyrics.artist || detail.artist,
        album: lyrics.album || detail.album || '',
        language: lyrics.language || detail.language || '',
        duration: lyrics.duration || Number(detail.duration) || null,
        source: 'lrc-red',
        sourceUrl: page,
        attribution: 'Timed lyrics provided by lrc.red. Please credit and link to lrc.red when showing this data.',
        catalog: {
          isrc: candidate.isrc,
          title: clean(detail.title),
          artist: clean(detail.artist),
          album: clean(detail.album),
          duration: Number(detail.duration) || null
        }
      };
    }
    return null;
  }

  return { lookup, attribution: 'Lyrics and timing data by lrc.red' };
}

function buildUserAgent(name, projectUrl, contact) {
  const app = clean(name);
  const project = clean(projectUrl);
  const email = clean(contact);
  if (!app) throw new TypeError('lrc.red requires a descriptive application User-Agent.');
  if (!/^https:\/\//i.test(project)) throw new TypeError('lrc.red User-Agent requires the project URL.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new TypeError('lrc.red requires a contact email in the User-Agent.');
  }
  return `${app} (${project}; contact: ${email})`;
}

function getLyricsfileUrl(detail, isrc, root) {
  const value = detail.files?.lyricsfile;
  const url = new URL(typeof value === 'string' && value ? value : `/s/${encodeURIComponent(isrc)}.lyricsfile.yaml`, root);
  if (url.origin !== root.origin || !url.pathname.startsWith('/s/')) return null;
  return url;
}

function safePage(value, isrc, root) {
  const fallback = new URL(`/s/${encodeURIComponent(isrc)}`, root).toString();
  if (typeof value !== 'string') return fallback;
  try {
    const url = new URL(value, root);
    return url.origin === root.origin && url.pathname.startsWith('/s/') ? url.toString() : fallback;
  } catch { return fallback; }
}

function detailMatchesTrack(record, title, artist, duration, hasDuration, allowIsrcOnly) {
  const actualTitle = normalize(record?.title || record?.track_name);
  const actualArtist = normalize(record?.artist || record?.artist_name);
  if (allowIsrcOnly && !actualTitle && !actualArtist) return true;
  if (!actualTitle || actualTitle !== normalize(title) || !actualArtist || actualArtist !== normalize(artist)) return false;
  return durationMatches(record?.duration, duration, hasDuration);
}

function hitMatchesTrack(hit, title, artist, duration, hasDuration) {
  if (!hit || !ISRC_PATTERN.test(String(hit.isrc || '').trim().toUpperCase())) return false;
  return normalize(hit.title) === normalize(title) && normalize(hit.artist) === normalize(artist) && durationMatches(hit.duration, duration, hasDuration);
}

function durationMatches(recordDuration, duration, hasDuration) {
  if (!hasDuration) return true;
  const candidate = Number(recordDuration);
  if (!Number.isFinite(candidate) || candidate <= 0) return false;
  return Math.abs(candidate - duration) <= durationTolerance(duration);
}

function durationDifference(recordDuration, duration, hasDuration) {
  return hasDuration ? Math.abs(Number(recordDuration) - duration) : 0;
}

function durationTolerance(duration) {
  return Math.min(20, Math.max(5, duration * 0.05));
}

function clean(value) { return typeof value === 'string' ? value.trim() : ''; }
function normalize(value) { return clean(value).normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ''); }
