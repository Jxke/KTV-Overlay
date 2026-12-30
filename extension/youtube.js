(() => {
  const { send, canPoll, originalTrackCue, visibleObserver, translated } = KtvWebPlayback;
  let observe = visibleObserver(), activeId = '', lastSent = 0, lastPosition = 0;
  let enabled = false, ready = false, lastSignature = '', navigationAt = 0, previousTitle = '', playerMetadata = null;
  let chapters = [], chapterKey = '', scanAgain = 0;
  let needsCaptions = false, nativeCue = null, nextCue = null, nativeRequestedAt = 0, lastTickAt = 0;
  document.addEventListener('ktv-youtube-metadata', event => {
    try {
      const value = JSON.parse(event.detail);
      const id = new URL(location.href).searchParams.get('v');
      if (!value || value.id !== id || typeof value.title !== 'string' || typeof value.artist !== 'string') return;
      const text = (input, max) => typeof input === 'string' ? input.slice(0, max) : '';
      const lang = input => typeof input === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(input) ? input.slice(0, 24) : '';
      playerMetadata = { id, title: text(value.title, 240), artist: text(value.artist, 240),
        category: text(value.category, 40), language: lang(value.language), chapterText: text(value.chapterText, 12000),
        captionLanguage: lang(value.captionLanguage), captionTranslated: value.captionTranslated === true };
    } catch {}
  });
  document.addEventListener('ktv-youtube-native-cue', event => {
    try {
      const value = JSON.parse(event.detail);
      const id = new URL(location.href).searchParams.get('v');
      if (!needsCaptions || !enabled || value.id !== id) return;
      const cue = value.cue;
      const next = value.next;
      nextCue = next && typeof next.text === 'string' && Number.isFinite(next.start) && Number.isFinite(next.end) &&
        next.start >= 0 && next.end > next.start && next.end - next.start <= 60
        ? { id, text: next.text.slice(0,300), start: next.start, end: next.end, method: 'text-track',
          trackId: String(next.trackId || '').slice(0,80), language: String(next.language || '').slice(0,24) } : null;
      nativeCue = cue && typeof cue.text === 'string' && Number.isFinite(cue.start) &&
        Number.isFinite(cue.end) && cue.start >= 0 && cue.end > cue.start && cue.end - cue.start <= 60
        ? { id, text: cue.text.slice(0, 300), start: cue.start, end: cue.end, method: 'text-track',
          trackId: String(cue.trackId || '').slice(0, 80), language: String(cue.language || '').slice(0, 24) } : null;
      if (nativeCue && Array.isArray(cue.words) && cue.words.length <= 48 && cue.words.every(word =>
        typeof word.text === 'string' && word.text.length <= 300 && Number.isFinite(word.start) && Number.isFinite(word.end) &&
        word.start >= nativeCue.start && word.end <= nativeCue.end && word.end > word.start)) {
        nativeCue.words = cue.words.map(word => ({ text: word.text, start: word.start, end: word.end }));
      }
    } catch {}
  });
  document.dispatchEvent(new CustomEvent('ktv-youtube-metadata-request'));
  chrome.storage.local.get({ captionFallback: true }, value => {
    enabled = value.captionFallback !== false; ready = true;
  });
  function tick() {
    if (!ready || !canPoll() || location.pathname !== '/watch') return;
    const id = new URL(location.href).searchParams.get('v') || '';
    if (!id) return;
    const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
    if (!video) return;
    const position = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const tickAt = Date.now();
    if (video.paused && id === activeId && position === lastPosition && tickAt - lastTickAt < 1000) return;
    lastTickAt = tickAt;
    if (id !== activeId || position < lastPosition - 1 || position > lastPosition + 5) {
      if (id !== activeId) { chapters = []; chapterKey = ''; scanAgain = 0; navigationAt = Date.now(); needsCaptions = false; nativeCue = null; nextCue = null; nativeRequestedAt = 0; }
      observe = visibleObserver(); activeId = id; lastSignature = ''; lastSent = 0;
    }
    lastPosition = position;
    const verified = playerMetadata?.id === id ? playerMetadata : null;
    const ad = Boolean(document.querySelector('ytd-player.ad-showing, .html5-video-player.ad-showing'));
    const metadataId = document.querySelector('meta[itemprop="videoId"]')?.getAttribute('content') || '';
    const watchId = document.querySelector('ytd-watch-flexy')?.getAttribute('video-id') || '';
    const visibleTitle = document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() || '';
    const artist = verified?.artist || document.querySelector('#owner #channel-name a')?.textContent?.trim() || document.querySelector('ytd-channel-name a')?.textContent?.trim() || '';
    const elapsed = Date.now() - navigationAt;
    // Let the watch page settle briefly. Metadata can remain stale indefinitely on SPA navigation.
    if (!ad && !verified?.title && elapsed < 1500 && ((watchId && watchId !== id) ||
      (metadataId && metadataId !== id) || (previousTitle && visibleTitle === previousTitle))) return;
    if (!ad && !verified?.title && !visibleTitle && metadataId && metadataId !== id) return;
    const title = verified?.title || KtvYouTubeCategory.readVideoTitle(document, visibleTitle, id) || document.title.replace(/ - YouTube$/, '').trim();
    if (!ad && title) previousTitle = title;
    const categoryStale = (metadataId && metadataId !== id) || (watchId && watchId !== id) || (!metadataId && !watchId && elapsed < 1500);
    const rawCategory = verified?.category || (categoryStale ? '' : KtvYouTubeCategory.readCategory(document));
    const playback = {
      title: ad ? 'Advertisement' : title.slice(0, 240), artist: ad ? 'YouTube' : artist.slice(0, 240), album: '',
      duration: ad ? 0 : Number.isFinite(video.duration) ? video.duration : 0,
      position: ad ? 0 : position, playing: !ad && !video.paused && !video.ended,
      rate: Number.isFinite(video.playbackRate) && video.playbackRate >= 0.25 && video.playbackRate <= 4 ? video.playbackRate : 1,
      source: 'youtube', sourceId: ad ? 'advertisement' : id, category: rawCategory.slice(0, 40),
      ...(verified?.language ? { language: verified.language } : {}), caption: null
    };
    if (!ad && playback.duration >= 90) {
      if (tickAt >= scanAgain) {
        scanAgain = tickAt + (chapters.length ? 15000 : 3000);
        let description = verified?.chapterText;
        if (!description && watchId === id && elapsed >= 1500) {
          description = document.querySelector('#description-inline-expander #expanded yt-attributed-string')?.textContent?.slice(0,12000);
        }
        if (description && description !== chapterKey) {
          chapterKey = description;
          chapters = KtvYouTubeCategory.songChapters(description);
        }
      }
      const chapter = KtvYouTubeCategory.currentSong(chapters, position, playback.duration);
      if (chapter) playback.chapter = chapter;
    }
    if (!ad && enabled) {
      if (nextCue?.id === id && position < nextCue.start && nextCue.start - position <= 12) {
        const { id: _id, ...preview } = nextCue;
        playback.nextCaption = preview;
      }
      if (nativeCue?.id === id && nativeCue.start <= position && nativeCue.end > position) {
        const { id: _id, ...cue } = nativeCue; playback.caption = cue;
      } else {
        playback.caption = originalTrackCue(video);
        if (playback.caption && verified?.captionTranslated && playback.caption.language === verified.captionLanguage) playback.caption = null;
      }
      if (!playback.caption && !verified?.captionTranslated && !Array.from(video.textTracks || []).some(track => track.mode === 'showing' && translated(track))) {
        const nodes = document.querySelectorAll('.ytp-caption-segment');
        playback.caption = observe(Array.from(nodes, node => node.textContent || '').join(' '), position);
        if (playback.caption && verified?.captionLanguage) playback.caption.language = verified.captionLanguage;
      }
    }
    if (!ad && (!title || !artist || playback.duration <= 0)) return;
    const signature = JSON.stringify([playback.sourceId, playback.title, playback.artist, playback.category, playback.chapter?.start,
      playback.playing, playback.rate, playback.language, playback.caption?.text, playback.caption?.start, playback.caption?.ended, playback.nextCaption?.start]);
    const now = Date.now();
    if (!ad && enabled && needsCaptions && verified && now - nativeRequestedAt >= 5000) {
      nativeRequestedAt = now;
      document.dispatchEvent(new CustomEvent('ktv-youtube-native-request', { detail: id }));
    }
    if (signature !== lastSignature || now - lastSent >= 1000) {
      send(playback, response => {
        if (activeId !== id || new URL(location.href).searchParams.get('v') !== id) return;
        needsCaptions = response?.ok === true && response.needsCaptions === true;
        if (!needsCaptions) { nativeCue = null; nextCue = null; document.dispatchEvent(new CustomEvent('ktv-youtube-native-stop')); }
      }); lastSignature = signature; lastSent = now;
    }
  }
  setInterval(tick, 250);
})();










