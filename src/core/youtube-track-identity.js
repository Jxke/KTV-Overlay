const PROMO_SUFFIX = /\s*(?:[|｜–—-]\s*)?(?:\((?:official\s+)?(?:music\s+)?(?:video|audio|full\s+song|lyrics?(?:\s+video)?|visuali[sz]er|performance|mv|4k|hd)[^)]*\)|\[(?:official\s+)?(?:music\s+)?(?:video|audio|full\s+song|lyrics?(?:\s+video)?|visuali[sz]er|performance|mv|4k|hd)[^\]]*\]|(?:official\s+)?(?:music\s+)?(?:video|audio|full\s+song|lyrics?(?:\s+video)?|visuali[sz]er|performance|mv|4k|hd))\s*$/iu;
const MUSIC_UPLOAD_FORMAT = /\b(?:music\s+video|official\s+audio|official\s+video|full\s+song|lyrics?|karaoke|mv)\b/iu;

// Prefer YouTube's explicit song/artist fields when present, otherwise use the
// channel name to disambiguate the two common "artist - song" title orders.
export function normalizeYouTubeTrackIdentity({ title = '', artist = '', lookupTitle = '', lookupArtist = '' } = {}) {
  if (String(lookupTitle).trim() && String(lookupArtist).trim()) {
    return { lookupTitle: String(lookupTitle).trim(), lookupArtist: cleanChannelArtist(lookupArtist) };
  }
  const rawTitle = String(title).trim();
  // Fan uploads often put the translated title in quotes before the native credit.
  const anime = rawTitle.match(/\b(?:opening|ending|op|ed)\s*\d*\s*(?:full(?:\s+version)?)?\s*["“「『]([^"”」』]{1,100})["”」』]\s*([^|｜]{0,100}?)\s+by\s+([^|｜]{1,90})$/iu);
  if (anime) {
    const nativeTitle = anime[2].trim().replace(/^[（(]|[）)]$/gu, '');
    const credit = anime[3].trim();
    const artistKey = credit.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const performer = /^(?:yuiko (?:oh?ara|oohara)|(?:oh?ara|oohara) yuiko)$/u.test(artistKey) ? '大原ゆい子' : credit;
    return { lookupTitle: nativeTitle || anime[1].trim(), lookupArtist: performer };
  }
  const channelArtist = cleanChannelArtist(artist);
  const suffix = rawTitle.split(/[|｜]/u);
  if (suffix.length > 1 && MUSIC_UPLOAD_FORMAT.test(rawTitle)) {
    const credit = cleanPromoTitle(suffix.at(-1)).match(/^(.{1,100}?)\s+[–—-]\s+(.{1,160})$/u);
    if (credit) return { lookupTitle: credit[2].trim(), lookupArtist: cleanChannelArtist(credit[1]) };
  }
  const slashCreditTitle = rawTitle.replace(/^\s*[【［\[][^】］\]]+[】］\]]\s*/u, '');
  const slashCredit = slashCreditTitle.match(/^(.{1,100}?)\s*[／/]\s*([^『「【|｜]+?)(?=[『「【])/u);
  if (slashCredit) return { lookupTitle: slashCredit[1].trim(), lookupArtist: slashCredit[2].trim() };

  const quoted = rawTitle.match(/[『「](.{1,160}?)[』」]/u);
  if (quoted) {
    const beforeTitle = rawTitle.slice(0, rawTitle.indexOf(quoted[0])).trim();
    const separatedCredit = beforeTitle.match(/^(.{1,100}?)\s+[–—-]\s*$/u);
    if (separatedCredit && !/[【】\[\]]/u.test(separatedCredit[1])) {
      return { lookupTitle: quoted[1].trim(), lookupArtist: cleanChannelArtist(separatedCredit[1]) };
    }
    const afterTitle = rawTitle.slice(rawTitle.indexOf(quoted[0]) + quoted[0].length);
    if (beforeTitle && !/[【】\[\]]/u.test(beforeTitle) && /^\s*Music Video\s+[・—-]/iu.test(afterTitle)) {
      return { lookupTitle: quoted[1].trim(), lookupArtist: beforeTitle };
    }
    const performerText = afterTitle.split(/[｜|]/u).at(-1) || '';
    if (channelArtist && PROMO_SUFFIX.test(performerText.trim())) return { lookupTitle: rawTitle, lookupArtist: channelArtist };
    const performer = performerText.match(/^\s*([^（(【［\[]+?)(?=[（(【［\[]|$)/u)?.[1]?.trim();
    if (performer) return { lookupTitle: quoted[1].trim(), lookupArtist: performer };
  }

  const cleanTitle = cleanPromoTitle(rawTitle.replace(/(?:【|\[|（|\()(?=[^】\]）)]*(?:歌詞|歌词|lyrics?|가사|字幕|pinyin|romaji))[^】\]）)]{1,80}[】\]）)]\s*$/iu, '').trim());
  const parts = cleanTitle.split(/\s+[|｜–—-]\s+/u).map(part => part.trim()).filter(Boolean);
  if (MUSIC_UPLOAD_FORMAT.test(rawTitle)) {
    const uploadSegments = cleanTitle.split(/\s+[|｜]\s+/u).map(part => part.trim()).filter(Boolean);
    const creditedTrack = uploadSegments.at(-1)?.match(/^(.{1,100}?)\s+[–—-]\s+(.{1,160})$/u);
    if (creditedTrack) return { lookupTitle: cleanPromoTitle(creditedTrack[2]), lookupArtist: cleanChannelArtist(creditedTrack[1]) };
  }
  if (parts.length === 2 && channelArtist) {
    if (sameArtist(parts[0], channelArtist)) return { lookupTitle: parts[1], lookupArtist: channelArtist };
    if (sameArtist(parts[1], channelArtist)) return { lookupTitle: parts[0], lookupArtist: channelArtist };
    if (/\s+[–—-]\s+/u.test(cleanTitle)) return { lookupTitle: parts[1], lookupArtist: parts[0] };
  }

  return {
    lookupTitle: String(lookupTitle || cleanTitle).trim(),
    lookupArtist: cleanChannelArtist(lookupArtist || artist)
  };
}

function cleanPromoTitle(title) {
  let clean = String(title).trim();
  for (let index = 0; index < 3; index++) {
    const next = clean.replace(PROMO_SUFFIX, '').trim().replace(/[|｜–—-]+$/u, '').trim();
    if (next === clean) break;
    clean = next;
  }
  return clean;
}

function cleanChannelArtist(value) {
  return String(value || '').trim()
    .replace(/\s+-\s+Topic$/iu, '')
    .replace(/\s*VEVO$/iu, '')
    .replace(/\s+(?:Official\s+)?(?:Music\s+)?(?:Channel|Official)$/iu, '')
    .replace(/([\p{Ll}])([\p{Lu}])/gu, '$1 $2')
    .trim();
}

function sameArtist(left, right) {
  return normalizeArtist(left) === normalizeArtist(right);
}

function normalizeArtist(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase()
    .replace(/\s+-\s+topic$/iu, '').replace(/\s*vevo$/iu, '')
    .replace(/[\p{P}\p{S}\s]+/gu, '').trim();
}
