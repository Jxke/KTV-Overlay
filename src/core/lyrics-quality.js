export function selectBestTimedLyrics(candidates) {
  if (!Array.isArray(candidates)) return null;
  let best = null;
  let bestScore = [-1, -1];
  for (const candidate of candidates) {
    if (!candidate || !Array.isArray(candidate.lines) || !candidate.lines.length) continue;
    const tokens = candidate.lines.flatMap(line => Array.isArray(line.tokens) ? line.tokens : []);
    if (!tokens.length) continue;
    const nativeTiming = tokens.reduce((coverage, token) => coverage + Number.isFinite(token.start) + Number.isFinite(token.end), 0) / (tokens.length * 2);
    const suppliedReadings = tokens.filter(token => typeof token.reading === 'string' && token.reading.trim()).length / tokens.length;
    const score = [nativeTiming, suppliedReadings];
    if (score[0] > bestScore[0] || score[0] === bestScore[0] && score[1] > bestScore[1]) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
