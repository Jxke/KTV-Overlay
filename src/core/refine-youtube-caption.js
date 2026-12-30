function normalize(text) {
  return String(text || '').normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

// Exported YouTube transcript caches use line-only times with next-start-derived ends.
// Refine only an exact text/start match from that source; preserve all hand-timed imports.
export function refineYoutubeCaptionCue(lyrics, cue) {
  if (lyrics?.source !== 'youtube-captions' || !Array.isArray(lyrics.lines) || !cue) return lyrics;
  if (cue.method === 'visible-caption' && !cue.ended) return lyrics;
  const maxStartDelta = cue.method === 'text-track' ? 0.75 : 2.5;
  const candidates = lyrics.lines
    .map((line, index) => ({ line, index, delta: Math.abs(line.start - cue.start) }))
    .filter(({ line, delta }) => normalize(line.text) === normalize(cue.text) && delta <= maxStartDelta)
    .sort((a, b) => a.delta - b.delta);
  const match = candidates[0]?.line;
  if (!match || match.tokens?.some(token => Number.isFinite(token.start) || Number.isFinite(token.end))) return lyrics;

  const end = Math.max(match.start, cue.end);
  if (match.end === end && match.captionTimingRefined) return lyrics;
  const span = Math.max(0, end - match.start);
  const tokens = (match.tokens || []).map((token, index, all) => ({
    ...token,
    estimatedStart: match.start + span * index / Math.max(1, all.length),
    estimatedEnd: match.start + span * (index + 1) / Math.max(1, all.length)
  }));
  const lines = [...lyrics.lines];
  lines[candidates[0].index] = { ...match, end, tokens, captionTimingRefined: true };
  return { ...lyrics, lines };
}
