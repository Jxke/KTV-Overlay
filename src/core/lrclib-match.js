import traditional from '@pinyin-pro/data/traditional';
import { matchesOriginalScript } from './caption-language.js';
import { parseLyricsfile } from './lyricsfile.js';

export function simplified(value) {
  return Array.from(value, char => traditional[char] || char).join('');
}

const SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const VERSION = /\b(?:live|remix|instrumental|karaoke|cover|acoustic|edit|version|ver|solo|sped|slowed|reverb|extended)\b|(?:カバー|ライブ|インスト|歌ってみた)/iu;
const PROMO = /\b(?:official\s+)?(?:music\s+)?(?:video|audio|full\s+song|lyrics?\s*video|mv|visuali[sz]er)\b/iu;

function bilingualTitleParts(title) {
  const parts = title.split(/\s+[–—-]\s+/u);
  return parts.length === 2 && SCRIPT.test(parts[0]) !== SCRIPT.test(parts[1]) &&
    parts.every(part => !VERSION.test(part)) ? parts : [];
}

export function trackAliases(track) {
  const title = String(track.lookupTitle || track.title || '').normalize('NFKC').trim();
  const artist = String(track.lookupArtist || track.artist || '').normalize('NFKC').trim();
  const titles = new Set([title, ...bilingualTitleParts(title)]);
  for (const match of title.matchAll(/[（(]([^）)]+)[）)]/gu)) {
    if (!VERSION.test(match[1]) && !PROMO.test(match[1])) {
      titles.add(match[1]);
      titles.add(title.replace(match[0], ' ').trim());
    }
  }
  // Quoted song names are reliable when surrounded by a video credit.
  if (PROMO.test(title)) {
    const quoted = title.match(/[『「](.{1,160}?)[』」]/u);
    if (quoted && !VERSION.test(quoted[1])) titles.add(quoted[1]);
  }
  const artists = new Set([artist, ...artist.split(/\s*(?:[|/,，、×•]|\s+feat\.?\s+|\s+ft\.?\s+)\s*/iu)]);
  // Bilingual credits often put a Latin transliteration next to a native name.
  for (const match of artist.matchAll(/[\p{Script=Latin}][\p{Script=Latin}\p{M} .'-]*|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu)) {
    if (SCRIPT.test(artist) && /\p{Script=Latin}/u.test(artist)) artists.add(match[0].trim());
  }
  const variants = values => [...new Set([...values].flatMap(name => [normalize(name), simplified(normalize(name))]))].filter(Boolean);
  return { titles: variants(titles), artists: variants(artists) };
}

export function selectConfidentRecord(records, track) {
  if (!Array.isArray(records)) return null;
  const aliases = trackAliases(track);
  const duration = Number(track.duration);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const originalTitle = normalize(track.lookupTitle || track.title);
  const originalArtist = normalize(track.lookupArtist || track.artist);
  let best = null;
  let bestScore = -Infinity;
  for (const record of records) {
    const rawTitle = String(record?.trackName || record?.name || '').normalize('NFKC');
    // Catalog entries occasionally include a numbered track prefix.
    const title = normalize(rawTitle);
    const unnumbered = normalize(rawTitle.replace(/^\s*\d{1,3}\s*[-.、]\s*/u, ''));
    const artist = normalize(record?.artistName);
    const recordDuration = Number(record?.duration);
    const distance = Math.abs(recordDuration - duration);
    const titleParts = bilingualTitleParts(rawTitle).map(normalize);
    if (!title || !artist || !Number.isFinite(recordDuration) || recordDuration <= 0 ||
        !aliases.titles.some(alias => alias === title || alias === unnumbered || titleParts.includes(alias)) ||
        !matchesArtist(record?.artistName, aliases.artists) || !hasTimedLyricsRecord(record)) continue;
    const artistIsNativeCredit = aliases.artists.some(alias => SCRIPT.test(alias) && artist.includes(alias));
    const tolerance = artistIsNativeCredit ? Math.max(5, duration * 0.05) : 5;
    if (distance > tolerance) continue;
    // Prefer the closest recording, then explicit script and native word timing.
    const language = String(track.language || '').toLowerCase().split(/[-_]/u)[0];
    const lyricText = String(record.syncedLyrics || record.lyricsfile || '');
    if (!matchesOriginalScript(lyricText, language)) continue;
    const languageMatch = language === 'ja' ? /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(lyricText)
      : language === 'zh' ? /\p{Script=Han}/u.test(lyricText) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(lyricText)
      : language === 'ko' ? /\p{Script=Hangul}/u.test(lyricText)
      : language === 'en' ? /[a-z]{3}/iu.test(lyricText) && !SCRIPT.test(lyricText) : false;
    const score = -distance + (languageMatch ? 2 : 0) + (title === originalTitle ? 0.25 : 0) +
      (artist === originalArtist ? 0.2 : 0) +
      (SCRIPT.test(rawTitle) && SCRIPT.test(String(track.lookupTitle || track.title)) ? 0.1 : 0) +
      (record.hasWordSync === true ? 0.05 : 0);
    if (score > bestScore) { best = record; bestScore = score; }
  }
  return best;
}

function matchesArtist(value, aliases) {
  const raw = String(value || '').normalize('NFKC');
  const names = [raw, ...raw.split(/\s*(?:[|/,，、×•]|\s+feat\.?\s+|\s+ft\.?\s+)\s*/iu)];
  for (const match of raw.matchAll(/[（(](?:CV\s*[:：]\s*)?([^）)]+)[）)]/giu)) names.push(match[1]);
  return names.some(name => aliases.includes(normalize(name)));
}

export function selectDirectRecord(record, track) {
  return selectConfidentRecord(record ? [record] : [], track);
}

export function hasTimedLyricsRecord(record) {
  if (hasUsableLyricText(record?.syncedLyrics) && /^\s*\[\d{2}:\d{2}(?:\.\d{1,3})?\]/m.test(record.syncedLyrics)) return true;
  if (record?.hasWordSync !== true || typeof record.lyricsfile !== 'string' || !record.lyricsfile.trim()) return false;
  try {
    const lyrics = parseLyricsfile(record.lyricsfile);
    return lyrics.lines.length > 0 && !isPlaceholderOnly(lyrics.lines.map(line => line.text).join(' '));
  } catch { return false; }
}

export function searchTerms(track) {
  const title = String(track.lookupTitle || track.title || '').trim();
  const artist = String(track.lookupArtist || track.artist || '').trim();
  const titles = new Set([title, ...bilingualTitleParts(title)]);
  const quoted = PROMO.test(title) && title.match(/[『「](.{1,160}?)[』」]/u);
  if (quoted && !VERSION.test(quoted[1])) titles.add(quoted[1]);
  for (const match of title.matchAll(/[（(]([^）)]+)[）)]/gu)) {
    if (!VERSION.test(match[1]) && !PROMO.test(match[1])) {
      titles.add(match[1]);
      titles.add(title.replace(match[0], ' ').trim());
    }
  }
  const artists = [...new Set([artist, ...artist.split(/\s*(?:[|/,，、×•]|\s+feat\.?\s+|\s+ft\.?\s+)\s*/iu)])].filter(Boolean);
  return [...titles].filter(Boolean).map(title => ({ title, artists }));
}

function normalize(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '').trim();
}

export function hasUsableLyricText(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const text = value.replace(/^\s*\[\d{2}:\d{2}(?:\.\d{1,3})?\]\s*/gm, ' ').replace(/<\d{2}:\d{2}(?:\.\d{1,3})?>/g, ' ').replace(/\s+/gu, ' ').trim();
  return !!text && !isPlaceholderOnly(text);
}

function isPlaceholderOnly(value) {
  const text = String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, ' ').trim();
  return /^(?:probe|test|testing|placeholder|no lyrics|no synced lyrics|lyrics unavailable|instrumental)$/u.test(text);
}
