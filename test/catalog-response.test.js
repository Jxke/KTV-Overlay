import test from 'node:test';
import assert from 'node:assert/strict';
import { readCatalogResponse } from '../src/core/catalog-response.js';
import { lookupLrclib } from '../src/core/catalog-search.js';

test('catalog streams preserve split multibyte lyrics at the exact byte limit', async () => {
  const bytes = new TextEncoder().encode('歌詞');
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2));
      controller.enqueue(bytes.slice(2));
      controller.close();
    }
  }));
  assert.equal(await readCatalogResponse(response, bytes.length, 'Test'), '歌詞');
  assert.equal(response.body.locked, false);
});

test('catalog downloads stop at the byte limit with absent, understated or oversized headers', async () => {
  for (const length of [null, '2', '50']) {
    let cancelled = false;
    let reads = 0;
    const response = new Response(new ReadableStream({
      pull(controller) {
        reads++;
        controller.enqueue(new TextEncoder().encode('歌'));
      },
      cancel() { cancelled = true; }
    }, { highWaterMark: 0 }), { headers: length ? { 'Content-Length': length } : {} });
    await assert.rejects(readCatalogResponse(response, 5, 'Test'), /Test response is too large/);
    assert.equal(cancelled, true);
    assert.equal(reads, length === '50' ? 0 : 2);
    assert.equal(response.body.locked, false);
  }
});

test('LRCLIB drops an unread error body while preserving the provider status', async () => {
  let cancelled = false;
  const request = async () => new Response(new ReadableStream({
    cancel() { cancelled = true; }
  }), { status: 503 });
  await assert.rejects(lookupLrclib({ title: 'Song', artist: 'Band', duration: 180 }, { request }),
    { name: 'LookupRequestError', status: 503 });
  assert.equal(cancelled, true);
});
