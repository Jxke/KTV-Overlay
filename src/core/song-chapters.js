import { applyChapter } from './clock.js';

// Saved chapter sheets use the same timebase as YouTube. This also supports
// older paired browsers that only report the video ID and current time.
export function resolveVideoSong(playback, sheets) {
  if (playback.source !== 'youtube') return playback;
  const sheet = sheets?.[playback.sourceId];
  if (!Array.isArray(sheet?.songs) || sheet.songs.length > 300) return playback;
  if (Number.isFinite(playback.chapterStart)) {
    const saved = sheet.songs.find(row => Array.isArray(row) && row[0] === playback.chapterStart && row[1] === playback.artist);
    if (saved && (saved[2] === playback.title || saved[3] === playback.title)) return withCorrection(playback,saved);
    return playback;
  }
  if (!Number.isFinite(sheet.duration) || Math.abs(sheet.duration-playback.duration)>2) return playback;
  const i = sheet.songs.findLastIndex(row=>Array.isArray(row) && row[0] <= playback.position);
  if (i<0) return playback;
  const [start,artist,title] = sheet.songs[i];
  const end = sheet.songs[i+1]?.[0] ?? playback.duration;
  try { return withCorrection(applyChapter(playback,{start,end,artist,title}),sheet.songs[i]); }
  catch { return playback; }
}

function withCorrection(playback, row) {
  const title = typeof row[3] === 'string' && row[3].length <= 160 ? row[3] : '';
  const offset = row[4];
  if (!title && !Number.isFinite(offset)) return playback;
  return { ...playback, ...(title ? { title, lookupTitle:title } : {}),
    ...(Number.isFinite(offset) && Math.abs(offset) <= 90 ? { chapterOffset:offset } : {}) };
}
