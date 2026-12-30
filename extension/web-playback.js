(() => {
  const clean = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  let failures = 0, retryAt = 0;
  function canPoll() { return Date.now() >= retryAt; }
  function recordResult(response) {
    if (response?.ok) { failures = 0; retryAt = 0; return; }
    failures = Math.min(5, failures + 1);
    retryAt = Date.now() + Math.min(15000, 1000 * 2 ** (failures - 1));
  }
  function send(playback, onResponse) {
    try {
      chrome.runtime.sendMessage({ type: 'ktv-playback', playback }, response => {
        // Reading lastError consumes errors after extension reload or worker shutdown.
        const error = chrome.runtime.lastError;
        const result = error ? { ok: false } : response;
        recordResult(result);
        onResponse?.(result);
      });
    } catch { recordResult(null); onResponse?.({ ok: false }); }
  }
  function captionPreference(callback) {
    chrome.runtime.sendMessage({ type: 'caption-preference' }, response =>
      callback(!chrome.runtime.lastError && response?.captionFallback === true));
  }
  function visibleObserver() {
    let current = null;
    return (text, now) => {
      text = clean(text);
      if (current && text !== current.text) {
        const ended = { ...current, end: Math.min(current.start + 60, Math.max(current.start, now)), ended: true };
        current = text ? { text, start: now, end: now + 2, trackId: '', method: 'visible-caption' } : null;
        return current ? { ...current } : ended;
      }
      if (!text) return null;
      if (!current || now < current.start || now > current.start + 60) {
        current = { text, start: now, end: now + 2, trackId: '', method: 'visible-caption' };
      }
      return { ...current, end: Math.min(current.start + 60, now + 2) };
    };
  }
  function translated(track) { return /translat(?:ed|ion)|auto.?translat/i.test(String(track.label || '')); }
  function originalTrackCue(video) {
    const tracks = Array.from(video.textTracks || []).filter(track =>
      track.mode !== 'disabled' && !translated(track));
    for (const track of tracks) {
      const now = video.currentTime;
      const cues = Array.from(track.activeCues || []).filter(cue => Number.isFinite(cue.startTime) &&
        Number.isFinite(cue.endTime) && cue.startTime >= 0 && cue.endTime > cue.startTime &&
        cue.endTime - cue.startTime <= 60 && cue.startTime <= now && cue.endTime > now);
      if (!cues.length) continue;
      const text = clean(cues.map(cue => cue.text || '').join(' '));
      if (text) return { text, start: Math.min(...cues.map(cue => cue.startTime)),
        end: Math.min(Math.min(...cues.map(cue => cue.startTime)) + 60, Math.max(...cues.map(cue => cue.endTime))), ...(track.language ? { language: String(track.language).slice(0, 16) } : {}), trackId: String(track.label || track.language || '').slice(0, 80), method: 'text-track' };
    }
    return null;
  }
  globalThis.KtvWebPlayback = { clean, send, canPoll, captionPreference, visibleObserver, originalTrackCue, translated };
})();





