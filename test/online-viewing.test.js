'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {boot,hash} = require('./helpers/models');
const {key,normalize} = require('../work/test-models/src/app/services/history');
const {onlineKey,qualityFor,onlineTitle} = require('../work/test-models/src/app/services/online');
const {trackScope} = require('../work/test-models/src/app/player/track-preferences');

const first = 903587014025;
const ref = {provider:'jellyfin', id:'0123456789ab.7'};
const entry = (online = ref, fileId = first, position=38) => ({
  source:'online', online, fileId, position, duration:100, link:onlineKey(online), hash:'',
  title:'Episode', torrentTitle:'Demo', fileName:'Episode', updated:1000,
});
const episode = (season,n) => ({id:first+n, season, path:'Season '+season+'/Episode '+n,length:0});
const series = {title:'Demo',isSeries:true,year:'2024',files:[
  episode(0,5),episode(1,1),episode(1,2),episode(2,0),episode(2,4),
]};

test('online search bounds catalog aliases and rejects sensitive or incomplete input',()=>{
  assert.equal(onlineTitle('  Big  Buck \n Bunny '),'Big Buck Bunny');
  assert.equal(onlineTitle('а'.repeat(159)+'🌖'),'а'.repeat(159));
  for(const value of ['https://example.test/', 'magnet:?xt=urn:abc', 'x', undefined])
    assert.equal(onlineTitle(value),'');
});

test('history and track preferences separate providers and reject temporary URLs',()=>{
  const items = ['jellyfin','emby','archive','culture','anilibria'].map(provider=>entry({provider,id:'1'}));
  items.push({...entry(),source:'filmix',filmixId:1,link:'filmix:1',online:undefined},
    {...entry(),source:undefined,hash,link:'magnet:?xt=urn:btih:'+hash,online:undefined});
  assert.equal(new Set(items.map(key)).size,items.length);
  assert.equal(new Set(items.map(trackScope)).size,items.length);
  const invalid = [
    {...entry(),link:'/online-stream/library/private'},
    {...entry(),online:null},entry({provider:'bad',id:'1'}),
    entry({provider:'archive',id:'../../malformed'}),
    entry(ref,2**53),entry(ref,.5),entry(ref,0),{...entry(),downloadId:'secret'},
  ];
  assert.deepEqual(normalize([...invalid,...items,items[0]]),items);
});

test('quality caps select only existing renditions, leave automatic choice to the source',()=>{
  const file = {qualities:[480,1080,720]};
  assert.equal(qualityFor(file,0),0);
  assert.equal(qualityFor(file,800),720);
  assert.equal(qualityFor(file,360),480);
  assert.equal(qualityFor(file,2160),1080);
  assert.equal(qualityFor({},1080),0);
  assert.deepEqual(file.qualities,[480,1080,720]);
});

test('online seasons default to the last viewed episode and never cross into specials or another account', t=>{
  const h=boot(t,[entry({...ref,id:'1234567890ab.7'},first+1),entry(ref,first,99)]);
  h.app.view='online';
  h.app.openOnlineFiles(ref,'Demo');
  h.reply('online/post',series);
  assert.deepEqual(h.screen.seasons,[1,2,0]);
  assert.equal(h.screen.onlineSeason,2);
  assert.equal(h.screen.suggestion.file.id,first+4);
  assert.equal(h.player.playing,null);
  h.screen.setFilter('season','1');
  assert.equal(h.screen.suggestion,undefined);
  h.screen.setFilter('season','0');
  assert.deepEqual(h.app.files.map(f=>f.id),[first+5]);
  h.screen.save(h.app.files[0]);
  assert.equal(h.requests.length,1);
});

test('Android resumes large stable IDs, asks for a fresh stream per episode and stores no grants', t=>{
  const calls=[];
  const h=boot(t,[entry()],{play(...args){calls.push(args);}});
  h.app.view='history';
  h.app.resume(h.app.history()[0]);
  h.reply('online/post',series);
  h.advance(100);
  assert.deepEqual(h.requests.at(-1).body,{...ref,fileId:first,quality:0});
  h.reply('online/play',{url:'/online-stream/library/first-grant'});
  assert.equal(calls[0][2],38);
  assert.equal(calls[0][6],onlineKey(ref));
  assert.deepEqual(JSON.parse(calls[0][5]).map(ep=>ep.id),[first,first+4]);
  h.player.nativePlayback({token:calls[0][4],position:52,duration:100,closed:true,nextFileId:first+4});
  h.advance(100);
  h.reply('online/play',{url:'/online-stream/library/next-grant'});
  assert.equal(calls[1][2],0);
  assert.equal(calls[1][6],calls[0][6]);
  assert.match(calls[1][0],/next-grant/);
  h.player.nativePlayback({token:calls[1][4],position:43,duration:100,closed:true});
  assert.equal(h.app.history()[1].position,52);
  assert.doesNotMatch(h.stored['tw-history'],/grant|online-stream/);
  h.app.back();
  assert.equal(h.app.view,'history');
  assert.deepEqual(h.requests.map(r=>r.route.split('?')[0]),['online/post','online/play','online/play']);
});

test('outdated playback grants cannot start late and the player cancels loading when leaving',t=>{
  const h=boot(t);
  h.app.view='online';
  h.app.openOnlineFiles({provider:'anilibria',id:'22'},'Show');
  h.reply('online/post',{...series, files:[
    {...episode(1,1),qualities:[1080,720,480]},
    {...episode(1,2),qualities:[1080,480]},
  ]});
  h.screen.setFilter('quality','720');
  h.player.selectFile(h.app.files[0]);
  h.advance(100);
  assert.equal(h.requests.at(-1).body.quality,720);
  h.player.selectFile(h.app.files[1]);
  h.advance(100);
  assert.equal(h.requests.at(-1).body.quality,480);
  h.reply('online/play',{url:'/online-stream/public/old.m3u8'});
  assert.equal(h.video.src,'');
  h.reply('online/play',{url:'/online-stream/public/current.m3u8'});
  assert.match(h.video.src,/current/);
  h.ready(72);
  h.app.navigate('home');
  assert.equal(h.player.playing,null);
  assert.equal(h.app.history()[0].quality,720);
  assert.equal(h.app.history()[0].position,72);
  assert.doesNotMatch(h.stored['tw-history'],/m3u8/);
});

test('an expired library session gives a meaningful error and never falls back to a torrent', t=>{
  const h=boot(t,[entry()]);
  h.app.view='history';
  h.app.resume(h.app.history()[0]);
  h.reply('online/post',undefined,new Error('Подключите Jellyfin в настройках.'));
  assert.match(h.screen.error,/Подключите Jellyfin/);
  assert.equal(h.player.playing,null);
  h.screen.load();
  h.reply('online/post',{...series,files:[episode(1,2)]});
  assert.equal(h.player.playing,null);
  assert.match(h.app.toastText,/больше нет/);
  assert.equal(h.app.history()[0].position,38);
  h.player.selectFile(h.app.files[0]);
  h.advance(100);
  h.reply('online/play',undefined,new Error('Видео больше недоступно'));
  assert.equal(h.player.playing.failed,true);
  assert.match(h.player.status,/недоступно/);
  assert.ok(h.requests.every(req=>req.route.startsWith('online/')));
});
