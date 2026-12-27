'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot, hash } = require('./helpers/models');
const { watchState } = require('../work/test-models/src/app/services/history.js');
const { episodeSuggestion, previousFilmixFile } = require('../work/test-models/src/screens/files/model/episode.js');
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
