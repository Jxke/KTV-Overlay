export const SUPPORTED_SOURCES = new Set(['youtube', 'spotify']);

export function validatePlayback(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('playback must be an object');
  const allowed = new Set(['title', 'artist', 'album', 'duration', 'position', 'playing', 'rate', 'source', 'sourceId', 'lookupTitle', 'lookupArtist', 'caption', 'category', 'language', 'tabId', 'nextCaption', 'chapter']);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new TypeError('playback contains unsupported fields');
  const title = boundedText(value.title, 'title', 240);
  const artist = boundedText(value.artist, 'artist', 240);
  const source = boundedText(value.source, 'source', 16);
  if (!SUPPORTED_SOURCES.has(source)) throw new TypeError('unsupported source');
  const duration = boundedNumber(value.duration, 'duration', 0, 36000);
  const position = boundedNumber(value.position, 'position', 0, 36000);
  const rate = boundedNumber(value.rate, 'rate', 0.25, 4);
  if (typeof value.playing !== 'boolean') throw new TypeError('playing must be boolean');
  const nextCaption = value.nextCaption == null ? null : validateCaption(value.nextCaption, source);
  if (nextCaption && (source !== 'youtube' || nextCaption.method !== 'text-track' || nextCaption.start < position ||
    nextCaption.start > position + 12 || nextCaption.words)) throw new TypeError('invalid upcoming caption');
  const playback = {
    ...(nextCaption ? { nextCaption } : {}),
    title, artist, duration, position: Math.min(position, duration || position),
    playing: value.playing, rate, source,
    sourceId: typeof value.sourceId === 'string' ? value.sourceId.slice(0, 240) : '',
    lookupTitle: typeof value.lookupTitle === 'string' ? value.lookupTitle.slice(0, 240) : '',
    lookupArtist: typeof value.lookupArtist === 'string' ? value.lookupArtist.slice(0, 240) : '',
    tabId: typeof value.tabId === 'string' ? value.tabId.slice(0, 32) : '',
    language: typeof value.language === 'string' ? value.language.slice(0, 24) : '',
    category: typeof value.category === 'string' ? value.category.slice(0, 40) : '',
    album: typeof value.album === 'string' ? value.album.slice(0, 240) : '',
    caption: value.caption == null ? null : validateCaption(value.caption, source),
    receivedAt: Date.now()
  };
  return value.chapter == null ? playback : applyChapter(playback, value.chapter);
}

export function applyChapter(playback, chapter) {
  const { start, end } = chapter;
  if (playback.source !== 'youtube' || !Number.isFinite(start) || !Number.isFinite(end) ||
    start < 0 || end > playback.duration || end - start < 30 || end - start > 1200 ||
    playback.position < start || playback.position >= end) throw new TypeError('invalid song chapter');
  const title = boundedText(chapter.title, 'chapter title', 160);
  const artist = boundedText(chapter.artist, 'chapter artist', 100);
  const shift = cue => {
    if (!cue || cue.end <= start || cue.start >= end) return null;
    const result = { ...cue, start: Math.max(0, cue.start-start), end: Math.min(end,cue.end)-start };
    if (cue.words) {
      if (cue.start < start || cue.end > end) delete result.words;
      else result.words = cue.words.map(word=>({ ...word, start: word.start-start, end: word.end-start }));
    }
    return result;
  };
  return { ...playback, title, artist, lookupTitle: title, lookupArtist: artist, chapterStart:start,
    position: playback.position-start, duration:end-start, caption:shift(playback.caption), nextCaption:shift(playback.nextCaption) };
}

function validateCaption(value, source) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('caption is invalid');
  if (Object.keys(value).some(key => !['text', 'start', 'end', 'trackId', 'method', 'ended', 'language', 'words'].includes(key))) throw new TypeError('caption contains unsupported fields');
  const text = typeof value.text === 'string' ? value.text.replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > 300) throw new TypeError('caption text is invalid');
  const start = boundedNumber(value.start, 'caption start', 0, 36000);
  const end = boundedNumber(value.end, 'caption end', start, 36000);
  if (end - start > 60) throw new TypeError('caption duration is invalid');
  if (!['text-track', 'visible-caption'].includes(value.method)) throw new TypeError('caption method is invalid');
  if (value.ended != null && typeof value.ended !== 'boolean') throw new TypeError('caption ended flag is invalid');
  if (source === 'spotify' && value.method !== 'visible-caption') throw new TypeError('Spotify caption method is invalid');
  let words;
  if (value.words != null) {
    if (value.method !== 'text-track' || !Array.isArray(value.words) || !value.words.length || value.words.length > 48) throw new TypeError('caption words are invalid');
    let previous = start;
    words = value.words.map(word => {
      const text = boundedText(word?.text, 'caption word', 300);
      const from = boundedNumber(word.start, 'caption word start', previous, end);
      const to = boundedNumber(word.end, 'caption word end', from, end);
      if (from >= to) throw new TypeError('caption word duration is invalid');
      previous = to;
      return { text, start: from, end: to };
    });
    if (words.map(word => word.text).join('').replace(/\s/gu, '') !== text.replace(/\s/gu, '')) throw new TypeError('caption words differ from cue');
  }
  return { text, start, end, ...(words ? { words } : {}), language: typeof value.language === 'string' ? value.language.slice(0, 24) : '', trackId: typeof value.trackId === 'string' ? value.trackId.slice(0, 80) : '', method: value.method, ended: value.ended === true };
}

export function projectPosition(playback, now = Date.now()) {
  const elapsed = playback.playing ? Math.max(0, now - playback.receivedAt) / 1000 * playback.rate : 0;
  return Math.min(playback.duration || Infinity, playback.position + elapsed);
}

// Positive values delay lyrics: at audio time t, show the cue at t - offset.
export function projectLyricsPosition(playback, offset = 0, now = Date.now()) {
  return Math.max(0, projectPosition(playback, now) - (Number.isFinite(offset) ? offset : 0));
}

function boundedText(value, name, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) throw new TypeError(`${name} is required`);
  return value.trim();
}

function boundedNumber(value, name, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) throw new TypeError(`${name} is invalid`);
  return value;
}
