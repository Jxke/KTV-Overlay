import test from 'node:test';
import assert from 'node:assert/strict';
import {lookupKugou} from '../src/core/kugou.js';
import {normalizeYouTubeTrackIdentity} from '../src/core/youtube-track-identity.js';
import {isPlaybackEligible} from '../src/core/playback-filter.js';
test('anime fan upload uses Japanese title, native performer and Japanese timed catalog', async () => {
  const track={title:'Mushoku Tensei Season 3 Opening 3 Full "Song of Light" 光の唄 by Yuiko Ôhara',artist:'MeloFull',source:'youtube',duration:275.681,category:'Entertainment'};
  assert.equal(isPlaybackEligible(track),true);
  const identity=normalizeYouTubeTrackIdentity(track);
  assert.deepEqual(identity,{lookupTitle:'光の唄',lookupArtist:'大原ゆい子'});
  const request=async url=>new Response(JSON.stringify(url.pathname==='/search'?{candidates:[{song:'光の唄',singer:'大原ゆい子',duration:273000,id:'123',accesskey:'test'}]}:
    {content:Buffer.from('[00:07.03]山の上\n[00:12.00]夜が来る\n[00:15.50]月を見た').toString('base64')}));
  const result=await lookupKugou({...track,...identity,language:'ja'},{request});
  assert.equal(result.language,'ja');
  assert.equal(result.lines.length,3);
  assert.equal(result.lines[0].start,7.03);
});
