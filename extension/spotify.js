(() => {
  function parseClock(text) {
    const value = String(text || '').trim();
    if (!/^\d{1,3}:\d{2}(?::\d{2})?$/.test(value)) return null;
    return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }
  function createClock() {
    let anchor = null;
    return (seconds, playing, key, now) => {
      if (seconds == null) { anchor = null; return 0; }
      const projected = anchor ? anchor.seconds + (playing ? (now - anchor.at) / 1000 : 0) : seconds;
      if (!anchor || anchor.key !== key || anchor.playing !== playing ||
        seconds !== anchor.seconds || Math.abs(projected - seconds) > 2) {
        anchor = { seconds, at: now, playing, key };
      }
      return Math.max(0, anchor.seconds + (playing ? (now - anchor.at) / 1000 : 0));
    };
  }
  function readVisibleLyric(doc) {
    const active = doc.querySelector('[data-testid="lyrics-line-active"], [data-testid="lyrics-line"][aria-current="true"], [data-testid="lyrics-line"][data-active="true"], [data-testid="lyrics-line"].active');
    return active?.textContent?.trim() || '';
  }
  function readArtist(doc) {
    const root = doc.querySelector('[data-testid="now-playing-widget-v2-byline"]') ||
      doc.querySelector('[data-testid="context-item-info-artist"]');
    const links = root?.querySelectorAll('a[href*="/artist/"]');
    return links?.length ? Array.from(links, el => el.textContent.trim()).filter(Boolean).join(', ') : root?.textContent?.trim() || '';
  }
  globalThis.KtvSpotifyHelpers = { parseClock, createClock, readVisibleLyric, readArtist };
  if (typeof document === 'undefined' || typeof chrome === 'undefined') return;
  const { send, canPoll, visibleObserver } = KtvWebPlayback;
  const clock = createClock();
  let observe = visibleObserver(), lastKey = '', lastSignature = '', lastSent = 0; 
  let captionsEnabled = false, ready = false;
  chrome.storage.local.get({ captionFallback: true }, value => { captionsEnabled = value.captionFallback !== false; ready = true; });
  function tick() {
    if (!ready || !canPoll()) return;
    const link = document.querySelector('[data-testid="context-item-link"]');
    const title = link?.textContent?.trim() || document.querySelector('[data-testid="now-playing-widget"] [title]')?.getAttribute('title') || '';
    const artist = readArtist(document);
    const seconds = parseClock(document.querySelector('[data-testid="playback-position"]')?.textContent);
    const duration = parseClock(document.querySelector('[data-testid="playback-duration"]')?.textContent);
    const pause = document.querySelector('[data-testid="control-button-playpause"]');
    const label = pause?.getAttribute('aria-label')?.toLowerCase() || '';
    const icon = pause?.querySelector('[data-testid="pause"], [data-testid="play"]')?.getAttribute('data-testid');
    const playing = icon ? icon === 'pause' : label.includes('pause');
    const album = document.querySelector('[data-testid="context-item-info-album"]')?.textContent?.trim() || '';
    const sourceId = link?.getAttribute('href') || '';
    const key = sourceId || title + '|' + artist;
    const now = Date.now();
    const position = clock(seconds, playing, key, now);
    if (key !== lastKey) { observe = visibleObserver(); lastKey = key; lastSignature = ''; }
    if (!title || !artist || !duration || seconds == null || (!label && !icon)) return;
    const caption = captionsEnabled ? observe(readVisibleLyric(document), position) : null;
    const playback = { title: title.slice(0, 240), artist: artist.slice(0, 240), album: album.slice(0, 240),
      duration, position: Math.min(duration, position), playing, rate: 1, source: 'spotify', sourceId, caption };
    const signature = JSON.stringify([key, title, artist, album, duration, playing, caption?.text, caption?.start, caption?.ended]);
    if (signature !== lastSignature || now - lastSent >= 1000) {
      send(playback); lastSignature = signature; lastSent = now;
    }
  }
  setInterval(tick, 250);
})();




