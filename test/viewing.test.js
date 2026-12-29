'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot, hash } = require('./helpers/models');
const { watchState } = require('../work/test-models/src/app/services/history.js');
const { episodeSuggestion, previousFilmixFile } = require('../work/test-models/src/app/services/episode.js');
const { HistoryVM } = require('../work/test-models/src/screens/history/model/index.js');

function entry(fileId, position, extra = {}) {
  return {
    hash, fileId, title: 'Episode ' + fileId, link: 'magnet:?xt=urn:btih:' + hash,
    position, duration: 100, ...extra,
  };
}

test('history distinguishes openings, partial playback with unknown duration and both completion signals', () => {
  assert.equal(watchState(entry(1, 0)), 'opened');
  assert.equal(watchState(entry(1, Infinity)), 'opened');
  assert.equal(watchState(entry(1, 12, { duration: 0 })), 'watching');
  assert.equal(watchState(entry(1, 94.9)), 'watching');
  assert.equal(watchState(entry(1, 95)), 'finished');
  assert.equal(watchState(entry(1, 0, { completed: true })), 'finished');
});

test('history undo restores a filtered record in its original position without losing other changes', t => {
  const entries = [entry(1, 95), entry(2, 5), entry(3, 0), entry(4, 15)];
  const { globals, stored } = boot(t, entries);
  const model = new HistoryVM({
    id: 'history', data: { globals }, payload: {},
    vmConfig: { observable: { viewModels: { useDecorators: false } } },
  });
  assert.deepEqual(model.counts, { all: 4, finished: 1, opened: 1, watching: 2 });
  model.setFilter('watching');
  assert.deepEqual(model.rows, [entries[1], entries[3]]);
  model.remove(entries[1]);
  assert.deepEqual(JSON.parse(stored['tw-history']), [entries[0], entries[2], entries[3]]);
  assert.equal(model.counts.watching, 1);
  globals.saveHistory(entry(1, 100));
  model.undo();
  assert.deepEqual(JSON.parse(stored['tw-history']), [entry(1, 100, { completed: true }), ...entries.slice(1)]);
  model.clear();
  assert.equal(globals.history().length, 4);
});

const scope = { source: 'torrent', hash, filmixId: 0 };
const files = [
  { id: 4, path: 'Season 1\\Episode 01.mkv' },
  { id: 1, path: 'Season 1/Episode 02.mkv' },
  { id: 3, path: 'Season 1/Episode 03.mkv' },
  { id: 2, path: 'Season 2/Episode 01.mkv' },
];

test('series resumes the most recent actual playback in the same source, ignoring bare opens', () => {
  const history = [
    entry(2, 0),
    entry(4, 41, { hash: 'f'.repeat(40) }),
    entry(4, 43, { source: 'filmix', filmixId: 100 }),
    entry(1, 21, { hash: hash.toUpperCase() }),
    entry(3, 31),
  ];
  assert.deepEqual(episodeSuggestion(files, history, scope), { file: files[1], position: 21 });
  assert.equal(episodeSuggestion(files, history.slice(0, 3), scope), undefined);
});

test('series follows visible file order, skips finished episodes, never wraps or crosses folders', () => {
  const history = [entry(4, 95), entry(1, 25, { completed: true })];
  assert.deepEqual(episodeSuggestion(files, history, scope), { file: files[2], position: 0 });
  assert.deepEqual(episodeSuggestion(files, [...history, entry(3, 25)], scope), { file: files[2], position: 25 });
  assert.equal(episodeSuggestion(files, [entry(3, 100), entry(1, 20)], scope), undefined);
  assert.equal(episodeSuggestion(files, [], scope), undefined);
});

test('Filmix selects an available voice for the watched episode if the original version is gone', () => {
  const post = { isSeries: true, files: [
    { id: 10001, season: 1, voice: 'Original' },
    { id: 20002, season: 2, voice: 'Dub' },
  ] };
  const saved = entry(20002, 10, { source: 'filmix', filmixId: 3, voice: 'Original' });
  assert.equal(previousFilmixFile(post, 3, [saved]), post.files[1]);
  assert.equal(previousFilmixFile(post, 9, [saved]), undefined);
});

test('Filmix restores the recent season and voice and uses the currently selected episodes without autoplay', t => {
  const saved = entry(20001, 30, {
    source: 'filmix', filmixId: 9, link: 'filmix:9', season: 2, voice: 'Original',
  });
  const h = boot(t, [saved]);
  h.globals.openFilmix(9, 'Series');
  const files = [
    { id: 10001, path: '1/1', season: 1, voice: 'Dub' },
    { id: 20002, path: '2/2', season: 2, voice: 'Original' },
    { id: 20001, path: '2/1', season: 2, voice: 'Original' },
    { id: 20001, path: '2/1', season: 2, voice: 'Dub' },
  ].map(file => ({ ...file, qualities: [720] }));
  h.reply('filmix/post', {
    title: 'Series', voices: ['Dub', 'Original'], seasons: [1, 2], maxQuality: 720, files, isSeries: true,
  });
  assert.equal(h.player.playing, null);
  assert.deepEqual(h.screen.suggestion, { file: files[2], position: 30 });
  h.screen.setFilter('voice', 'Dub');
  assert.deepEqual(h.screen.suggestion, { file: files[3], position: 30 });
  h.globals.saveHistory({ ...saved, completed: true });
  assert.equal(h.screen.suggestion, undefined);
  h.screen.setFilter('voice', 'Original');
  assert.deepEqual(h.screen.suggestion, { file: files[1], position: 0 });
  h.screen.setFilter('season', '1');
  assert.equal(h.screen.suggestion, undefined);
  assert.equal(h.player.playing, null);
});

const { candidates } = require('../work/test-models/src/screens/home/model/continue.js');
const { HomeVM } = require('../work/test-models/src/screens/home/model/index.js');

function home(h) {
  const model = new HomeVM({
    id: 'home', data: { globals: h.globals }, payload: {},
    vmConfig: { observable: { viewModels: { useDecorators: false } } },
  });
  model.root = h.root;
  model.afterRender = callback => callback(h.root);
  model.mount();
  return model;
}

test('home resolves old entries in history order without opening files, writing progress or playing', t => {
  const first = entry(10007, 99, {
    source: 'filmix', filmixId: 9, link: 'filmix:9', title: 'Серия 7', torrentTitle: 'Тяжёлый люкс',
    season: 1, voice: 'Дубляж', quality: 720,
  });
  const history = [first, {...first, fileId: 10006}, entry(4, 95, {episodeLabel: '1 сезон 1 серия'}), entry(5, 33)];
  const h = boot(t, history);
  const model = home(h);
  assert.deepEqual(model.continueWatching.map(item => item.fileId), [5]);
  h.reply('status?hash=' + hash, {files});
  h.reply('filmix/post?id=9', {isSeries:true, files:[
    {id:10008, season:1, voice:'Оригинал', path:'Сезон 1/Серия 8'},
    {id:10007, season:1, voice:'Дубляж', path:'Сезон 1/Серия 7'},
    {id:10008, season:1, voice:'Дубляж', path:'Сезон 1/Серия 8'},
  ]});
  const cards = model.continueWatching;
  assert.deepEqual(cards.map(item => item.fileId), [10008, 1, 5]);
  assert.equal(cards[0].isNext, true);
  assert.equal(cards[0].title, 'Серия 8');
  assert.equal(cards[0].voice, 'Дубляж');
  assert.equal(cards[0].position, 0);
  assert.equal(cards[1].episodeLabel, '1 сезон 2 серия');
  assert.equal(h.requests.some(({body}) => !!body), false);
  assert.equal(h.player.playing, null);
  assert.equal(h.stored['tw-history'], undefined);
  model.unmount();
});

test('home keeps one card per series and a separate card per movie after filtering', () => {
  const live = entry(4, 20, {episodeLabel: '4 серия'});
  const finished = entry(6, 95, {nextEpisode: null});
  const film = entry(8, 30);
  const cards = candidates([entry(5, 0, {episodeLabel:'5 серия'}), live, finished,
    entry(3, 40, {episodeLabel:'3 серия'}), film, ...Array.from({length:10}, (_, i) => entry(i+9, 50))]);
  assert.equal(cards.length, 8);
  assert.deepEqual(cards.slice(0, 2).map(({card}) => card), [live, film]);
});

test('completed Filmix episode saves a stable hint across seasons and voices, final episode stops', t => {
  const h = boot(t);
  h.globals.view = 'details';
  h.globals.detailItem = { title: 'Series', poster: '/mock/poster/tv-1.svg' };
  h.globals.openFilmix(42, 'Series');
  const data = {isSeries:true, title:'Series', voices:['Dub','Original'], seasons:[1,2], maxQuality:720,
    files:[
      {id:10001, season:1, path:'Сезон 1/Серия 1', voice:'Dub', qualities:[720]},
      {id:20001, season:2, path:'Сезон 2/Серия 1', voice:'Original', qualities:[720], url:'temporary-grant'},
    ]};
  h.reply('filmix/post', data);
  h.player.selectFile(h.globals.files[0]);
  h.ready(960);
  h.player.stop();
  const history = JSON.parse(h.stored['tw-history']);
  assert.deepEqual(history[0].nextEpisode, { id:20001, path:'Сезон 2/Серия 1', season:2, voice:'Original' });
  assert.equal(history[0].poster, '/mock/poster/tv-1.svg');
  const [result] = candidates(history);
  assert.equal(result.route, undefined);
  assert.equal(result.card.fileId, 20001);
  assert.equal(result.card.voice, 'Original');
  h.globals.resume(result.card);
  h.reply('filmix/post', data);
  assert.equal(h.player.playing.file.id, 20001);
  h.ready(960);
  h.player.stop();
  assert.deepEqual(candidates(h.globals.history()), []);
});

test('online resume preserves partial progress and ignores late legacy replies after leaving home', t => {
  const item = entry(1, 96, {source:'online', online:{provider:'emby',id:'A1'}, link:'online:emby:A1'});
  const partial = {...item, fileId:2, position:7};
  const h = boot(t, [item, partial]);
  const model = home(h);
  const route = 'online/post?provider=emby&id=A1';
  const data = {isSeries:true,files:[{id:1,path:'1'},{id:2,path:'2'}]};
  h.reply(route, data);
  assert.deepEqual(model.continueWatching, [partial]);
  model.unmount();
  const cached = home(h);
  assert.deepEqual(cached.continueWatching, [partial]);
  cached.unmount();
  h.advance(5*60*1000);
  const other = home(h);
  other.unmount();
  h.reply(route, data);
  assert.equal(other.continueWatching.length, 0);
});

test('next episode skips an alternate encode and a bonus in the same torrent folder', t => {
  const h = boot(t);
  h.globals.openTorrentLink('magnet:?xt=urn:btih:' + hash, 'Series');
  h.reply('add', {hash});
  const paths = ['S01E01.mkv', 'S01E01.720p.mkv', 'Trailer.mkv', 'S01E02.mkv'];
  h.reply('status?', {torrent:{hash, title:'Series'}, files:paths.map((path, index) => ({id:index+1, path}))});
  h.player.selectFile(h.globals.files[0]);
  h.ready(960);
  h.player.stop();
  const cards = candidates(h.globals.history());
  assert.equal(cards.length, 1);
  assert.equal(cards[0].card.fileId, 4);
  assert.equal(cards[0].card.episodeLabel, '1 сезон 2 серия');
});

test('home checks for new episodes of a returning show while leaving finished movies out', () => {
  const latest = entry(10007, 98, {
    source:'filmix', filmixId:7, isSeries:true, nextEpisode:null, updated:Date.now(),
  });
  const finished = {...latest, filmixId:8, isSeries:false, updated:0};
  assert.deepEqual(candidates([latest, finished]), []);
  assert.equal(candidates([{...latest, updated:0}, finished])[0].route, 'filmix/post?id=7');
});
