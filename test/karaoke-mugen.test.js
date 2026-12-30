import test from 'node:test';
import assert from 'node:assert/strict';
import { createKaraokeMugenProvider } from '../src/core/karaoke-mugen.js';

function response(body, status = 200) {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, text: async () => text };
}

const detail = {
  kid: 'kara-1', titles: { jpn: '残酷な天使のテーゼ', eng: "A Cruel Angel's Thesis" },
  titles_aliases: ['rick roll'], duration: 246,
  singers: [{ name: 'Yoko Takahashi' }], url: 'https://kara.moe/kara/kara-1', attribution: 'Catalog credit',
  lyrics: [{ start: 10, end: 12, text: 'Lyric row', fullText: [
    { text: 'Lyric', tags: [{ k: 50 }] }, { text: ' ', tags: [{ k: 15 }] }, { text: 'row', tags: [{ k: 70 }] }
  ], romanization: 'Line reading' }]
};

test('searches title and artist only, then converts centisecond lyric tags with provenance', async () => {
  const calls = [];
  const provider = createKaraokeMugenProvider({ fetch: async (url, options) => {
    calls.push({ url: new URL(url), options });
    return response(calls.length === 1 ? { content: [{ kid: 'kara-1', titles: detail.titles, titles_aliases: detail.titles_aliases, duration: 246, singers: detail.singers }] } : detail);
  }});
  const controller = new AbortController();
  const result = await provider.lookup({ title: "A Cruel Angel's Thesis", artist: 'Yoko Takahashi', duration: 246, album: 'not searchable', sourceId: 'ignored' }, { signal: controller.signal });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.pathname, '/api/karas/search');
  assert.equal(calls[0].url.origin, 'https://kara.moe');
  assert.equal(calls[0].url.searchParams.get('size'), '20');
  assert.equal(calls[0].url.searchParams.get('filter'), "A Cruel Angel's Thesis Yoko Takahashi");
  assert.equal(calls[1].url.pathname, '/api/karas/kara-1');
  assert.ok(calls.every(call => !call.options.signal.aborted));
  controller.abort();
  assert.ok(calls.every(call => call.options.signal.aborted));
  assert.equal(result.source, 'karaoke-mugen');
  assert.equal(result.sourceUrl, detail.url);
  assert.equal(result.attribution, 'Catalog credit');
  assert.equal(result.lines[0].text, 'Lyric row');
  assert.deepEqual(result.lines[0].tokens.map(({ text, start, end, reading }) => [text, start, end, reading]), [
    ['Lyric ', 10, 10.5, ''], ['row', 10.65, 11.35, '']
  ]);
  assert.equal(result.lines[0].reading, 'Line reading');
  assert.equal(result.catalog.titles_aliases[0], 'rick roll');
  assert.equal(result.catalog.singers[0], 'Yoko Takahashi');
  assert.equal(result.timingGranularity, 'token');
});

test('rejects false title alias using singer and duration confidence checks', async () => {
  for (const track of [
    { title: 'rick roll', artist: 'Rick Astley', duration: 246 },
    { title: 'rick roll', artist: 'Yoko Takahashi', duration: 213 }
  ]) {
    let calls = 0;
    const provider = createKaraokeMugenProvider({ baseUrl: 'https://km.example', fetch: async () => {
      calls++;
      return response(calls === 1 ? { content: [{ kid: 'kara-1', titles: detail.titles, titles_aliases: detail.titles_aliases, duration: 246, singers: detail.singers }] } : detail);
    }});
    assert.equal(await provider.lookup(track), null);
    assert.equal(calls, 1);
  }
});

test('bounds response bodies and rejects invalid timing tags', async () => {
  const oversized = createKaraokeMugenProvider({ maxResponseBytes: 1, baseUrl: 'https://km.example', fetch: async () => response([]) });
  await assert.rejects(oversized.lookup({ title: 'Song', artist: 'Artist', duration: 120 }), /large/i);

  const invalid = structuredClone(detail);
  invalid.lyrics[0].fullText[1].tags[0].k = -1;
  const provider = createKaraokeMugenProvider({ baseUrl: 'https://km.example', fetch: async url =>
      response(new URL(url).pathname.endsWith('/search') ? { content: [{ kid: 'kara-1', titles: detail.titles, titles_aliases: detail.titles_aliases, duration: 246, singers: detail.singers }] } : invalid)
  });
  await assert.rejects(provider.lookup({ title: "A Cruel Angel's Thesis", artist: 'Yoko Takahashi', duration: 246 }), /timing/i);
});

test('accepts real catalog singer groups and marks romanized Japanese lyrics', async () => {
  const groupDetail = {
    kid: 'group-1', titles: { eng: 'Acacia', jpn: 'アカシア' }, duration: 156,
    singers: [], singergroups: [{ name: 'BUMP OF CHICKEN' }], langs: [{ name: 'jpn' }],
    authors: [{ name: 'Example author' }], repository: 'kara.moe', versions: [],
    lyrics: [{ start: 1, end: 3, text: 'A ka shi a', fullText: [
      { text: 'A', tags: [{ k: 20 }] }, { text: ' ', tags: [{ k: 5 }] },
      { text: 'ka', tags: [{ k: 30 }] }, { text: ' shi a', tags: [{ k: 40 }] }
    ] }]
  };
  const provider = createKaraokeMugenProvider({ fetch: async url =>
    response(new URL(url).pathname.endsWith('/search') ? { content: [groupDetail] } : groupDetail)
  });
  const result = await provider.lookup({ title: 'Acacia', artist: 'BUMP OF CHICKEN', duration: 156 });
  assert.equal(result.romanizedOnly, true);
  assert.equal(result.language, 'jpn');
  assert.equal(result.artist, 'BUMP OF CHICKEN');
  assert.equal(result.lines[0].tokens.map(t => t.text).join(''), groupDetail.lyrics[0].text);
  assert.equal(result.lines[0].textJoin, 'source');
  assert.match(result.attribution, /Example author/);
  groupDetail.lyrics[0].text = '日本語';
  groupDetail.lyrics[0].fullText = [{ text: '日本語', tags: [{ k: 80 }] }];
  assert.equal((await provider.lookup({ title: 'Acacia', artist: 'BUMP OF CHICKEN', duration: 156 })).romanizedOnly, false);
});

test('rejects catalog versions when the requested title does not identify the version', async () => {
  const versioned = { ...detail, versions: [{ name: 'Instrumental' }] };
  const provider = createKaraokeMugenProvider({ fetch: async () => response({ content: [versioned] }) });
  assert.equal(await provider.lookup({ title: "A Cruel Angel's Thesis", artist: 'Yoko Takahashi', duration: 246 }), null);
});
