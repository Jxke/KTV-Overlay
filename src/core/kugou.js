import { simplified } from './lrclib-match.js';
import { parseLrc } from './lyrics.js';

const normalize = name => simplified(String(name || '').normalize('NFKC')).toLowerCase().replace(/[\s\p{P}]/gu, '');
async function requestJson(route, params, request, signal) {
  const url = new URL('https://lyrics.kugou.com/' + route);
  url.search = new URLSearchParams({ ver: '1', ...params });
  const response = await request(url, { signal, redirect: 'error' });
  if (!response.ok) throw new Error('KuGou did not return lyrics.');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > 1_000_000) throw new TypeError('KuGou response too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Request only plain LRC for the matching result.
export async function lookupKugou(track, { signal, request = fetch } = {}) {
  const rawTitle = track.lookupTitle || track.title || '';
  const rawArtist = track.lookupArtist || track.artist || '';
  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
  const japanese = kana.test(rawTitle + rawArtist);
  const title = japanese ? rawTitle : simplified(rawTitle);
  const artist = japanese ? rawArtist : simplified(rawArtist);
  if (!title || !artist || (!japanese && !/\p{Script=Han}/u.test(title + artist)) ||
      (track.language && !(japanese ? /^ja\b/iu : /^zh\b/iu).test(track.language)) ||
      !(track.duration > 0 && track.duration <= 1200)) return null;
  const duration = Math.round(track.duration * 1000);
  const result = await requestJson('search', { man:'yes', client:'pc', keyword:artist + ' - ' + title, duration }, request, signal);
  if (!Array.isArray(result.candidates)) return null;
  const distance = item => Math.abs(item.duration - duration);
  const match = result.candidates.slice(0,50).filter(item => item &&
    normalize(item.song) === normalize(title) && normalize(item.singer) === normalize(artist) &&
    distance(item) <= 5500 && /^\d{1,20}$/.test(item.id) && /^[a-z0-9_-]{1,128}$/i.test(item.accesskey || ''))
    .sort((a,b) => distance(a)-distance(b))[0];
  if (!match) return null;
  const body = await requestJson('download', { client:'pc', id:match.id, accesskey:match.accesskey, fmt:'lrc', charset:'utf8' }, request, signal);
  if (typeof body.content !== 'string') return null;
  const lyrics = parseLrc(Buffer.from(body.content, 'base64').toString('utf8'));
  // A leading sequence of credits is common in this catalog.
  lyrics.lines = lyrics.lines.filter(line => {
    if (line.start >= track.duration) return false;
    if (line.start > 45) return true;
    if (normalize(line.text) === normalize(artist + title) || normalize(line.text) === normalize(title + artist)) return false;
    return !/^(?:.{1,22}[:：]|【.*】|[『「【(（]?(?:酷狗音乐|酷狗音樂|KuGou)|未经|未經|本歌曲|本作品|版权所有|版權所有)/iu.test(line.text);
  });
  if (japanese && lyrics.lines.filter(line => kana.test(line.text)).length < 3) return null;
  if (lyrics.lines.length < 3 || !lyrics.lines.some(line => /\p{Script=Han}/u.test(line.text))) return null;
  return { ...lyrics, title:track.lookupTitle || track.title, artist:track.lookupArtist || track.artist,
    source:'kugou',language:japanese ? 'ja' : 'zh',recordingId:String(match.id),timingProvenance:'KuGou synced lines · estimated word progress' };
}
