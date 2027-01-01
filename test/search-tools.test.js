'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/models');
const { recentSearches, loadSearchHistory } = require('../work/test-models/src/app/services/search-history');
const { qualityOf } = require('../work/test-models/src/app/ui/torrent-results/model');
const { SearchVM } = require('../work/test-models/src/screens/search/model');

function setup(t) {
  const h = boot(t);
  const search = new SearchVM({
    id: 'search', data: { globals: h.globals }, payload: {},
    vmConfig: { observable: { viewModels: { useDecorators: false } } },
  });
  search.root = h.root;
  search.mount();
  t.after(() => search.unmount());
  return { ...h, search };
}

test('recent titles keep the latest spelling across Filmix and torrents and reject bad records and links', () => {
  const torrent = query => ({ source: 'torrent', query });
  const filmix = query => ({ source: 'filmix', query });
  assert.deepEqual(recentSearches([
    null, {}, torrent(123), torrent('А'), torrent(' '), { source: 'bad', query: 'Нет' },
    torrent('magnet:?xt=urn:btih:hash'), filmix('https://example.com/?token=secret'),
    torrent('я'.repeat(161)), torrent('  Ночной дозор   '), torrent('НОЧНОЙ   ДОЗОР'),
    filmix('Ночной дозор'), { ...torrent('Солярис'), extra: 'ignore' },
  ]), [torrent('Ночной дозор'), torrent('Солярис')]);
  const titles = Array.from({ length: 20 }, (_, i) => torrent('Фильм ' + i));
  assert.deepEqual(recentSearches(titles), titles.slice(0, 10));
  assert.deepEqual(recentSearches({}), []);
});

test('title history only stores confirmed searches and remains optional', t => {
  const { search, stored, requests, advance } = setup(t);
  search.setQuery('https://example.com/?key=test');
  advance(400);
  assert.equal(requests.length, 0);
  search.setQuery('Черновик');
  advance(400);
  assert.equal(requests.length, 1);
  search.search('x');
  assert.equal(stored['tw-search-history'], undefined);
  search.search('  Дюна ');
  search.search('Кино');
  search.search('ДЮНА');
  assert.deepEqual(loadSearchHistory().items.map(item => item.query), ['ДЮНА', 'Кино']);
  search.toggleHistory();
  search.search('Без записи');
  search.removeRecent(0);
  assert.deepEqual(loadSearchHistory(), { enabled: false, items: [{ source: 'torrent', query: 'Кино' }] });
  search.removeRecent();
  assert.deepEqual(loadSearchHistory(), { enabled: false, items: [] });
});

test('corrupt or full storage does not prevent searching or pretend a failed deletion succeeded', t => {
  const { search, stored, requests, app } = setup(t);
  stored['tw-search-history'] = '{';
  assert.deepEqual(loadSearchHistory(), { enabled: false, items: [] });
  search.search('Один');
  localStorage.setItem = () => { throw new Error('Storage full'); };
  search.removeRecent();
  assert.equal(search.history.items.length, 1);
  assert.match(app.toastText, /историю поиска/);
  search.search('Два');
  assert.equal(requests.filter(request => request.route.startsWith('search?')).length, 2);
});

test('quality aliases group exact heights, variants, dimensions, SD and unknown titles', () => {
  for (const [title, quality, expected] of [
    ['Видео', '4K', '2160'], ['Тест UHD BluRay', '', '2160'],
    ['Видео 2160P', undefined, '2160'], ['WEB 1920х1080', '', '1080'],
    ['Фильм 1080i', '1080i', '1080'], ['Full HD', '', '1080'],
    ['HDRip 720p', '720p', '720'], ['720×576', '', 'sd'], ['480p', '', 'sd'],
    ['HDRip', '', 'unknown'], ['Фильм 2020', '', 'unknown'],
  ]) assert.equal(qualityOf({ title, quality }), expected, title);
});

test('torrent filters survive a catalog correction to the title being searched', t => {
  const h = boot(t);
  const item = { id: 'tmdb:movie:3', type: 'movie', title: 'Маяк' };
  h.globals.openItem(item, 'home');
  h.reply('search?', { results: [{ title: 'Маяк 1080p', seeders: 2 }] });
  h.screen.setFilters('1080', true);
  h.reply('catalog/item?', { ...item, originalTitle: 'The Lighthouse' });
  h.reply('search?', { results: [{ title: 'The Lighthouse 720p', seeders: 7 }] });
  assert.equal(h.screen.seeded, true);
  assert.equal(h.screen.quality, '1080');
  assert.deepEqual(h.screen.availableQualities.map(option => option.value), ['1080', '720']);
  assert.equal(h.screen.sorted.length, 0);
  h.screen.setFilters('', false);
  assert.equal(h.screen.sorted.length, 1);
});

test('changing filters and sort uses the response in memory and resets filters for the next query', t => {
  const { search, reply, requests } = setup(t);
  const results = [
    { title: '1', quality: '1080p', seeders: 3, size: '2 ГБ' },
    { title: '2', quality: '1080i', seeders: 1, size: '500 МБ' },
    { title: '3', quality: '4K', seeders: 1, size: '12 ГБ' },
    { title: '4', quality: '1080p', seeders: 0, size: '100 МБ' },
  ];
  search.search('Один');
  reply('search?', { results });
  assert.deepEqual(search.availableQualities.map(item => item.value), ['2160', '1080']);
  search.setFilters('1080', true);
  search.setSort('size');
  assert.deepEqual(search.sorted.map(item => item.title), ['2', '1']);
  assert.deepEqual(requests.map(r => r.route.split('?')[0]), ['search', 'filmix/search']);
  assert.deepEqual(results.map(item => item.title), ['1', '2', '3', '4']);
  search.search('Другой');
  reply('search?', { results });
  assert.equal(search.quality, '');
  assert.equal(search.seeded, false);
  assert.equal(search.sorted.length, 4);
});
