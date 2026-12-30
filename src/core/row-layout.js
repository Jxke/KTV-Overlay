// Each cue stays in its assigned slot. Upcoming cues fill the following slots.
export function selectLyricRows(lines, position, requestedCount = 2) {
  const count = Number.isInteger(requestedCount) ? Math.max(1, Math.min(4, requestedCount)) : 2;
  if (!Array.isArray(lines) || !lines.length) return Array(count).fill(null);
  // Lyrics are sorted by start during parsing. Find the last started cue in
  // logarithmic time, including cues with identical timestamps.
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (Number.isFinite(lines[middle]?.start) && lines[middle].start <= position) low = middle + 1;
    else high = middle;
  }
  const latestStarted = low - 1;
  const activeIndex = Math.max(0, latestStarted);
  const indices = Array(count).fill(null);
  for (let index = activeIndex; index < Math.min(lines.length, activeIndex + count); index++) {
    indices[index % count] = { index, slot: index % count, line: lines[index] };
  }
  return indices;
}
