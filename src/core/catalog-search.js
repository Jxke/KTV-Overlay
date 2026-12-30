import { searchTerms, selectConfidentRecord, simplified } from './lrclib-match.js';
import { parseLrclibRecord } from './lrclib-record.js';
import { readCatalogResponse } from './catalog-response.js';

export class LookupRequestError extends Error {
  constructor(status, message) { super(message); this.name = 'LookupRequestError'; this.status = status; }
}

async function requestCatalog(url, signal) {
  const headers = { 'User-Agent': 'KTV Overlay/0.5.2' };
  return fetch(url, { signal, headers });
}

// Keep query spelling intact. Normalization for comparison destroys word boundaries.
export async function lookupLrclib(playback, { signal, request = requestCatalog, onAlternate } = {}) {
  const terms = searchTerms(playback);
  const queries = [];
  const add = (title, artist) => {
    if (title && artist && !queries.some(q => q.title === title && q.artist === artist)) queries.push({ title, artist });
  };
  for (const term of terms) add(term.title, term.artists[0]);
  for (const term of terms) {
    for (const artist of term.artists.slice(1)) add(term.title, artist);
    const bilingual = term.artists[0]?.match(/^(?:[\p{Script=Han}\p{Script=Hangul}]+\s+)([a-z][a-z .'-]+)$/iu);
    if (bilingual) add(term.title, bilingual[1]);
  }
  for (const { title, artist } of [...queries]) {
    if (!/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title + artist)) add(simplified(title), simplified(artist));
  }
  const found = [];
  for (const { title, artist } of queries.slice(0, 5)) {
    signal?.throwIfAborted();
    const url = new URL('https://lrclib.net/api/search');
    url.searchParams.set('track_name', title);
    url.searchParams.set('artist_name', artist);
    const response = await request(url, signal);
    const text = await readCatalogResponse(response, 4_000_000, 'Catalog');
    if (response.status === 404) continue;
    if (!response.ok) throw new LookupRequestError(response.status, 'LRCLIB search was unavailable.');
    const records = JSON.parse(text);
    if (!Array.isArray(records)) throw new Error('Unexpected LRCLIB search result.');
    found.push(...records.slice(0, 50));
    const match = selectConfidentRecord(found, playback);
    if (match) {
      const lyrics = parseLrclibRecord(match, playback);
      if (lyrics) return lyrics;
    }
  }
  if (onAlternate) {
    // A different recording may supply text, but its clock is unusable until confirmed by captions.
    const alternate = found.filter(record => Math.abs(record.duration - playback.duration) < 90 &&
      selectConfidentRecord([record], { ...playback, duration: record.duration }))
      .sort((a,b) => Math.abs(a.duration - playback.duration) - Math.abs(b.duration - playback.duration))[0];
    if (alternate) {
      const lyrics = parseLrclibRecord(alternate, playback);
      if (lyrics) onAlternate({ ...lyrics, catalogDuration: Number(alternate.duration) });
    }
  }
  return null;
}
