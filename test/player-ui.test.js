'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {boot,files,hash}=require('./helpers/models');
function item(id,position,duration=1000,extra={}){return{hash,fileId:id,title:'Episode',fileName:files[id-1].path,torrentTitle:'Series',link:'magnet:?xt=urn:btih:'+hash,position,duration,...extra};}
function onlinePost(){return{title:'Online Series',maxQuality:720,voices:['Dub','Original'],seasons:[1,2],isSeries:true,files:[{id:10001,path:'Сезон 1/Серия 1',season:1,voice:'Dub',qualities:[720,480]},{id:10002,path:'Сезон 1/Серия 2',season:1,voice:'Dub',qualities:[720,480]},{id:10001,path:'Сезон 1/Серия 1',season:1,voice:'Original',qualities:[720]},{id:20001,path:'Сезон 2/Серия 1',season:2,voice:'Dub',qualities:[720]}]};}
test('history keeps the playback identity when page data switches to another source',t=>{
 const h=boot(t);h.play();h.video.currentTime=222;h.app.source='filmix';h.app.hash='';h.app.filmixId=42;h.app.torrent={title:'Different movie'};h.app.originalLink='filmix:42';h.player.saveHistory();
 const saved=h.app.history();assert.equal(saved.length,1);assert.equal(saved[0].hash,hash);assert.equal(saved[0].source,undefined);assert.equal(saved[0].filmixId,undefined);assert.equal(saved[0].torrentTitle,'Series');assert.equal(saved[0].position,222);assert.match(saved[0].link,/^magnet:/);
});
test('Filmix requests and progress use the selected playback rather than later page data',t=>{
 const h=boot(t);h.app.source='filmix';h.app.filmixId=42;h.app.filmixQuality=720;h.app.originalLink='filmix:42';h.app.torrent={title:'Original movie'};
 const file={id:10001,path:'Сезон 1/Серия 1',season:1,voice:'Dub',qualities:[720,480]};h.player.play(file);
 h.app.source='torrent';h.app.hash='f'.repeat(40);h.app.filmixId=99;h.app.filmixQuality=480;h.app.torrent={title:'Other movie'};h.app.originalLink='other-link';h.advance(100);
 const request=h.requests.find(r=>r.route==='filmix/play');assert.equal(request.body.id,42);assert.equal(request.body.quality,720);h.reply('filmix/play',{url:'/original-filmix'});h.ready(321);h.player.saveHistory();
 const saved=h.app.history()[0];assert.equal(saved.source,'filmix');assert.equal(saved.filmixId,42);assert.equal(saved.torrentTitle,'Original movie');assert.equal(saved.link,'filmix:42');assert.equal(saved.quality,720);assert.equal(saved.position,321);
});
test('leaving playback stops the player and prevents late requests from reopening it',t=>{
 const h=boot(t);h.play();h.video.currentTime=234;h.app.navigate('catalog');assert.equal(h.player.playing,null);assert.equal(h.player.visible,false);assert.equal(h.video.paused,true);assert.equal(h.app.history()[0].position,234);h.reply('preload',null,new Error('late failure'));h.advance(10000);assert.equal(h.player.playing,null);
});
test('controls hide after seeking and recover without a playing event',t=>{
 const h=boot(t);h.play();h.player.seek(100);h.advance(250);h.video.readyState=2;h.advance(5000);assert.equal(h.player.overlay,true);
 h.video.readyState=4;h.video.emit('seeked');h.advance(5000);assert.equal(h.player.overlay,false);
});
test('time updates and pointer jitter do not keep controls visible; pause keeps them visible',t=>{
 const h=boot(t);h.play();h.player.onMouseMove({clientX:100,clientY:100});h.advance(3000);h.video.emit('timeupdate');h.player.onMouseMove({clientX:102,clientY:101});h.advance(2000);assert.equal(h.player.overlay,false);
 h.video.pause();h.advance(6000);assert.equal(h.player.overlay,true);
});
test('episode picker contains only siblings and switching saves outgoing progress and resumes the next file',t=>{
 const h=boot(t,[item(2,300)]);h.play();h.video.currentTime=180;h.key(40);assert.deepEqual(h.player.episodeFiles.map(f=>f.id),[1,2]);
 h.player.selectEpisode(h.player.episodeFiles[1]);assert.equal(h.app.history().find(f=>f.fileId===1).position,180);assert.equal(h.player.playing.file.id,2);h.advance(100);h.ready(0,'loadedmetadata');assert.equal(h.video.currentTime,300);
});
test('torrent labels are display names only in the player, episode list and history', t => {
  const h = boot(t);
  const [first, second] = h.app.files;
  first.episodeLabel = 'Серия 1';
  second.path = 'Season 1\\Extra.mkv';
  h.player.play(first);
  h.advance(100);
  h.ready(180);
  h.app.source = 'filmix';
  h.key(40);
  assert.equal(h.player.title, 'Серия 1');
  assert.deepEqual(h.player.episodeFiles.map(f => h.player.episodeTitle(f)), ['Серия 1', 'Extra.mkv']);
  assert.equal(first.path, files[0].path);
  h.app.source = 'torrent';
  h.player.selectEpisode(second);
  assert.equal(h.player.title, 'Extra.mkv');
  const saved = JSON.parse(h.stored['tw-history']).find(f => f.fileId === first.id);
  assert.equal(saved.episodeLabel, 'Серия 1');
  assert.equal(saved.title, 'Episode 01.mkv');
  assert.equal(saved.fileName, files[0].path);
  assert.equal(saved.position, 180);
});
test('an offline torrent keeps the downloaded identity alongside its episode label', t => {
  const h = boot(t);
  const file = { ...files[0], episodeLabel: 'Серия 1' };
  const identity = item(1, 0, 1000, { title: 'Original download title' });
  h.player.play(file, 0, { id: 'offline', identity, url: '/download-media/offline' });
  assert.equal(h.player.title, 'Серия 1');
  const saved = h.app.history()[0];
  assert.equal(saved.episodeLabel, 'Серия 1');
  assert.equal(saved.title, identity.title);
  assert.equal(saved.fileName, identity.fileName);
  assert.equal(saved.downloadId, 'offline');
  assert.equal(identity.episodeLabel, undefined);
});
for (const source of ['filmix', 'online']) test(source + ' keeps the original episode title', t => {
  const h = boot(t);
  h.app.source = source;
  h.app.filmixId = 42;
  h.app.onlineRef = { provider: 'archive', id: 'series' };
  h.app.originalLink = source === 'filmix' ? 'filmix:42' : 'online:archive:series';
  const file = { ...files[0], episodeLabel: 'Серия 1' };
  h.player.play(file);
  h.app.source = 'torrent';
  assert.equal(h.player.title, 'Episode 01.mkv');
  assert.equal(h.player.episodeTitle(file), 'Episode 01.mkv');
  assert.equal(h.app.history()[0].episodeLabel, undefined);
});
test('episode picker auto hides; Back closes picker and settings before exiting playback',t=>{
 const h=boot(t);h.play();h.key(40);h.advance(5000);assert.equal(h.player.episodesOpen,false);
 h.key(40);h.key(461);assert.ok(h.player.playing);assert.equal(h.player.episodesOpen,false);h.key(38);assert.equal(h.player.optionsOpen,true);h.key(461);assert.ok(h.player.playing);h.key(461);assert.equal(h.player.playing,null);
});
test('progress distinguishes partial, complete and unwatched files; ended records completion',t=>{
 const h=boot(t,[item(1,250),item(2,960)]);assert.deepEqual(files.map(f=>h.app.fileProgress(f)),[25,100,0]);h.play();h.video.currentTime=1000;h.video.emit('ended');assert.equal(h.app.history().find(f=>f.fileId===1).completed,true);assert.equal(h.player.playing,null);
});
test('episode switches cancel old deadlines and late preload failures',t=>{
 const h=boot(t);h.play();h.advance(10000);h.player.selectFile(files[1]);const current=h.player.playing;h.reply('preload',null,new Error('old error'));assert.doesNotMatch(h.player.status,/old error/);h.advance(100);h.ready();h.advance(50000);assert.equal(h.player.playing,current);assert.equal(current.failed,undefined);
});
test('Filmix uses the shared player without TorrServer and stores stable history links',t=>{
 const h=boot(t);h.app.openFilmix(42,'Online');h.reply('filmix/post',onlinePost());assert.equal(h.app.files.length,2);h.player.selectFile(h.app.files[0]);h.advance(100);assert.equal(h.requests.find(r=>r.route==='filmix/play').body.quality,720);h.reply('filmix/play',{url:'/filmix-stream/temporary-grant'});h.ready(120);h.player.stop();assert.equal(h.app.history()[0].source,'filmix');assert.equal(h.app.history()[0].link,'filmix:42');assert.equal(h.stored['tw-history'].includes('temporary-grant'),false);assert.equal(h.requests.some(r=>/^(preload|status)/.test(r.route)),false);
});
test('Filmix resume renews the stream, restores voice/season/position and ignores late playback responses',t=>{
 const h=boot(t);h.app.resume({source:'filmix',filmixId:42,fileId:20001,season:2,voice:'Dub',quality:720,position:330});h.reply('filmix/post',onlinePost());assert.equal(h.player.playing.file.id,20001);h.advance(100);h.reply('filmix/play',{url:'/renewed'});h.ready(0,'loadedmetadata');assert.equal(h.video.currentTime,330);h.player.stop();h.player.play(h.app.files[0],330);h.advance(100);h.player.stop();h.reply('filmix/play',{url:'/too-late'});assert.equal(h.player.playing,null);assert.notEqual(h.video.src,'/too-late');
});
test('Filmix filters share progress across translations and fall back to an available voice',t=>{
 const h=boot(t,[{source:'filmix',filmixId:42,fileId:10001,position:500,duration:1000,title:'Episode',link:'filmix:42'}]);h.app.openFilmix(42,'Online');h.reply('filmix/post',onlinePost());h.screen.setFilter('voice','Original');assert.equal(h.app.files.length,1);assert.equal(h.app.fileProgress(h.app.files[0]),50);h.screen.setFilter('season','2');assert.equal(h.app.files[0].id,20001);assert.equal(h.app.filmixVoice,'Dub');
});
for(const [setting,step] of [[undefined,30],[10,10],[75,75],[0,30]]) test('media and arrow keys honor seek setting '+setting,t=>{
 const h=boot(t);h.app.config={seekStep:setting};h.play();for(const [code,direction]of[[37,-1],[39,1],[412,-1],[417,1]]){h.video.currentTime=100;h.player.seekControl.cancel();h.key(code);assert.equal(h.player.seekControl.target(),100+direction*step);h.advance(250);assert.equal(h.video.currentTime,100+direction*step);}
});
test('player options cycle fit modes without pausing or seeking and skip unavailable audio', t => {
  const h = boot(t);
  h.root.clientWidth = 1920;
  h.root.clientHeight = 1080;
  h.video.videoWidth = 1440;
  h.video.videoHeight = 1080;
  h.play();
  h.key(38);
  assert.equal(h.player.optionsOpen, true);
  assert.equal(h.player.audioDisabled, true);
  const style = h.video.style;
  h.player.cycleFit();
  assert.equal(style.transform, 'none');
  assert.ok(Math.abs(parseFloat(style.height) - 400 / 3) < .001);
  assert.ok(Math.abs(parseFloat(style.top) + 50 / 3) < .001);
  h.player.cycleFit();
  assert.equal(style.transform, 'scale(1, 0.75)');
  h.player.cycleFit();
  assert.equal(style.transform, 'none');
  assert.deepEqual([style.width, style.height, style.left, style.top], ['133%', '133%', '-16.5%', '-16.5%']);
  assert.equal(h.video.paused, false);
  h.video.pause();
  h.player.cycleFit();
  assert.equal(style.transform, 'none');
  assert.deepEqual([style.width, style.height, style.left, style.top], ['', '', '', '']);
  assert.equal(h.video.paused, true);
  assert.equal(h.video.currentTime, 100);
});
test('fit follows video metadata, video size changes and screen dimensions', t => {
  const h = boot(t);
  h.root.clientWidth = 1920;
  h.root.clientHeight = 1080;
  h.play();
  const style = h.video.style;
  h.player.cycleFit();
  assert.equal(style.transform, 'none');
  h.video.videoWidth = 2880;
  h.video.videoHeight = 1080;
  h.video.emit('loadedmetadata');
  assert.deepEqual([style.width, style.left], ['150%', '-25%']);
  h.player.cycleFit();
  assert.equal(style.transform, 'scale(0.6666666666666666, 1)');
  h.video.videoWidth = 1440;
  h.video.emit('resize');
  assert.deepEqual([style.width, style.left], ['', '']);
  assert.equal(style.transform, 'scale(1, 0.75)');
  h.root.clientWidth = 1440;
  h.player.updateOptions();
  assert.deepEqual([style.height, style.top], ['', '']);
  assert.equal(style.transform, 'scale(1, 1)');
});
function lgPlayer(t) {
  const h = boot(t);
  h.app.config = { webosVideoFit: true };
  Object.assign(h.root, { clientWidth: 1920, clientHeight: 1080 });
  Object.assign(h.video, { mediaId: '_movie', videoWidth: 3840, videoHeight: 2160 });
  return h;
}
test('LG serializes remote mode changes and ignores stale replies after switching episodes', t => {
  const h = lgPlayer(t);
  const fits = () => h.requests.filter(r => r.route === 'video-fit').map(r => r.body);
  h.play();
  h.advance(500);
  assert.deepEqual(fits(), []);
  h.player.cycleFit();
  h.advance(300);
  h.player.cycleFit();
  h.player.cycleFit();
  h.advance(500);
  assert.deepEqual(fits().map(f => f.mode), ['cover']);
  h.reply('video-fit', {returnValue:true});
  h.advance(300);
  assert.deepEqual(fits().map(f => f.mode), ['cover', 'zoom']);
  h.player.selectFile(files[1]);
  h.advance(100);
  h.video.mediaId = '_second';
  h.ready(0, 'loadedmetadata');
  h.reply('video-fit', null, new Error('old session'));
  h.advance(300);
  assert.equal(fits().at(-1).mediaId, '_second');
  assert.equal(fits().at(-1).mode, 'zoom');
  h.reply('video-fit', {returnValue:true});
  h.video.videoWidth = 2880;
  h.video.emit('resize');
  h.advance(300);
  assert.equal(fits().at(-1).videoWidth, 2880);
  h.reply('video-fit', {returnValue:true});
  h.player.cycleFit();
  h.player.stop();
  h.advance(500);
  assert.equal(fits().length, 4);
});
test('LG falls back to CSS when the native display command is unavailable', t => {
  const h = lgPlayer(t);
  h.play();
  h.video.pause();
  for (let i = 0; i < 3; i++) h.player.cycleFit();
  h.advance(300);
  const style = h.video.style;
  assert.deepEqual([style.width, style.height, style.left, style.top], ['', '', '', '']);
  h.reply('video-fit', null, new Error('not supported'));
  assert.deepEqual([style.width, style.height, style.left, style.top], ['133%', '133%', '-16.5%', '-16.5%']);
  assert.equal(style.objectFit, '');
  assert.equal(h.video.paused, true);
  assert.equal(h.video.currentTime, 100);
  h.player.updateOptions();
  h.advance(500);
  assert.equal(h.requests.filter(r => r.route === 'video-fit').length, 1);
});
test('LG reapplies a zoom chosen while buffering once the first frame loads', t => {
  const h = lgPlayer(t);
  h.player.play(files[0]);
  h.advance(100);
  h.ready(0, 'loadedmetadata');
  h.video.readyState = 1;
  h.video.emit('waiting');
  for (let i = 0; i < 3; i++) h.player.cycleFit();
  h.advance(300);
  h.reply('video-fit', {returnValue:true});
  h.ready(0, 'loadeddata');
  h.video.emit('playing');
  h.advance(300);
  const modes = h.requests.filter(r => r.route === 'video-fit').map(r => r.body.mode);
  assert.deepEqual(modes, ['zoom', 'zoom']);
});
test('audio selects a specific track, the yellow shortcut wraps, and Back closes settings',t=>{
 const h=boot(t);h.play();h.video.audioTracks=[{enabled:true,label:'Russian'},{enabled:false,label:'Dub'},{enabled:false,label:'Original'}];
 h.player.updateOptions();assert.deepEqual(h.player.audioOptions.map(track=>track.label),['Russian','Dub','Original']);
 h.player.chooseAudioTrack(2);assert.deepEqual(h.video.audioTracks.map(track=>track.enabled),[false,false,true]);assert.equal(h.player.audioSelection,2);
 h.key(405);assert.equal(h.player.audioSelection,0);h.key(38);h.key(461);assert.ok(h.player.playing);assert.equal(h.player.optionsOpen,false);
});
test('track switching failures keep playback running and episode changes close options',t=>{
 const h=boot(t);h.play();h.video.audioTracks=[{enabled:true},{}];Object.defineProperty(h.video.audioTracks[1],'enabled',{set(){throw new Error('Unsupported');}});h.player.updateOptions();h.player.chooseAudioTrack(1);assert.ok(h.player.playing);assert.equal(h.player.audioSelection,0);assert.match(h.app.toastText,/не поддерживает/);h.key(38);h.player.selectFile(files[1]);assert.equal(h.player.optionsOpen,false);
});
test('native Android playback bypasses video, preserves resume and saves progress',t=>{
 const calls=[];const h=boot(t,[],{play(...args){calls.push(args);}});h.player.play(files[0],125);h.advance(100);assert.equal(calls[0][2],125);assert.equal(calls[0][3],30);assert.equal(h.video.src,'');const token=calls[0][4];h.player.nativePlayback({token:'stale',position:10,duration:1000,closed:true});assert.ok(h.player.playing);h.player.nativePlayback({token,position:300,duration:1000,closed:true});assert.equal(h.player.playing,null);assert.equal(h.app.history()[0].position,300);
});
test('Filmix native playback renews its grant and records completion',t=>{
 const calls=[];const h=boot(t,[],{play(...args){calls.push(args);}});h.app.openFilmix(42,'Online');h.reply('filmix/post',onlinePost());h.player.selectFile(h.app.files[0]);h.advance(100);h.reply('filmix/play',{url:'/grant'});assert.equal(calls[0][0],'/grant');h.player.nativePlayback({token:calls[0][4],position:1000,duration:1000,completed:true,closed:true});assert.equal(h.app.history()[0].completed,true);
});
function timeline(h){return{id:'player-timeline',focus(){h.document.activeElement=this;},getBoundingClientRect(){return{left:0,width:1000};},setPointerCapture(){},releasePointerCapture(){}};}
function pointer(target,type,x){return{currentTarget:target,type,clientX:x,pointerId:1,button:0,isPrimary:true,preventDefault(){},stopPropagation(){}};}
test('touch dragging previews until release and time updates preserve the preview',t=>{
 const h=boot(t);h.play();const bar=timeline(h);h.player.onPointer(pointer(bar,'pointerdown',250));h.player.onPointer(pointer(bar,'pointermove',700));assert.equal(h.video.currentTime,100);assert.equal(h.player.position,700);h.video.emit('timeupdate');assert.equal(h.player.position,700);h.player.onPointer(pointer(bar,'pointerup',800));h.advance(250);assert.equal(h.video.currentTime,800);
});
test('cancelling a touch drag restores position without seeking',t=>{
 const h=boot(t);h.play();const bar=timeline(h);h.player.onPointer(pointer(bar,'pointerdown',700));h.player.onPointer(pointer(bar,'pointercancel',700));assert.equal(h.player.position,100);h.advance(300);assert.equal(h.video.currentTime,100);
});
test('Android receives sibling titles and switches by ID while preserving progress', t => {
  const calls = [];
  const h = boot(t, [item(2, 230)], { play(...args) { calls.push(args); } });
  h.app.files[0].episodeLabel = 'Серия 1';
  h.app.files[1].episodeLabel = 'Серия 2';
  h.app.files.push({ id: 7, path: 'Season 1\\Extra.mkv', length: 500 });
  h.player.play(h.app.files[0]);
  h.advance(100);
  assert.equal(calls[0][1], 'Серия 1');
  assert.deepEqual(JSON.parse(calls[0][5]), [
    { id: 1, title: 'Серия 1', current: true },
    { id: 2, title: 'Серия 2', current: false },
    { id: 7, title: 'Extra.mkv', current: false },
  ]);
  h.player.nativePlayback({ token: calls[0][4], position: 180, duration: 1000, closed: true, nextFileId: 2 });
  h.advance(100);
  assert.equal(calls[1][1], 'Серия 2');
  assert.equal(calls[1][2], 230);
  assert.equal(calls[0][6], 'torrent:' + hash);
  assert.equal(calls[1][6], calls[0][6]);
  const saved = h.app.history().find(f => f.fileId === 1);
  assert.equal(saved.position, 180);
  assert.equal(saved.episodeLabel, 'Серия 1');
  assert.equal(saved.title, 'Episode 01.mkv');
});

test('subtitles select a track or off without affecting playback or metadata',t=>{
 const h=boot(t);h.play();h.video.currentTime=123;h.video.paused=true;
 h.video.textTracks=[{kind:'metadata',mode:'hidden'},
 {kind:'subtitles',label:'Русские',language:'ru',mode:'disabled'},
 {kind:'captions',label:'English SDH',language:'en',mode:'disabled'}];
 h.player.updateOptions();assert.equal(h.player.subtitleDisabled,false);assert.match(h.player.subtitleLabel,/выключены/);
 assert.deepEqual(h.player.subtitleOptions.map(track=>track.label),['Выключены','Русские','English SDH']);
 h.player.subtitleTrack(1);assert.equal(h.video.textTracks[2].mode,'showing');assert.equal(h.player.subtitleSelection,1);
 h.player.subtitleTrack(0);assert.equal(h.video.textTracks[2].mode,'disabled');assert.equal(h.video.textTracks[1].mode,'showing');assert.match(h.player.subtitleLabel,/Русские/);
 h.player.subtitleTrack(-1);assert.equal(h.video.textTracks[1].mode,'disabled');assert.match(h.player.subtitleLabel,/выключены/);
 assert.equal(h.video.textTracks[0].mode,'hidden');assert.equal(h.video.currentTime,123);assert.equal(h.video.paused,true);
});
test('a single default subtitle track can be turned off; late tracks respect the current selection',t=>{
 const h=boot(t);h.play();h.video.textTracks=[{kind:'subtitles',language:'en',mode:'showing'}];
 h.player.updateOptions();assert.equal(h.player.subtitleDisabled,false);h.player.subtitleTrack(-1);assert.equal(h.video.textTracks[0].mode,'disabled');
 h.video.textTracks.push({kind:'subtitles',language:'ru',mode:'showing'});h.player.updateOptions();assert.ok(h.video.textTracks.every(t=>t.mode==='disabled'));
 h.player.subtitleTrack(0);assert.equal(h.video.textTracks[0].mode,'showing');
});
test('explicitly disabled subtitles stay off after an episode ends and when tracks arrive late',t=>{
 const h=boot(t);h.play();h.video.textTracks=[{kind:'subtitles',label:'English',mode:'showing'}];
 h.player.subtitleTrack(-1);h.video.emit('ended');assert.equal(h.player.playing,null);
 h.player.selectFile(files[1]);h.advance(100);h.video.textTracks=[];h.ready(0,'loadedmetadata');
 const track={kind:'subtitles',label:'English',mode:'showing'};h.video.textTracks=[track];h.player.updateOptions();
 assert.equal(track.mode,'disabled');assert.match(h.player.subtitleLabel,/выключены/);
});
test('unsupported subtitle tracks report a failure without saving a selection',t=>{
 const h=boot(t);h.play();const track={kind:'subtitles',label:'English'};h.video.textTracks=[track];
 Object.defineProperty(track,'mode',{get:()=> 'showing',set(){throw Error('Unsupported');}});
 h.player.subtitleTrack(-1);assert.ok(h.player.playing);assert.match(h.app.toastText,/не поддерживает/);
 assert.equal(h.stored['tw-tracks:torrent:'+hash],undefined);
 h.video.textTracks=[];h.player.updateOptions();assert.equal(h.player.subtitleDisabled,true);
});
test('episode settings follow named tracks when they are reordered and do not leak to another torrent',t=>{
 const h=boot(t);h.play();
 const audio=(label,enabled)=>({label,language:'ru',enabled});
 const sub=(label,mode='disabled')=>({kind:'subtitles',label,language:'ru',mode});
 h.video.audioTracks=[audio('Dub',true),audio('Studio',false)];
 h.video.textTracks=[sub('Full'),sub('Signs')];h.player.chooseAudioTrack(1);h.player.subtitleTrack(0);
 h.player.selectEpisode(files[1]);h.advance(100);
 h.video.audioTracks=[audio('Studio',false),audio('Dub',true)];
 h.video.textTracks=[sub('Signs','showing'),sub('Full')];h.ready(0,'loadedmetadata');
 assert.deepEqual(h.video.audioTracks.map(t=>t.enabled),[true,false]);
 assert.deepEqual(h.video.textTracks.map(t=>t.mode),['disabled','showing']);
 h.player.stop();
 h.app.hash='f'.repeat(40);h.player.selectFile(files[0]);h.advance(100);
 h.video.audioTracks[0].enabled=false;h.video.audioTracks[1].enabled=true;
 h.video.textTracks[0].mode='showing';h.video.textTracks[1].mode='disabled';h.ready(0,'loadedmetadata');
 assert.deepEqual(h.video.audioTracks.map(t=>t.enabled),[false,true]);
 assert.deepEqual(h.video.textTracks.map(t=>t.mode),['showing','disabled']);
});
test('missing tracks leave the defaults and the saved choice returns in a later episode',t=>{
 const h=boot(t);h.play();
 h.video.audioTracks=[{language:'ru',enabled:true},{language:'en',enabled:false}];h.player.chooseAudioTrack(1);
 h.video.textTracks=[{kind:'subtitles',language:'en',mode:'disabled'}];h.player.subtitleTrack(0);
 h.player.selectFile(files[1]);h.advance(100);
 h.video.audioTracks=[{language:'ru',enabled:true},{language:'de',enabled:false}];
 h.video.textTracks=[{kind:'subtitles',language:'ru',mode:'showing'}];h.ready(0,'loadedmetadata');
 assert.deepEqual(h.video.audioTracks.map(t=>t.enabled),[true,false]);assert.equal(h.video.textTracks[0].mode,'showing');
 h.player.selectFile(files[2]);h.advance(100);
 h.video.audioTracks.push({language:'en',enabled:false});h.video.textTracks.push({kind:'subtitles',language:'en',mode:'disabled'});h.ready(0,'loadedmetadata');
 assert.deepEqual(h.video.audioTracks.map(t=>t.enabled),[false,false,true]);assert.equal(h.video.textTracks[1].mode,'showing');
});
test('track preferences are loaded from local storage',t=>{
 const h=boot(t);
 h.stored['tw-tracks:torrent:'+hash]=JSON.stringify({subtitles:'off'});
 h.video.textTracks=[{kind:'subtitles',language:'en',mode:'showing'}];h.play();
 assert.equal(h.video.textTracks[0].mode,'disabled');
});
test('LG restores a saved subtitle by its metadata and remembers explicit off',t=>{
 const h=boot(t);h.app.config={webosSubtitles:true};h.video.mediaId='first';h.play();
 const english={index:0,label:'eng',language:'eng'}, russian={index:4,label:'Русские',language:'rus'};
 const first={mediaId:'first',tracks:[english,russian],enabled:true,selected:0};
 h.reply('subtitles?',first);h.player.subtitleTrack(4);assert.equal(h.player.subtitleDisabled,false);h.reply('subtitles',{...first,selected:4});
 h.player.selectFile(files[1]);h.advance(100);h.video.mediaId='second';h.ready(0,'loadedmetadata');
 const second={mediaId:'second',tracks:[{...russian,index:2},{...english,index:7}],enabled:true,selected:7};
 h.reply('subtitles?',second);
 assert.deepEqual(h.requests.find(r=>r.route==='subtitles'&&!r.settled).body,{mediaId:'second',index:2});
 h.reply('subtitles',{...second,selected:2});
 assert.match(h.player.subtitleLabel,/Русские/);
 h.player.subtitleTrack(-1);h.reply('subtitles',{...second,enabled:false});
 h.player.selectFile(files[2]);h.advance(100);h.video.mediaId='third';h.ready(0,'loadedmetadata');
 h.reply('subtitles?',{...second,mediaId:'third'});
 assert.deepEqual(h.requests.find(r=>r.route==='subtitles'&&!r.settled).body,{mediaId:'third',index:-1});
 h.reply('subtitles',{...second,mediaId:'third',enabled:false});assert.match(h.player.subtitleLabel,/выключены/);
});
