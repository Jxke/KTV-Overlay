import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupSinger, singerFromClaims } from '../src/core/singer-color.js';
const claim = (id, rank='normal') => ({ rank, mainsnak: { datavalue: { value: { id } } } });
const claims = { P31: [claim('Q5')], P106: [claim('Q177220')], P21: [claim('Q6581072'), claim('Q48270','deprecated')] };
test('requires a single explicit solo singer credit and skips deprecated statements', () => {
  assert.equal(singerFromClaims(claims), 'female');
  assert.equal(singerFromClaims({ ...claims, P21:[claim('Q6581097')] }), 'male');
  assert.equal(singerFromClaims({ ...claims, P31:[] }), '');
  assert.equal(singerFromClaims({ ...claims, P106:[] }), '');
  assert.equal(singerFromClaims({ ...claims, P21:[claim('Q6581097'), claim('Q6581072')] }), '');
});
test('all-caps bylines retry a missing page in title case and respect existing band pages', async () => {
  const titles = [];
  const lookup = async url => {
    const name = url.searchParams.get('titles');
    titles.push(name);
    return Response.json({ entities: { Q1: name === 'EXAMPLE ARTIST' ? { missing: '' } :
      name === 'EXAMPLE BAND' ? { claims: { ...claims, P31: [] } } : { claims } } });
  };
  assert.equal(await lookupSinger('EXAMPLE ARTIST', lookup), 'female');
  assert.equal(await lookupSinger('EXAMPLE BAND', lookup), '');
  assert.deepEqual(titles, ['EXAMPLE ARTIST', 'Example Artist', 'EXAMPLE BAND']);
});

test('artist lookup omits collaborative credits and sends only the artist name', async () => {
  const request = async url => {
    assert.equal(url.searchParams.get('titles'),'Example Artist');
    return Response.json({ entities:{Q1:{claims}} });
  };
  assert.equal(await lookupSinger('Example Artist', request),'female');
  assert.equal(await lookupSinger('Example Artist × Another', request),'');
});
