'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/models');
const { Watchlist, readWatchlist, watchlistLimit } = require('../work/test-models/src/globals/watchlist');
const { TitleShuffle } = require('../work/test-models/src/globals/catalog');

const movie = { id: 'tmdb:movie:3', type: 'movie', title: 'Маяк', year: '2023', poster: '/poster?path=%2Ftest.jpg' };
const series = { id: 'filmix:33', type: 'tv', title: 'Океан', year: '2026' };
const classic = { id: 'imdb:tt124', type: 'movie', title: 'Аврора', year: '1973', provider: 'cinemeta' };

test('watchlist keeps only local card data, handles broken entries and shares stable catalog IDs', () => {
  const cards = readWatchlist([
    undefined, {}, { ...movie, type: 'bad' }, { ...movie, id: 23 }, { ...movie, title: '  ' },
    { ...series, id: 'filmix:xxx' }, { ...series, id: 'filmix:2147483648' },
    { ...movie, token: 'secret', link: 'private-stream' },
    { ...movie, provider: 'cub' }, { ...series, poster: 'https://invalid.example/c.jpg' },
    { ...classic, poster: '//invalid.example/a', description: 'Драма', originalTitle: 'Aurora' },
  ]);
  assert.deepEqual(cards.map(item => item.id), [movie.id, series.id, classic.id]);
  assert.equal(cards[0].poster, movie.poster);
  assert.equal('token' in cards[0], false);
  assert.equal('link' in cards[0], false);
  assert.equal(cards[1].provider, 'filmix');
  assert.equal(cards[1].poster, '/filmix-poster?id=33');
  assert.equal(cards[2].poster, '');
  assert.equal(cards[2].description, 'Драма');
  assert.equal(cards[2].originalTitle, 'Aurora');
  assert.deepEqual(readWatchlist({ bogus: true }), []);
});

test('a new bookmark remains visible across filters, late metadata cannot revive a removed title', t => {
  const { globals, stored } = boot(t);
  const list = globals.watchlist;
  list.toggle(series);
  list.setFilter('tv');
  list.toggle(movie);
  assert.equal(list.filter, 'all');
  assert.equal(list.selectedId, movie.id);
  assert.equal(list.visible[list.selectedIndex].id, movie.id);
  list.toggle(classic);
  list.complete({ ...movie, description: 'Описание', token: 'secret' });
  const saved = JSON.parse(stored['tw-watchlist']);
  assert.deepEqual(saved.map(item => item.id), [classic.id, movie.id, series.id]);
  assert.equal(saved[1].description, 'Описание');
  assert.equal('token' in saved[1], false);
  list.toggle(series);
  list.complete({ ...series, description: 'Опоздавшее описание' });
  assert.equal(list.ids.has(series.id), false);
});

test('returning to a saved title while Filmix is loading restarts only interrupted requests', t => {
  const h = boot(t);
  h.globals.openItem(movie, 'watchlist');
  h.globals.toggleWatchlist(movie);
  h.reply('filmix/search',{results:[{id:42,title:movie.title}]});
  h.screen.switchSource('filmix');
  h.screen.openFilmix(h.screen.tabs.filmix[0],0);
  h.globals.back();
  assert.equal(h.globals.view, 'details');
  h.reply('catalog/item?', { ...movie, description: 'Устаревшие данные' });
  h.reply('search?', { results: [{ title: 'Устаревшие результаты' }] });
  assert.equal(h.screen.results.length, 0);
  assert.equal(h.screen.loading, true);
  h.reply('catalog/item?', { ...movie, description: 'Описание' });
  h.reply('search?', { results: [{ title: 'Фильм 1080p' }] });
  assert.equal(h.globals.watchlist.items[0].description, 'Описание');
  assert.equal(h.screen.results[0].title, 'Фильм 1080p');
  h.screen.switchSource('filmix');
  h.screen.openFilmix(h.screen.tabs.filmix[0],0);
  h.globals.back();
  assert.equal(h.requests.filter(req => req.route.startsWith('catalog/item?')).length, 2);
  assert.equal(h.requests.filter(req => req.route.startsWith('search?')).length, 2);
});

test('watchlist persists newest first and sorts only the displayed subset', t => {
  const { globals, stored } = boot(t);
  const list = globals.watchlist;
  stored['tw-watchlist'] = '{';
  list.load();
  assert.equal(list.items.length, 0);
  for (const item of [classic, movie, series]) assert.equal(list.toggle(item), '');
  list.setFilter('movie');
  list.setSort('title');
  assert.deepEqual(list.visible.map(card => card.id), [classic.id, movie.id]);
  list.setSort('year');
  assert.deepEqual(list.visible.map(card => card.id), [movie.id, classic.id]);
  const reloaded = new Watchlist();
  reloaded.load();
  assert.deepEqual(reloaded.visible.map(card => card.id), [series.id, movie.id, classic.id]);
  assert.equal(reloaded.toggle({ ...movie, provider: 'cub' }), '');
  assert.equal(reloaded.ids.has(movie.id), false);
  list.load();
  assert.deepEqual(list.items.map(card => card.id), [series.id, classic.id]);
  assert.equal(stored['tw-history'], undefined);
});

test('watchlist never silently drops a title at capacity or changes state after a failed write', t => {
  const { globals, stored } = boot(t);
  const list = globals.watchlist;
  stored['tw-watchlist'] = JSON.stringify(Array.from({ length: watchlistLimit + 1 },
    (_, i) => ({ ...movie, id: 'tmdb:movie:' + (i + 1) })));
  list.load();
  assert.equal(list.items.length, watchlistLimit);
  assert.match(list.toggle(series), /Уберите/);
  assert.equal(list.ids.has(series.id), false);
  assert.equal(list.toggle(movie), '');
  const before = list.items;
  localStorage.setItem = () => { throw new Error('quota'); };
  globals.toggleWatchlist(series);
  assert.match(globals.toastText, /Хранилище/);
  assert.equal(list.items, before);
  assert.match(list.toggle(before[0]), /Хранилище/);
  assert.equal(list.items, before);
});

test('shuffle deduplicates home sections, avoids cycle-boundary repeats and works with changing filters', () => {
  const picker = new TitleShuffle();
  assert.equal(picker.pick([]), undefined);
  const titles = [movie, series, { ...movie }, classic];
  const picks = Array.from({ length: 6 }, () => picker.pick(titles).id);
  assert.equal(new Set(picks.slice(0, 3)).size, 3);
  assert.equal(new Set(picks.slice(3)).size, 3);
  assert.notEqual(picks[2], picks[3]);
  assert.equal(picker.pick([classic]), classic);
  assert.equal(picker.pick([classic, movie]), movie);
});

test('random selection in a watchlist skips removed titles and BACK retains its origin', t => {
  const { globals } = boot(t);
  const list = globals.watchlist;
  for (const item of [movie, series, classic]) list.toggle(item);
  globals.pickTitle('watchlist', list.visible);
  assert.equal(globals.menuView, 'watchlist');
  const first = globals.detailItem;
  list.toggle(first);
  assert.equal(globals.otherTitles.length, 2);
  globals.pickTitle('watchlist', globals.otherTitles);
  assert.notEqual(globals.detailItem.id, first.id);
  globals.back();
  assert.equal(globals.view, 'watchlist');
  globals.openItem(movie, 'home');
  assert.equal(globals.otherTitles.length, 0);
});
