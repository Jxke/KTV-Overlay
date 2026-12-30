import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { toRomaji } from 'wanakana';
import hangulRomanization from 'hangul-romanization';
import kuromoji from 'kuromoji';
import { analyze as analyzeThai } from 'thai-rtgs';

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAN = /\p{Script=Han}/u;
const HANGUL = /\p{Script=Hangul}/u;
const THAI = /\p{Script=Thai}/u;
const NON_JAPANESE = /^(?:zh|zho|chi|yue|wuu|nan|hak|ko|kor)(?:[-_]|$)/i;
const require = createRequire(import.meta.url);
const kuromojiEntry = require.resolve('kuromoji');
const KUROMOJI_DICT = resolve(dirname(kuromojiEntry), '../dict');
let tokenizerPromise;

function getJapaneseTokenizer() {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise((resolveTokenizer, reject) => {
      kuromoji.builder({ dicPath: KUROMOJI_DICT }).build((error, tokenizer) => {
        if (error) reject(error);
        else resolveTokenizer(tokenizer);
      });
    }).catch(error => {
      tokenizerPromise = undefined;
      throw error;
    });
  }
  return tokenizerPromise;
}

function readJapaneseToken(tokenizer, text) {
  const terms = tokenizer.tokenize(text);
  if (terms.map(term => term.surface_form).join('') !== text) return '';
  let kanaReading = '';
  for (const term of terms) {
    if (term.reading && term.reading !== '*') kanaReading += term.reading;
    else if (HAN.test(term.surface_form)) return '';
    else kanaReading += term.surface_form;
  }
  return kanaReading ? toRomaji(kanaReading).trim() : '';
}

// Romanize only scripts whose pronunciation can be read directly from the
// spelling. Japanese kanji need a dictionary or a supplied reading.
export function addRomanization(lyrics) {
  if (!lyrics || !Array.isArray(lyrics.lines)) return lyrics;
  let changed = false;
  const lines = lyrics.lines.map(line => {
    let lineChanged = false;
    const tokens = (line.tokens || []).map(token => {
      if (token.reading?.trim()) return token;

      const text = token.text || '';
      let reading = '';
      let readingSource = '';
      if (KANA.test(text) && !HAN.test(text)) {
        reading = toRomaji(text).trim();
        readingSource = 'generated-wanakana';
      } else if (HANGUL.test(text)) {
        reading = hangulRomanization.convert(text).trim();
        readingSource = 'generated-hangul-romanization';
      } else if (THAI.test(text)) {
        const analysis = analyzeThai(text, { detectNames: false });
        const lowConfidence = analysis.tokens.some(part => part.words?.some(word => word.confidence === 'low'));
        if (!analysis.warnings.length && !lowConfidence) {
          reading = analysis.output.trim();
          readingSource = 'generated-thai-rtgs';
        }
      }
      if (!reading || reading === text) return token;
      lineChanged = true;
      return { ...token, reading, readingSource };
    });
    if (!lineChanged) return line;
    changed = true;
    return { ...line, tokens };
  });
  if (!changed) return lyrics;
  return { ...lyrics, lines, readingProvenance: 'script-romanization' };
}

// Use the local IPADIC dictionary for Japanese tokens that contain kanji.
// This is async because Kuromoji loads its compressed dictionary on demand.
export async function addRomanizationAsync(lyrics) {
  const romanized = addRomanization(lyrics);
  if (!romanized || !Array.isArray(romanized.lines)) return romanized;
  if (NON_JAPANESE.test(romanized.language || '')) return romanized;
  const hasJapaneseCandidates = romanized.lines.some(line =>
    (line.tokens || []).some(token => !token.reading?.trim() && HAN.test(token.text || ''))
  );
  if (!hasJapaneseCandidates) return romanized;
  const tokenizer = await getJapaneseTokenizer().catch(() => null);
  if (!tokenizer) return romanized;
  let changed = romanized !== lyrics;
  const readings = new Map();
  const lines = romanized.lines.map(line => {
    let lineChanged = false;
    const tokens = (line.tokens || []).flatMap(token => {
      const text = token.text || '';
      if (token.reading?.trim() || !HAN.test(text)) return token;
      const start = token.start ?? token.estimatedStart ?? line.start;
      const end = token.end ?? token.estimatedEnd ?? line.end;
      if (text.length > 2 && text.length <= 300 && end > start) {
        const terms = tokenizer.tokenize(text);
        if (terms.length > 1 && terms.map(term => term.surface_form).join('') === text &&
            terms.every(term => !HAN.test(term.surface_form) || (term.reading && term.reading !== '*'))) {
          let cursor = 0;
          lineChanged = true;
          return terms.map(term => {
            const part = term.surface_form;
            const syllables = term.pronunciation || term.reading;
            const kana = syllables && syllables !== '*' ? syllables : part;
            const reading = KANA.test(kana) ? toRomaji(kana).trim() : '';
            const estimatedStart = start + (end - start) * cursor / text.length;
            cursor += part.length;
            return { ...token, text: part, reading, readingSource: reading ? 'generated-kuromoji-ipadic' : 'none',
              estimatedStart, estimatedEnd: start + (end - start) * cursor / text.length,
              timingSource: Number.isFinite(token.start) && Number.isFinite(token.end) ? 'shared-token' : 'estimated',
              start: token.start ?? null, end: token.end ?? null };
          });
        }
      }
      if (!readings.has(text)) readings.set(text, readJapaneseToken(tokenizer, text));
      const reading = readings.get(text);
      if (!reading) return token;
      lineChanged = true;
      return { ...token, reading, readingSource: 'generated-kuromoji-ipadic' };
    });
    if (!lineChanged) return line;
    changed = true;
    return { ...line, tokens };
  });
  if (!changed) return romanized;
  return { ...romanized, lines, readingProvenance: 'script-romanization' };
}
