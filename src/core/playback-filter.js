import { normalizeYouTubeTrackIdentity } from './youtube-track-identity.js';
const explicitMusicTitleMarkers = [
  /\b(?:opening|ending|op|ed)\s*\d*\s*full\b.{1,160}\sby\s+\S/iu,
  /\b(?:music\s+video|official\s+(?:audio|music\s+video)|amv|full\s+song|audio\s+only|lyrics?(?:\s+video)?|karaoke|mv)\b/iu,
  /(?:ミュージックビデオ|歌詞(?:付き|付|字幕)?|カラオケ|(?:arrange\s+)?cover(?:ed|d)?\s+by|公式.{0,8}MV)/u,
  /(?:音乐视频|音樂錄影帶|官方.{0,8}(?:MV|歌词|歌詞)|歌词|歌詞|卡拉OK)/u,
  /(?:뮤직비디오|가사|노래방|공식.{0,8}MV)/u,
  /(?:มิวสิกวิดีโอ|มิวสิควิดีโอ|เนื้อเพลง|คาราโอเกะ)/u
];

function hasExplicitMusicTitle(title) {
  const normalizedTitle = String(title || '').normalize('NFKC');
  return explicitMusicTitleMarkers.some(marker => marker.test(normalizedTitle));
}

export function isPlaybackEligible(playback) {
  if (playback?.sourceId === 'advertisement' || playback?.sourceId?.startsWith('/episode/')) return false;
  if (playback?.source !== 'youtube') return true;
  if (playback.transport === 'windows-media' && playback.musicHint === true) return true;
  const category = String(playback.category || '').trim().toLocaleLowerCase();
  if (Number.isFinite(playback.chapterStart)) return true;
  if (category === 'music' || hasExplicitMusicTitle(playback.title)) return true;
  if (category && !['people & blogs', 'entertainment'].includes(category)) return false;
  // On playlist transitions YouTube can omit the category. Require an exact
  // channel/artist credit and a song-length video before attempting a catalog match.
  if (!playback.artist || playback.duration < 45 || playback.duration > 720) return false;
  const parts = String(playback.title || '').split(/\s+[–—-]\s+/u);
  if (parts.length !== 2) return false;
  const identity = normalizeYouTubeTrackIdentity({ title: playback.title, artist: playback.artist });
  const channel = normalizeYouTubeTrackIdentity({ title: '', artist: playback.artist }).lookupArtist;
  if (identity.lookupArtist !== channel) return false;
  return parts.some(part => part.trim() === identity.lookupTitle) && Boolean(identity.lookupArtist);
}

// A tab reporting paused playback or an ad must never evict another tab's song.
export function playbackAction(current, next, now = Date.now()) {
  const sameTab = current && current.source === next.source &&
    (current.tabId && next.tabId ? current.tabId === next.tabId : current.sourceId === next.sourceId);
  if (!isPlaybackEligible(next)) return sameTab ? 'clear' : 'ignore';
  if (!next.playing && (!sameTab || current.sourceId !== next.sourceId)) return sameTab ? 'clear' : 'ignore';
  if (current?.playing && !sameTab && now - current.receivedAt < 4500 &&
      (current.tabId && next.tabId || current.source !== next.source)) return 'ignore';
  return 'accept';
}
