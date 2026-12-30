export class LiveCaptionSession {
  constructor(limit = 1000) {
    this.limit = limit;
    this.videoKey = '';
    this.trackId = '';
    this.lastPosition = 0;
    this.lines = [];
  }

  update(playback) {
    const videoKey = `${playback.source}:${playback.sourceId}`;
    const changed = videoKey !== this.videoKey;
    const backwards = !changed && playback.position < this.lastPosition - 3;
    const ad = playback.source === 'youtube' && playback.sourceId === 'advertisement';
    if (changed || backwards || ad) {
      this.lines = [];
      this.trackId = '';
    }
    this.videoKey = videoKey;
    this.lastPosition = playback.position;

    const cue = playback.caption;
    if (cue && !ad) {
      if (cue.trackId && this.trackId && cue.trackId !== this.trackId) this.lines = [];
      if (cue.trackId) this.trackId = cue.trackId;
      const text = cleanCaptionText(cue.text);
      if (text) {
        const existing = this.lines.find(line => line.captionTrackId === cue.trackId && line.start === cue.start);
        const end = existing && !cue.ended && cue.method === 'visible-caption' ? Math.max(existing.end, cue.end) : cue.end;
        const native = cue.words?.length && text === cue.text;
        const tokens = native ? cue.words.map(word => ({ ...word, timingSource: 'caption-word' }))
          : [{ text, start: cue.start, end, timingSource: 'caption-cue' }];
        const line = { start: cue.start, end, text, captionTrackId: cue.trackId, tokens };
        if (existing) Object.assign(existing, line);
        else if (this.lines.length < this.limit) {
          const previous = this.lines.at(-1);
          if (cue.method === 'visible-caption' && previous?.captionTrackId === cue.trackId &&
              previous.start < line.start && previous.end > line.start && previous.tokens[0]?.timingSource === 'caption-cue') {
            previous.end = line.start;
            previous.tokens[0].end = line.start;
          }
          this.lines.push(line);
          if (this.lines.at(-2)?.start > line.start) this.lines.sort((a,b) => a.start - b.start);
        }
      }
    }
    return { reset: changed || backwards || ad, lines: this.lines };
  }

  clear() {
    this.videoKey = '';
    this.trackId = '';
    this.lastPosition = 0;
    this.lines = [];
  }
}

function cleanCaptionText(value) {
  const text = String(value || '')
    .replace(/[\[［【(（]\s*(?:music|musique|música|音乐|音樂|음악|เพลง|ดนตรี|bgm|instrumental|applause|laughs?|cheering|音楽|拍手|歓声|笑い)\s*[\]］】)）]/giu, ' ')
    .replace(/^[♪♫\s]+|[♪♫\s]+$/gu, '').replace(/\s+/gu, ' ').trim();
  return text && !/^(?:music|musique|música|音乐|音樂|음악|เพลง|ดนตรี|bgm|instrumental|applause|laughs?|cheering|音楽|拍手|歓声|笑い|[♪♫]+)$/iu.test(text) ? text : '';
}

// Discard complete pairs from the render snapshot so the row parity stays stable.
export function captionSnapshot(history, upcoming = null) {
  const lines = history.slice(Math.max(0, Math.ceil((history.length - 8) / 2) * 2));
  if (upcoming && upcoming.start > (lines.at(-1)?.start ?? -1)) {
    const text = cleanCaptionText(upcoming.text);
    if (text) lines.push({ text, start: upcoming.start, end: upcoming.end, captionTrackId: upcoming.trackId,
      preview: true, tokens: [{ text, start: upcoming.start, end: upcoming.end, timingSource: 'caption-cue' }] });
  }
  return { lines, signature: JSON.stringify(lines.map(line => [line.start, line.end, line.text, line.captionTrackId, line.preview, line.tokens.length])) };
}
