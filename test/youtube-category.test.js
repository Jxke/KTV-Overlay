import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../extension/youtube-category.js', import.meta.url), 'utf8');

function loadCategory(metaContent) {
  const context = {
    document: { querySelector: () => metaContent == null ? null : { getAttribute: name => name === 'content' ? metaContent : null } }
  };
  vm.runInNewContext(source, context);
  return context.KtvYouTubeCategory;
}

test('reads the current video category from YouTube genre metadata', () => {
  assert.equal(loadCategory('Music').readCategory(), 'Music');
  assert.equal(loadCategory('People & Blogs').readCategory(), 'People & Blogs');
});

test('prefers YouTube canonical title metadata over a translated page title', () => {
  const title = 'DAOKO × 米津玄師『打上花火』MUSIC VIDEO';
  const doc = { querySelector: selector => selector === 'meta[itemprop="name"]' ? { getAttribute: () => title } : null };
  assert.equal(loadCategory().readVideoTitle(doc), title);
});

test('uses the current visible video title when YouTube metadata is stale after playlist navigation', () => {
  const stale = 'DAOKO × 米津玄師『打上花火』MUSIC VIDEO';
  const current = 'Pokémon [GOTCHA!] Extended MV | BUMP OF CHICKEN - Acacia (Full Song)';
  const doc = { querySelector: selector => selector === 'meta[itemprop="name"]' ? { getAttribute: () => stale } : null };
  assert.equal(loadCategory().readVideoTitle(doc, current), current);
});

test('fails closed when category metadata is missing and only accepts Music', () => {
  const category = loadCategory(null);
  assert.equal(category.readCategory(), '');
  assert.equal(category.isMusicCategory(category.readCategory()), false);
  assert.equal(category.isMusicCategory('music'), true);
  assert.equal(category.isMusicCategory('Film & Animation'), false);
});
