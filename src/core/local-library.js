import { opendir, stat, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseLyricsFile } from './import-formats.js';
import { trackAliases } from './lrclib-match.js';

const MAX_ENTRIES = 5000;
const MAX_FILES = 1000;
const MAX_BYTES = 1_000_000;
const CACHE_MS = 15_000;
const cache = new Map();
const EXTENSIONS = new Set(['.txt', '.ass', '.ssa', '.lrc', '.json']);

export function clearLocalLibraryCache() { cache.clear(); }

// Return null when there is no unambiguous, parseable match. Only regular
// files within the selected directory and its two levels of children are read.
export async function findLocalLyrics(directory, playback, { signal } = {}) {
  checkAbort(signal);
  if (typeof directory !== 'string' || !directory.trim() || !playback) return null;
  const root = path.resolve(directory);
  let entries;
  try {
    const rootStat = await stat(root);
    if (!rootStat.isDirectory()) return null;
    const cached = cache.get(root);
    if (cached && cached.expires > Date.now() && cached.mtime === rootStat.mtimeMs) entries = cached.entries;
    else {
      entries = await buildIndex(root, signal);
      if (!entries) return null;
      if (cache.size >= 4) cache.delete(cache.keys().next().value);
      cache.set(root, { entries, mtime: rootStat.mtimeMs, expires: Date.now() + CACHE_MS });
    }
  } catch (error) {
    checkAbort(signal);
    return null;
  }
  const aliases = trackAliases(playback);
  const id = sourceId(playback);
  const matches = entries.map(entry => ({ entry, score: matchScore(entry, aliases, id, playback) }))
    .filter(item => item.score > 0).sort((a, b) => b.score - a.score);
  // Keep at most one parsed candidate at each timing precision. A second
  // word-timed match cannot be disambiguated by any remaining file.
  for (let index = 0; index < matches.length;) {
    const score = matches[index].score;
    let wordTimed, lineTimed, lineTie = false;
    while (index < matches.length && matches[index].score === score) {
      const { entry } = matches[index++];
      checkAbort(signal);
      try {
        const info = await stat(entry.file);
        if (!info.isFile() || info.size > MAX_BYTES || info.mtimeMs !== entry.mtime) continue;
        const content = await readFile(entry.file, { encoding: 'utf8', signal });
        const lyrics = parseLyricsFile(entry.file, content.replace(/^\uFEFF/u, ''));
        if (!lyrics.lines?.length || !lyrics.lines.some(line => line.text?.trim() && Number.isFinite(line.start))) continue;
        if (lyrics.timingGranularity === 'token') {
          if (wordTimed) return null;
          wordTimed = lyrics;
        } else if (lineTimed) lineTie = true;
        else lineTimed = lyrics;
      } catch (error) { checkAbort(signal); }
    }
    if (!wordTimed && lineTie) return null;
    const lyrics = wordTimed || lineTimed;
    if (lyrics) return { ...lyrics, title: lyrics.title || playback.lookupTitle || playback.title || '',
      artist: lyrics.artist || playback.lookupArtist || playback.artist || '', libraryFormat: lyrics.source, source: 'local-library' };
  }
  return null;
}

async function buildIndex(root, signal) {
  const entries = [];
  let count = 0;
  async function visit(directory, depth) {
    checkAbort(signal);
    // Bound the scan before enumerating an entire oversized directory.
    for await (const child of await opendir(directory)) {
      if (++count > MAX_ENTRIES) return false;
      checkAbort(signal);
      const file = path.join(directory, child.name);
      if (child.isDirectory() && depth < 2) {
        if (!await visit(file, depth + 1)) return false;
      } else if (child.isFile() && EXTENSIONS.has(path.extname(child.name).toLowerCase())) {
        if (entries.length >= MAX_FILES) return false;
        const info = await stat(file);
        if (info.size > MAX_BYTES) continue;
        const handle = await open(file, 'r');
        let header;
        try {
          const buffer = Buffer.alloc(Math.min(16384, info.size));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          header = buffer.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/u, '');
        } finally { await handle.close(); }
        const ext = path.extname(child.name).toLowerCase();
        const title = header.match(ext === '.txt' ? /^#TITLE\s*:\s*(.+)$/im : ext === '.lrc' ? /^\[ti\s*:\s*(.*?)\]/im : /^Title\s*:\s*(.+)$/im)?.[1] || '';
        const artist = header.match(ext === '.txt' ? /^#ARTIST\s*:\s*(.+)$/im : /^\[ar\s*:\s*(.*?)\]/im)?.[1] || '';
        entries.push({ file, stem: path.basename(child.name, path.extname(child.name)), title: title.trim(), artist: artist.trim(), mtime: info.mtimeMs });
      }
    }
    return true;
  }
  return await visit(root, 0) ? entries : null;
}

function matchScore(entry, aliases, id, playback) {
  const stem = entry.stem.trim();
  // IDs must occupy the whole basename or an explicit bracketed suffix.
  const bracket = stem.match(/[\[{(]([A-Za-z0-9_-]{11,22})[\]})]$/u)?.[1];
  if (id && (stem === id || bracket === id)) return 100;
  if (bracket && bracket !== id) return 0;
  // A filename explicitly marked as another recording must not override
  // incomplete metadata for the studio version.
  const version = /\b(live|remix|instrumental|karaoke|cover|acoustic|edit|extended|slowed|sped)\b/giu;
  const titleVersions = new Set([...String(playback.lookupTitle || playback.title || '').matchAll(version)].map(match => match[1].toLowerCase()));
  if ([...stem.matchAll(version)].some(match => !titleVersions.has(match[1].toLowerCase()))) return 0;
  const title = normalize(entry.title);
  const artist = normalize(entry.artist);
  if (title && artist) return aliases.titles.includes(title) && aliases.artists.includes(artist) ? 30 : 0;
  const cleanStem = stem.replace(/^\d{1,3}\s*[.、]\s*/u, '');
  const parts = cleanStem.split(/\s+[–—-]\s+/u);
  if (parts.length !== 2) return 0;
  const [a, b] = parts.map(normalize);
  const direct = aliases.artists.includes(a) && aliases.titles.includes(b);
  const reverse = aliases.titles.includes(a) && aliases.artists.includes(b);
  if (!direct && !reverse) return 0;
  if (title && !aliases.titles.includes(title) || artist && !aliases.artists.includes(artist)) return 0;
  return title || artist ? 25 : 20;
}

function sourceId(playback) {
  const raw = String(playback.sourceId || '');
  if (playback.source === 'youtube') {
    if (Number.isFinite(playback.chapterStart)) return raw + '@' + playback.chapterStart;
    const id = raw.match(/^(?:youtube:)?([\w-]{11})$/u)?.[1] || raw.match(/[?&]v=([\w-]{11})(?:&|$)/u)?.[1];
    return id || '';
  }
  if (playback.source === 'spotify') return raw.match(/^(?:spotify:track:)?([A-Za-z0-9]{22})$/u)?.[1] || raw.match(/\/track\/([A-Za-z0-9]{22})(?:\?|$)/u)?.[1] || '';
  return '';
}

function normalize(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');
}
function checkAbort(signal) { if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError'); }
