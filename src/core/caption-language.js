const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HANGUL = /\p{Script=Hangul}/u;

export function inferCaptionLanguage(playback = {}) {
  const label = `${playback.caption?.trackId || ''} ${playback.caption?.language || ''}`;
  const sample = playback.caption?.text || '';
  return scriptLanguage(label, sample);
}

export function inferLyricsLanguage(lyrics = {}, playback = {}) {
  const declared = String(lyrics.language || playback.language || '');
  const label = declared;
  const text = (lyrics.lines || []).map(line => line.text || (line.tokens || []).map(token => token.text).join('')).join(' ');
  const language = scriptLanguage('', text) || scriptLanguage(label, '') ||
    (lyrics.source?.startsWith('live-') ? inferCaptionLanguage(playback) : '');
  if (language) return language;
  // Kana in Japanese track metadata can disambiguate all-kanji lyric lines.
  if (KANA.test(`${playback.lookupTitle || ''} ${playback.title || ''}`)) return 'ja';
  if (!declared && (text.match(/\p{Script=Han}/gu) || []).length >= 12) return 'zh-Hant-Mandarin';
  return declared;
}

function scriptLanguage(rawLabel, sample) {
  const label = String(rawLabel).toLocaleLowerCase();
  if (/(?:^|[^a-z])(?:ja|jpn|japanese)(?:$|[^a-z])|日本語/u.test(label) || KANA.test(sample)) return 'ja';
  if (/(?:^|[^a-z])(?:ko|kor|korean)(?:$|[^a-z])|한국어/u.test(label) || HANGUL.test(sample)) return 'ko';
  if (/\p{Script=Thai}/u.test(sample) || /\b(?:th|tha|thai)\b/u.test(label)) return 'th';
  if (/(?:^|[^a-z])(?:zh|zho|chi|chinese|mandarin)(?:$|[^a-z])|中文|普通话/u.test(label)) return 'zh-Hant-Mandarin';
  return '';
}

export function acceptsCaption(playback) {
  const cue = playback.caption;
  if (!cue || /translat(?:ed|ion)|auto.?translat/iu.test(cue.trackId || '')) return false;
  const expected = playback.language?.toLowerCase().split(/[-_]/u)[0];
  const actual = cue.language?.toLowerCase().split(/[-_]/u)[0] || inferCaptionLanguage(playback).split('-')[0];
  if (expected && actual && actual !== expected) return false;
  if (!actual && /^(ja|zh|ko|th)$/u.test(expected) && /^[\p{Script=Latin}\p{P}\p{S}\d\s]+$/u.test(cue.text)) return false;
  return true;
}

export function scriptHint(track) {
  if (track.language) return track.language;
  const title = track.lookupTitle || track.title || '';
  if (KANA.test(title)) return 'ja';
  if (HANGUL.test(title)) return 'ko';
  if (/\p{Script=Thai}/u.test(title)) return 'th';
  return '';
}

export function matchesOriginalScript(text, language) {
  const expected = String(language || '').toLowerCase().split(/[-_]/u)[0];
  if (expected === 'ja') return KANA.test(text) || (/\p{Script=Han}/u.test(text) && !HANGUL.test(text));
  if (expected === 'zh') return /\p{Script=Han}/u.test(text) && !KANA.test(text);
  if (expected === 'ko') return HANGUL.test(text);
  if (expected === 'th') return /\p{Script=Thai}/u.test(text);
  if (expected === 'en') return /\p{Script=Latin}/u.test(text) && !/[\p{Script=Han}\p{Script=Hangul}\p{Script=Thai}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
  return true;
}
