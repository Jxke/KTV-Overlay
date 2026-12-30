import { simplified } from './lrclib-match.js';

const OFFSET_TOLERANCE = 0.8;
const EDGE_SECONDS = 8;
const MAX_ANCHOR_GAP_SECONDS = 30;
const MAX_LINES = 3000;

// Align only where independent, unique original-text cues support a fixed offset.
// Repeated lines may be shifted inside a supported interval, but never serve as anchors.
export function alignCaptionLyrics(lyrics, observedLines, duration) {
  if (!Array.isArray(lyrics?.lines) || !Array.isArray(observedLines) ||
      lyrics.lines.length > MAX_LINES || observedLines.length > MAX_LINES ||
      !Number.isFinite(duration) || duration <= 0) return null;
  const source = lyrics.lines;
  const sourceKeys = indexText(source);
  const observedKeys = indexText(observedLines);
  const anchors = [];
  for (const [key, indices] of sourceKeys) {
    const observed = observedKeys.get(key);
    if (indices.length !== 1 || observed?.length !== 1 || !informative(key)) continue;
    const index = indices[0];
    const cue = observedLines[observed[0]];
    const line = source[index];
    if (!Number.isFinite(line.start) || !Number.isFinite(cue.start) ||
        line.start < 0 || cue.start < 0 || cue.start >= duration) continue;
    anchors.push({ index, observedIndex: observed[0], offset: cue.start - line.start });
  }
  anchors.sort((a, b) => a.index - b.index);
  if (anchors.length < 3 || anchors.some((a, i) => i > 0 &&
      (a.observedIndex <= anchors[i - 1].observedIndex ||
       observedLines[a.observedIndex].start <= observedLines[anchors[i - 1].observedIndex].start ||
       source[a.index].start <= source[anchors[i - 1].index].start))) return null;
  const groups = [];
  for (const anchor of anchors) {
    let group = groups.at(-1);
    if (!group || Math.abs(anchor.offset - median(group.map(a => a.offset))) > OFFSET_TOLERANCE * 2) {
      group = [];
      groups.push(group);
    }
    group.push(anchor);
  }
  if (groups.some(group => group.length < 3)) return null;
  // A cut produces an abrupt offset change. Gradual drift is not evidence of a cut.
  for (let i = 1; i < groups.length; i++) {
    if (Math.abs(groups[i][0].offset - groups[i - 1].at(-1).offset) <= OFFSET_TOLERANCE * 2) return null;
  }
  const intervals = groups.map(group => ({
    first: group[0].index, last: group.at(-1).index,
    offset: median(group.map(a => a.offset)),
    valid: group.every(a => Math.abs(a.offset - median(group.map(x => x.offset))) <= OFFSET_TOLERANCE)
  }));
  if (intervals.some(interval => !interval.valid)) return null;
  for (let i = 1; i < intervals.length; i++) {
    const previous = intervals[i - 1], current = intervals[i];
    if (source[current.first].start + current.offset <= source[previous.last].start + previous.offset) return null;
  }
  const lines = [];
  for (let index = 0; index < source.length; index++) {
    const line = source[index];
    if (!Number.isFinite(line?.start) || !Number.isFinite(line?.end) || line.end <= line.start) continue;
    const interval = intervals.find(group => index >= group.first && index <= group.last &&
      supportedAt(index, source, anchors, group)) ||
      (index < intervals[0].first && source[intervals[0].first].start - line.start <= EDGE_SECONDS ? intervals[0] : null) ||
      (index > intervals.at(-1).last && line.start - source[intervals.at(-1).last].start <= EDGE_SECONDS ? intervals.at(-1) : null);
    if (!interval) continue;
    const offset = interval.offset;
    const start = line.start + offset, end = line.end + offset;
    if (start < 0 || end > duration) continue;
    const tokens = (Array.isArray(line.tokens) ? line.tokens : []).map(token => {
      const shifted = { ...token, originalTimingSource: token.timingSource, timingSource: 'caption-aligned' };
      for (const field of ['start', 'end', 'estimatedStart', 'estimatedEnd']) {
        if (Number.isFinite(token[field])) shifted[field] = token[field] + offset;
      }
      return shifted;
    });
    lines.push({ ...line, start, end, tokens, captionAligned: true });
  }
  if (!lines.length) return null;
  return { ...lyrics, lines, timingProvenance: 'Caption-aligned catalog timing', captionAligned: true };
}

function supportedAt(index, source, anchors, group) {
  const before = anchors.findLast(anchor => anchor.index <= index && anchor.index >= group.first);
  const after = anchors.find(anchor => anchor.index >= index && anchor.index <= group.last);
  return before && after && source[after.index].start - source[before.index].start <= MAX_ANCHOR_GAP_SECONDS;
}

export function matchingCaptionLine(aligned, cue) {
  if (!aligned || !cue) return;
  const text = simplified(cue.text.normalize('NFKC').trim());
  return aligned.lines.find(line => Math.abs(line.start - cue.start) <= OFFSET_TOLERANCE &&
    simplified(line.text.normalize('NFKC').trim()) === text);
}

function indexText(lines) {
  const result = new Map();
  lines.forEach((line, index) => {
    // Captions and catalogs often use different Chinese scripts. Normalize
    // only the comparison key so the displayed lyrics retain their source text.
    const key = simplified(String(line?.text || '').normalize('NFKC').toLocaleLowerCase())
      .replace(/[\p{P}\p{S}\s]+/gu, '');
    if (!key) return;
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(index);
  });
  return result;
}

function informative(key) {
  return key.length >= (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(key) ? 3 : 6);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Allow a short intro or outro on a music video without guessing which end
// contains the edit. Explicit cue alignment and saved corrections take priority.
export function canPreviewEdit(lyrics, playback) {
  if (!lyrics?.lines?.length || playback?.source !== 'youtube') return false;
  const length = lyrics.catalogDuration;
  const difference = playback.duration - length;
  if (Number.isFinite(playback.chapterStart) && difference < 0 && difference >= -Math.min(25, length * 0.12) &&
      lyrics.lines.at(-1).start < playback.duration && lyrics.lines.at(-1).end <= playback.duration + 3) return true;
  return length > 0 && difference > 0 && difference <= Math.min(25, length * 0.12) &&
    !/\b(cover|remix|extended|live|sped|slowed|acoustic|instrumental|amv)\b/iu.test(playback.title);
}
export function cueCorrection(lines, index, position) {
  const start = lines?.[index]?.start;
  if (!Number.isInteger(index) || !Number.isFinite(start) || !Number.isFinite(position) ||
      Math.abs(position - start) > 90) throw new TypeError('Choose a line within 90 seconds of the player position.');
  return Math.round((position - start) * 100) / 100;
}
