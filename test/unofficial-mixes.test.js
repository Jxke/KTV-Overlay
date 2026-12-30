import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePlayback } from '../src/core/clock.js';
import { cacheKey } from '../src/core/lyrics.js';
import { lookupLrclib } from '../src/core/catalog-search.js';
import { normalizeYouTubeTrackIdentity } from '../src/core/youtube-track-identity.js';
import { isPlaybackEligible } from '../src/core/playback-filter.js';

const mix = { source:'youtube',sourceId:'A-KBmZpDppw',title:'en - 如果這就是愛情, 向思思 - 總會有人【動態歌詞/PinyinLyrics】',
  artist:'Kkbox Music Official',duration:2361,position:71,playing:true,rate:1 };
const chapter = {start:0,end:256,artist:'en',title:'如果這就是愛情'};
test('a captionless 39-minute fan upload finds the first song by title, artist, script and chapter duration', async()=>{
  const play = validatePlayback({...mix,chapter});
  const value = await lookupLrclib(play,{request:async url=>Response.json(
    url.searchParams.get('track_name')==='如果这就是爱情' && url.searchParams.get('artist_name')==='en' ?
      [{trackName:'如果这就是爱情',artistName:'en',duration:259.97,syncedLyrics:'[00:04.00]星光'}]:[])});
  assert.equal(value?.lines.length,1);
  assert.equal(play.duration,256);
  assert.equal(play.position,71);
  assert.equal(isPlaybackEligible(play),true);
});
test('seek into the second track rebases word times, keeps source id and isolates preferences',()=>{
  const play=validatePlayback({...mix,position:260,chapter:{start:256,end:463,title:'總會有人',artist:'向思思'},
    caption:{text:'星光',start:259,end:263,method:'text-track',words:[{text:'星光',start:259,end:263}]}});
  assert.deepEqual([play.title,play.artist,play.position,play.duration,play.caption.words[0].start],['總會有人','向思思',4,207,3]);
  assert.equal(play.sourceId,mix.sourceId);
  assert.notEqual(cacheKey(play),cacheKey({...play,chapterStart:463}));
  assert.throws(()=>validatePlayback({...mix,position:256,chapter}));
  assert.throws(()=>validatePlayback({...mix,source:'spotify',chapter}));
});
test('single-song fan uploads use the credited singer, even when the channel differs',()=>{
  const track={title:'Joji - Die For You (Lyrics)',artist:'Independent fan channel',duration:212,source:'youtube'};
  assert.deepEqual(normalizeYouTubeTrackIdentity(track),{lookupArtist:'Joji',lookupTitle:'Die For You'});
  assert.equal(isPlaybackEligible({...track,title:'Joji - Die For You',category:'Music'}),true);
});
import { resolveVideoSong } from '../src/core/song-chapters.js';
import { lookupKugou } from '../src/core/kugou.js';
import { canPreviewEdit } from '../src/core/align-captions.js';
test('artist-title credits win over fan channel names on plain and Chinese lyric uploads',()=>{
  for (const title of ['向思思 - 總會有人【動態歌詞/PinyinLyrics】','向思思 - 總會有人']) {
    const input = { title,artist:'Music Fan',category:'Music',duration:207,source:'youtube' };
    assert.deepEqual(normalizeYouTubeTrackIdentity(input), {lookupArtist:'向思思',lookupTitle:'總會有人'});
    assert.equal(isPlaybackEligible(input),true);
  }
});
test('saved chapter boundaries match new browser messages and do not leak to other uploads',()=>{
  const sheets = { [mix.sourceId]:{duration:2361,songs:[[0,'en','如果這就是愛情'],[256,'向思思','總會有人'],[463,'Test','Test']] } };
  const play=validatePlayback(mix);
  assert.deepEqual(resolveVideoSong(play,sheets),{...validatePlayback({...mix,chapter}),receivedAt:play.receivedAt});
  assert.equal(resolveVideoSong({...play,position:256},sheets).position,0);
  assert.equal(resolveVideoSong({...play,sourceId:'other'},sheets).title,mix.title);
  assert.equal(resolveVideoSong({...play,duration:100},sheets).title,mix.title);
});
test('a trimmed compilation outro is allowed only if the sung lines fit',()=>{
  const track={source:'youtube',duration:203,chapterStart:1336};
  const alt={catalogDuration:222,lines:[{start:198.95,end:204.95}]};
  assert.equal(canPreviewEdit(alt,track),true);
  assert.equal(canPreviewEdit({...alt,lines:[{start:209,end:214}]},track),false);
  assert.equal(canPreviewEdit(alt,{...track,chapterStart:undefined}),false);
});
test('KuGou checks title, performer and duration before parsing plain timed lyrics',async()=>{
  const track={title:'好戲',artist:'王靖雯',duration:242};
  const request=async url=>{
    if (url.pathname==='/search') {
      assert.equal(url.searchParams.get('keyword'),'王靖雯 - 好戏');
      const match={id:'1',song:'好戏',singer:track.artist,duration:243000,accesskey:'example'};
      return Response.json({candidates:[{...match,id:'2',duration:195000},{...match,id:'3',song:'好戏 (Remix)'},match]});
    }
    assert.equal(url.searchParams.get('id'),'1');
    return Response.json({content:Buffer.from('[00:00.00]作词：Example\n[00:01.00]『酷狗音乐·星曜计划』\n[00:03.00]星光\n[00:05.00]月亮\n[00:07.00]夜空').toString('base64')});
  };
  const result=await lookupKugou(track,{request});
  assert.equal(result.lines.length,3);
  assert.equal(result.source,'kugou');
  assert.equal(await lookupKugou({...track,language:'ja'},{request}),null);
});
test('each song can have its own saved delay without shifting the chapter boundary',()=>{
  const sheets={ [mix.sourceId]:{ duration:2361,songs:[[0,'en','如果這就是愛情',null,1.7],[256,'向思思','總會有人',null,0.55],[463,'Test','Different']] } };
  const play=validatePlayback(mix);
  const scoped=resolveVideoSong(play,sheets);
  assert.equal(scoped.chapterOffset,1.7);
  assert.equal(resolveVideoSong(validatePlayback({...mix,chapter}),sheets).chapterOffset,1.7);
  const later=resolveVideoSong({...play,position:256},sheets);
  assert.equal(later.chapterOffset,0.55);
  assert.equal(later.position,0);
  assert.equal(resolveVideoSong({...play,position:463},sheets).chapterOffset,undefined);
});
import { parseLrc } from '../src/core/lyrics.js';
test('line-only timing does not stretch a short lyric through the instrumental or shift the next entrance',()=>{
  const lyrics=parseLrc('[01:29.67]星光和月光\n[01:48.63]下一句');
  assert.ok(lyrics.lines[0].end <= 95.67);
  assert.equal(lyrics.lines[0].tokens.at(-1).estimatedEnd,lyrics.lines[0].end);
  assert.equal(lyrics.lines[1].start,108.63);
});
