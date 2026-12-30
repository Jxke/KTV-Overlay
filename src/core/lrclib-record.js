import { parseLrc } from './lyrics.js';
import { parseLyricsfile } from './lyricsfile.js';

export function parseLrclibRecord(record, playback = {}) {
  if (!record) return null;
  let lyrics = null;
  if (record.hasWordSync === true && typeof record.lyricsfile === 'string') {
    try { lyrics = parseLyricsfile(record.lyricsfile); } catch { /* Invalid experimental Lyricsfile falls back to LRC. */ }
  }
  if (!lyrics?.lines?.length && typeof record.syncedLyrics === 'string' && record.syncedLyrics.trim()) {
    try { lyrics = parseLrc(record.syncedLyrics); } catch { return null; }
  }
  if (!lyrics?.lines?.length) return null;
  lyrics.title = String(playback.title || record.trackName || record.name || '');
  lyrics.artist = String(playback.artist || record.artistName || '');
  lyrics.recordingId = String(record.id ?? playback.sourceId ?? '');
  lyrics.sourceUrl = Number.isSafeInteger(record.id) ? `https://lrclib.net/api/get/${record.id}` : 'https://lrclib.net';
  lyrics.attribution = 'Timed lyrics from LRCLIB';
  lyrics.timingProvenance = lyrics.timingGranularity === 'token'
    ? 'LRCLIB Lyricsfile word timestamps'
    : 'LRCLIB synced line timestamps; word progress estimated';
  return lyrics;
}
