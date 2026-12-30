// Only use an exact public solo artist page with an explicit singer credit.
// A band, voice number or ambiguous credit has no automatic color.
export function singerFromClaims(claims) {
  const ids = key => (claims?.[key] || []).filter(item => item.rank !== 'deprecated')
    .map(item => item.mainsnak?.datavalue?.value?.id);
  if (!ids('P31').includes('Q5') || !ids('P106').some(id => ['Q177220', 'Q488205'].includes(id))) return '';
  const values = new Set(ids('P21'));
  if (values.size !== 1) return '';
  return values.has('Q6581072') ? 'female' : values.has('Q6581097') ? 'male' : '';
}

export function artistKey(name) {
  const artist = String(name || '').normalize('NFKC').trim();
  if (!artist || artist.length > 120 || /[|/,×&、]|\b(?:feat|ft|with)\b|\s[xX]\s/u.test(artist)) return '';
  return artist;
}

export async function lookupSinger(artist, request = fetch) {
  const name = artistKey(artist);
  if (!name) return '';
  const site = /\p{Script=Hangul}/u.test(name) ? 'kowiki'
    : /[\p{Script=Katakana}\p{Script=Hiragana}]/u.test(name) ? 'jawiki'
    : /\p{Script=Thai}/u.test(name) ? 'thwiki' : /\p{Script=Han}/u.test(name) ? 'zhwiki' : 'enwiki';
  const signal = AbortSignal.timeout(4000);
  const entity = await fetchArtist(name, site, request, signal);
  // Spotify may capitalize the whole byline. Retry only a missing page,
  // never an existing band or ambiguous artist with a similar spelling.
  if (entity && 'missing' in entity && site === 'enwiki' && /^[A-Z]{2,}(?: [A-Z]{2,})+$/.test(name)) {
    const title = name.toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());
    const alternate = await fetchArtist(title, site, request, signal);
    return singerFromClaims(alternate?.claims);
  }
  return singerFromClaims(entity?.claims);
}

async function fetchArtist(name, site, request, signal) {
  const url = new URL('https://www.wikidata.org/w/api.php');
  url.search = new URLSearchParams({ action:'wbgetentities', sites:site, titles:name, props:'claims', format:'json' });
  const response = await request(url, { signal, headers: {
    'User-Agent': 'KTVOverlay/0.5.1 (https://github.com/Jxke)'
  } });
  if (!response.ok || Number(response.headers.get('content-length')) > 1500000) return null;
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    if ((size += bytes.length) > 1500000) return null;
    chunks.push(bytes);
  }
  const items = Object.values(JSON.parse(Buffer.concat(chunks).toString()).entities || {});
  return items.length === 1 ? items[0] : null;
}
