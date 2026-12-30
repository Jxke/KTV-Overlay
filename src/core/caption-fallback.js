export function isLive(lyrics) {
  return ['live-youtube-captions', 'live-spotify-lyrics'].includes(lyrics?.source);
}

export function canUseLiveCaptionFallback(lyrics, lookupStatus = null) {
  return lookupStatus?.state !== 'loading' && (!lyrics || isLive(lyrics));
}

export function shouldRequestLiveCaptions(playback, { sameSource, cached, currentLyrics, now = Date.now() }) {
  if (playback.sourceId === 'advertisement') return false;
  if (cached?.value && cached.expiresAt > now && cached.value.source !== 'youtube-captions') return false;
  return !sameSource || canUseLiveCaptionFallback(currentLyrics) || currentLyrics?.source === 'youtube-captions' || cached?.value?.source === 'youtube-captions';
}
