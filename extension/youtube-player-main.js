(() => {
  const eventName = 'ktv-youtube-metadata';
  let descriptionId = '', description = '', chapterText = '';
  function timestamps(details) {
    const value = String(details.shortDescription || '').slice(0,12000);
    if (value !== description || details.videoId !== descriptionId) {
      descriptionId = details.videoId;
      description = value;
      chapterText = value.split(/\r?\n/).filter(line => /^\s*(?:\d{1,3}[.)]\s*)?[\[(【]?\d{1,3}:\d{2}/u.test(line)).join('\n');
    }
    return chapterText;
  }
  function language(value) {
    return typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(value) ? value.slice(0, 24) : '';
  }
  function read(player, href) {
    try {
      const url = new URL(href);
      if (url.pathname !== '/watch') return null;
      const id = url.searchParams.get('v');
      const response = player?.getPlayerResponse?.();
      const details = response?.videoDetails;
      if (!id || details?.videoId !== id) return null;
      const micro = response?.microformat?.playerMicroformatRenderer;
      let track = null;
      try { track = player.getOption?.('captions', 'track'); } catch {}
      const originalLanguage = audioLanguage(response);
      const captionLanguage = language(track?.languageCode);
      const translated = Boolean(track?.translationLanguage || track?.isTranslated);
      const text = value => typeof value === 'string' ? value.slice(0, 240) : '';
      return { id: text(id), title: text(details.title), artist: text(details.author),
        category: text(micro?.category).slice(0, 40), language: originalLanguage,
        captionLanguage, captionTranslated: translated, chapterText: timestamps(details) };
    } catch { return null; }
  }
  function audioLanguage(response) {
    const declared = language(response?.microformat?.playerMicroformatRenderer?.defaultAudioLanguage || response?.videoDetails?.defaultAudioLanguage);
    if (declared) return declared;
    const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    const languages = [...new Set((Array.isArray(tracks) ? tracks : []).filter(t => t.kind === 'asr').map(t => language(t.languageCode).toLowerCase()).filter(Boolean))];
    return languages.length === 1 ? languages[0] : '';
  }
  function selectTrack(response, href) {
    try {
      const page = new URL(href);
      if (!page.searchParams.get('v') || response?.videoDetails?.videoId !== page.searchParams.get('v')) return null;
      const origin = page.origin;
      const list = response?.captions?.playerCaptionsTracklistRenderer;
      const tracks = Array.isArray(list?.captionTracks) ? list.captionTracks : [];
      const declared = language(response?.microformat?.playerMicroformatRenderer?.defaultAudioLanguage ||
        response?.videoDetails?.defaultAudioLanguage).toLowerCase();
      const asrLanguages = [...new Set(tracks.filter(t => t.kind === 'asr').map(t => language(t.languageCode).toLowerCase()).filter(Boolean))];
      const original = declared || (asrLanguages.length === 1 ? asrLanguages[0] : '');
      if (!original) return null;
      const base = lang => lang.split('-')[0];
      const candidates = tracks.filter(t => {
        const lang = language(t.languageCode).toLowerCase();
        if (!lang || (lang !== original && base(lang) !== base(original)) || t.translationLanguage || t.isTranslated) return false;
        try {
          const url = new URL(t.baseUrl, href);
          return url.origin === origin && !url.username && !url.password && url.pathname === '/api/timedtext' && !url.searchParams.has('tlang') &&
            (!url.searchParams.has('v') || url.searchParams.get('v') === page.searchParams.get('v'));
        } catch { return false; }
      }).sort((a, b) => Number(a.kind === 'asr') - Number(b.kind === 'asr') ||
        Number(b.languageCode.toLowerCase() === original) - Number(a.languageCode.toLowerCase() === original));
      const track = candidates[0];
      return track ? { url: new URL(track.baseUrl, href).href, language: language(track.languageCode), id: String(track.vssId || track.languageCode).slice(0, 80) } : null;
    } catch { return null; }
  }
  function parseJson3(data) {
    const events = Array.isArray(data?.events) ? data.events.slice(0, 10000) : [];
    return events.flatMap(event => {
      const start = event.tStartMs / 1000;
      const duration = event.dDurationMs / 1000;
      const segs = Array.isArray(event.segs) ? event.segs : [];
      const text = segs.map(seg => String(seg.utf8 || '')).join('').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (!text || !Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0 || duration > 60) return [];
      const parts = segs.filter(seg => String(seg.utf8 || '').trim());
      let words = null;
      if (parts.length > 1 && parts.length <= 48 && text.length < 300) {
        const offsets = parts.map((seg, index) => seg.tOffsetMs == null && index === 0 ? 0 : seg.tOffsetMs / 1000);
        if (offsets.every((offset, index) => Number.isFinite(offset) && offset >= 0 && offset < duration &&
          (index === 0 || offset > offsets[index - 1]))) {
          words = parts.map((seg, index) => ({ text: String(seg.utf8).slice(0, 300), start: start + offsets[index],
            end: start + (offsets[index + 1] ?? duration) }));
          if (words.map(word => word.text).join('').replace(/\s+/g, '') !== text.replace(/\s+/g, '')) words = null;
        }
      }
      return [{ text, start, end: start + duration, ...(words ? { words } : {}) }];
    }).sort((a, b) => a.start - b.start);
  }
  // Export only in non-browser test environments.
  if (typeof document === 'undefined') { globalThis.KtvYouTubePlayerRead = read; globalThis.KtvYouTubeSelectTrack = selectTrack; globalThis.KtvYouTubeParseJson3 = parseJson3; globalThis.KtvYouTubeAudioLanguage = audioLanguage; return; }
  let previous = '', lastRequest = 0, lastDispatch = 0, lastPausedPoll = 0, lastPolledId = "";
  let nativeId = '', nativeCues = [], nativeEnabled = false, lastCue = '', lastTime = null;
  const recentTracks = new Map();
  let nativeKey = '', requestAfter = 0;
  async function readLimited(response) {
    if (!response.body?.getReader) return null;
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let bytes = 0, text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2000000) { await reader.cancel(); return null; }
        text += decoder.decode(value, { stream: true });
      }
      return text + decoder.decode();
    } finally { reader.releaseLock(); }
  }
  function currentId() { return new URL(location.href).searchParams.get('v') || ''; }
  function playerResponse() {
    try {
      const response = document.getElementById('movie_player')?.getPlayerResponse?.();
      return response?.videoDetails?.videoId === currentId() ? response : null;
    } catch { return null; }
  }
  function poll() {
    if (location.pathname !== '/watch') { previous = ''; return; }
    const player = document.getElementById('movie_player');
    let paused = false;
    try { paused = player?.getPlayerState?.() === 2; } catch {}
    if (paused && currentId() === lastPolledId && Date.now() - lastPausedPoll < 4000 && previous) return;
    lastPausedPoll = Date.now(); lastPolledId = currentId();
    const value = read(player, location.href);
    const serialized = value ? JSON.stringify(value) : '';
    if (serialized && (serialized !== previous || Date.now() - lastDispatch >= 5000)) {
      document.dispatchEvent(new CustomEvent(eventName, { detail: serialized }));
      lastDispatch = Date.now();
    }
    previous = serialized;
  }
  document.addEventListener('ktv-youtube-native-request', async event => {
    const id = currentId();
    if (location.pathname !== '/watch' || !id || event.detail !== id) return;
    const response = playerResponse();
    const track = selectTrack(response, location.href);
    if (!track) return;
    nativeEnabled = true;
    const key = id + '|' + track.id;
    if (nativeKey === key && nativeId === id && (nativeCues.length || Date.now() < requestAfter)) return;
    nativeId = id; nativeKey = key; lastCue = ''; lastTime = null;
    nativeCues = recentTracks.get(key) || [];
    if (nativeCues.length) return;
    requestAfter = Date.now() + 60_000;
    try {
      const url = new URL(track.url);
      url.searchParams.set('fmt', 'json3');
      const result = await fetch(url.href, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(5000) });
      if (!result.ok || Number(result.headers.get('content-length')) > 2000000) return;
      const body = await readLimited(result);
      if (!body || nativeKey !== key || currentId() !== id || !playerResponse()) return;
      lastTime = null;
      nativeCues = parseJson3(JSON.parse(body)).map(cue => ({ ...cue, language: track.language, trackId: track.id, method: 'text-track' }));
      if (nativeCues.length) {
        recentTracks.set(key, nativeCues);
        if (recentTracks.size > 4) recentTracks.delete(recentTracks.keys().next().value);
      }
    } catch {}
  });
  document.addEventListener('ktv-youtube-native-stop', () => { nativeEnabled = false; lastCue = ''; });
  function nativeTick() {
    if (!nativeEnabled || !nativeId) return;
    if (location.pathname !== '/watch' || currentId() !== nativeId) {
      nativeEnabled = false; nativeCues = []; nativeId = ''; lastCue = ''; return;
    }
    let time;
    try { time = document.getElementById('movie_player')?.getCurrentTime?.(); } catch { return; }
    if (!Number.isFinite(time) || time === lastTime) return;
    if (!nativeCues.length) return;
    lastTime = time;
    let low = 0, high = nativeCues.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (nativeCues[mid].start <= time) low = mid + 1;
      else high = mid;
    }
    const latest = nativeCues[low - 1];
    const cue = latest && latest.end > time ? latest : null;
    const upcoming = nativeCues[low];
    const next = upcoming && upcoming.start - time <= 12
      ? { text: upcoming.text, start: upcoming.start, end: upcoming.end, language: upcoming.language, trackId: upcoming.trackId, method: 'text-track' } : null;
    const serialized = JSON.stringify({ id: nativeId, cue, next });
    if (serialized !== lastCue) {
      lastCue = serialized;
      document.dispatchEvent(new CustomEvent('ktv-youtube-native-cue', { detail: serialized }));
    }
  }
  document.addEventListener('ktv-youtube-metadata-request', () => {
    if (Date.now() - lastRequest < 1000) return;
    lastRequest = Date.now(); previous = ''; poll();
  });
  setInterval(poll, 1000);
  setInterval(nativeTick, 250);
  poll();
})();







