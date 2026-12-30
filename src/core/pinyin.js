import { pinyin, addTraditionalDict } from 'pinyin-pro';
import traditional from '@pinyin-pro/data/traditional';

// Normalize only the pronunciation input. Keep the original characters on screen.
addTraditionalDict(traditional);

const HAN = /\p{Script=Han}/u;
const PUNCTUATION = /^[\p{P}\p{S}]$/u;
const JAPANESE_KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SKIP_LANGUAGES = /^(?:yue|wuu|nan|hak|ja|jpn|ko|kor)(?:[-_]|$)/i;
let segmenter;

// Cue-level source timestamps stay cue-level. The UI may show an estimated sweep
// across these bounds, but the generated character spans are not audio timings.
export function addMandarinPinyin(lyrics) {
  if (!lyrics || !Array.isArray(lyrics.lines)) return lyrics;
  if (lyrics.language && SKIP_LANGUAGES.test(lyrics.language)) return lyrics;
  if (lyrics.lines.some(line => JAPANESE_KANA.test(line.text || (line.tokens || []).map(token => token.text).join('')))) return lyrics;
  if (!lyrics.lines.some(line => HAN.test(line.text || (line.tokens || []).map(token => token.text).join('')))) return lyrics;
  let changed = false;
  const lines = lyrics.lines.map(line => {
    const expanded = (line.tokens || []).flatMap((token, tokenIndex) => expandToken(token, line, tokenIndex));
    if (expanded.some((token, index) => token !== line.tokens[index]) || expanded.length !== line.tokens?.length) changed = true;
    return { ...line, tokens: expanded };
  });
  if (!changed && lyrics.readingProvenance) return lyrics;
  return { ...lyrics, lines, readingProvenance: 'pinyin-pro', readingLanguage: lyrics.language || 'zh-Hant-Mandarin' };
}

function expandToken(token, line, tokenIndex) {
  if (token.readingSource === 'generated-pinyin-pro' || !HAN.test(token.text)) return [token];
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const graphemes = Array.from(segmenter.segment(token.text), part => part.segment);
  const hanCount = graphemes.filter(char => HAN.test(char)).length;
  if (!hanCount) return [token];

  const supplied = token.reading?.trim().split(/\s+/) || [];
  if (token.reading && supplied.length !== hanCount) return [token];
  // Resolve pronunciation with neighboring characters so polyphones retain context.
  const readings = token.reading ? supplied : pinyin(token.text.replaceAll('車', '车'), { traditional: true, type: 'all', toneType: 'symbol' }).filter(item => HAN.test(item.origin)).map(item => item.pinyin);
  const spanStart = Number.isFinite(token.start) ? token.start : Number.isFinite(token.estimatedStart) ? token.estimatedStart : line.start;
  const spanEnd = Number.isFinite(token.end) ? token.end : Number.isFinite(token.estimatedEnd) ? token.estimatedEnd : line.end;
  const pieces = [];
  let syllableIndex = 0;
  let index = 0;
  while (index < graphemes.length) {
    const kind = tokenKind(graphemes[index]);
    let text = graphemes[index++];
    while (index < graphemes.length && tokenKind(graphemes[index]) === kind) text += graphemes[index++];
    if (kind === 'han') {
      for (const char of Array.from(text)) {
        const reading = readings[syllableIndex];
        pieces.push({ text: char, reading, readingSource: token.reading ? (token.readingSource || 'user') : 'generated-pinyin-pro' });
        syllableIndex++;
      }
    } else pieces.push({ text, reading: '', readingSource: 'none' });
  }
  const count = pieces.length;
  return pieces.map((piece, pieceIndex) => {
    const estimateStart = spanStart + (spanEnd - spanStart) * pieceIndex / count;
    const estimateEnd = spanStart + (spanEnd - spanStart) * (pieceIndex + 1) / count;
    const sharedActualTiming = Number.isFinite(token.start) && Number.isFinite(token.end);
    return {
      ...token, ...piece,
      start: sharedActualTiming ? token.start : null,
      end: sharedActualTiming ? token.end : null,
      timingSource: sharedActualTiming ? 'shared-token' : token.timingSource || 'estimated',
      timingGroup: sharedActualTiming ? `token-${tokenIndex}` : undefined,
      estimatedStart: estimateStart, estimatedEnd: estimateEnd
    };
  });
}

function tokenKind(value) { return HAN.test(value) ? 'han' : PUNCTUATION.test(value) ? 'punctuation' : 'text'; }
