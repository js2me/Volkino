'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { gzipSync } = require('node:zlib');
const service = require('../server/title-comments');
const transport = require('../server/title-info-http');
const publicLookup = require('../server/filmix').publicLookup;

const movie = { source: 'cub', key: 'tmdb:movie:603', type: 'movie', title: 'Матрица', year: '1999' };
const tv = { source: 'myshows', key: 'imdb:tt0903747', type: 'tv', title: 'Во все тяжкие', year: '2008' };
const cubUrl = 'https://cub.best/api/discuss/get/movie_603/1/ru';
const kinoUrl = 'https://ru.kinorium.com/116780/';
const showsUrl = 'https://api.myshows.me/v2/rpc/';
const empty = { items: [], unavailable: false };
const offline = { items: [], unavailable: true };

function cubRow(patch) {
  return { id: 37, card_id: 'movie_603', parent_id: null, published: Date.UTC(2025, 2, 8),
    comment: 'Разговоры о кино', liked: 3, lang: 'ru', ban_id: 0, spoiler: 0,
    email: 'private@invalid.test', profile: 234, nickname: '', icon: 'avatar.png', ...patch };
}
function cubResponse(rows = [cubRow()]) {
  return { secuses: true, page: 1, total: rows.length, result: rows };
}
function wikiRow(values) {
  return Object.fromEntries(Object.entries({ work: 'Q83495', imdb: 'tt0133093', tmdb: '603', kino: '116780', ...values })
    .map(([k, value]) => [k, { value }]));
}
function links(...rows) {
  return { results: { bindings: rows } };
}
function review(id, text, attributes = '') {
  return '<div class="statusWidgetData" data-movieId = "116780" data-log = "' + id +
    '" data-timestamp = "1719692100" data-rating = "9" data-isEpisode=false itemprop="reviews" ' + attributes + '>' +
    '<div itemprop="author"><a href="/user/123/" itemprop="name" content="Автор ' + id + '">ник</a></div>' +
    '<div itemprop="reviewBody"><div class="number-9">9</div><div data-mode="episodes" class="status_text ">' +
    '<p class=\'par\'>' + text + '</p></div></div><p class="par">Реклама</p></div>';
}
function page(reviews) {
  return '<link rel="canonical" href="' + kinoUrl + '"/><a href="/?nav_type[]=movie">Фильмы</a>' +
    '<meta itemprop="datePublished" content="1999-03-31" /><script>notExecuted()</script>' + reviews;
}

test('CUB uses a direct typed ID, filters other discussions, bans, replies and duplicates, and returns plain text only', async () => {
  const seen = [];
  const api = service.create({ read(url) {
    seen.push(url);
    return cubResponse([
      cubRow({ comment: ' <b>Кадр</b> &amp; свет<br/>Точно! <script>secret()</script>&#128077;' }),
      cubRow({ id: 38, nickname: 'Киноман', comment: 'Секрет сюжета', liked: -3, spoiler: 0 }),
      cubRow({ id: 39, nickname: 'name@domain.test', comment: '[spoiler]Скрытый текст[/spoiler]' }),
      cubRow({ id: 38, comment: 'Другое содержимое' }),
      cubRow({ id: 40, comment: 'Секрет сюжета private@domain.test', spoiler: 1 }),
      ...[{ card_id: 'tv_603' }, { card_id: 'movie_604' }, { ban_id: 3 }, { parent_id: 2 },
        { lang: 'en' }, { deleted: true }, { comment: 2 }, { comment: '<img src="secret"/>' }]
        .map((v, i) => cubRow({ id: 50 + i, ...v })), null,
    ]);
  } });
  const got = await api.lookup(movie);
  assert.deepEqual(seen, [cubUrl]);
  assert.deepEqual(got, { items: [
    { id: '37', author: 'Зритель', date: '2025-03-08', text: 'Кадр & свет\nТочно! 👍', likes: 3, spoiler: false },
    { id: '38', author: 'Киноман', date: '2025-03-08', text: 'Секрет сюжета', spoiler: true },
    { id: '39', author: 'Зритель', date: '2025-03-08', text: 'Скрытый текст', likes: 3, spoiler: true },
  ], unavailable: false });
  assert.doesNotMatch(JSON.stringify(got), /@|private|avatar|secret|profile|<|https?:/);
});

test('escaped markup, multiple CSS classes and Markdown spoilers remain hidden after text normalization', async () => {
  const rows = [
    '&lt;spoiler&gt;Развязка&lt;/spoiler&gt;',
    '&#91;spoiler&#93;Финал&#91;/spoiler&#93;',
    '<span class="text spoiler">Сюжет</span>',
    '||Секрет||', '>!Разгадка!<', 'Спойлер: герой',
  ].map((comment, id) => cubRow({ id: id + 1, comment }));
  const api = service.create({ read: () => cubResponse(rows) });
  const { items } = await api.lookup(movie);
  assert.equal(items.length, rows.length);
  assert.ok(items.every(row => row.spoiler));
  assert.deepEqual(items.slice(0, 3).map(row => row.text), ['Развязка', 'Финал', 'Сюжет']);
});

test('CUB mirror handles timeouts and malformed responses, successful empty discussions need no retry', async () => {
  const calls = [];
  let mode = 'timeout';
  const api = service.create({ timeout: 40, read(url) {
    calls.push(url);
    if (mode === 'timeout') return new Promise(() => {});
    if (mode === 'empty') return cubResponse([]);
    if (url === cubUrl) return { error: 'invalid' };
    return cubResponse();
  } });
  assert.deepEqual(await api.lookup(movie), offline);
  mode = 'recovered';
  assert.equal((await api.lookup(movie)).items.length, 1);
  const mirror = cubUrl.replace('cub.best', 'cub.black');
  assert.deepEqual(calls, [cubUrl, mirror, cubUrl, mirror]);
  mode = 'empty';
  assert.deepEqual(await api.lookup({ ...movie, key: 'tmdb:movie:1' }), empty);
  assert.equal(calls.length, 5);
});

test('bad sources, foreign keys and invalid episode selectors are rejected before any external I/O', async () => {
  let calls = 0;
  const api = service.create({ read() { calls++; } });
  for (const patch of [
    { source: 'https://external.test/' }, { source: '__proto__' }, { source: ['cub'] }, { source: '' },
    { key: 'tmdb:movie:42' }, { key: 'imdb:tt12?api_key=oops' }, { key: 'file:///secret' }, { type: 'movie' },
    { title: '' }, { year: '2008?' }, { season: '1' }, { episode: '1' }, { season: '1', episode: '0' },
    { season: '1234', episode: '1' }, { season: '1', episode: '12345' }, { season: ['1'], episode: '2' },
    { source: 'cub', season: '1', episode: '1' }, { season: '1', episode: '2#' },
  ]) await assert.rejects(api.lookup({ ...tv, ...patch }), /Некоррект|Неизвест/);
  assert.equal(calls, 0);
});

test('concurrent loads coalesce, cache expires, failed sources retry independently, stale contexts never merge', async () => {
  let now = 200, available = false;
  const seen = [];
  const api = service.create({ now: () => now, read(url) {
    seen.push(url);
    if (url.startsWith('https://query.wikidata.org/')) {
      if (!available) throw new Error('private key');
      return links(wikiRow());
    }
    if (url === kinoUrl) return page(review(2, 'Короткая цитата'));
    return cubResponse();
  } });
  const other = { ...movie, source: 'kinorium' };
  const [a, b, failed] = await Promise.all([api.lookup(movie), api.lookup(movie), api.lookup(other)]);
  assert.deepEqual(a, b);
  assert.equal(a.items.length, 1);
  assert.deepEqual(failed, offline);
  assert.equal(seen.length, 2);
  available = true;
  assert.equal((await api.lookup(other)).items.length, 1);
  await api.lookup(movie);
  assert.equal(seen.length, 4);
  now += 300001;
  await api.lookup(movie);
  assert.equal(seen.length, 5);
  const otherType = await api.lookup({ ...movie, key: 'tmdb:tv:603', type: 'tv' });
  assert.deepEqual(otherType, empty);
  assert.equal(seen.length, 6);
});

test('Kinorium only quotes the matched work, preserves attribution and rating and bounds the entire excerpt', async () => {
  let query;
  const seen = [];
  const api = service.create({ read(url) {
    seen.push(url);
    if (url.startsWith('https://query.wikidata.org/')) {
      query = new URL(url).searchParams.get('query');
      return links(wikiRow());
    }
    return page([
      review(1, 'Чужой фильм').replace('116780', '55'),
      review(2, 'Серия').replace('isEpisode=false', 'isEpisode=true'),
      review(3, 'Сезон', 'data-isSeasonCheck=true'),
      review(4, 'Я'.repeat(500)),
      review(5, 'Мне <em>понравилось</em>!&#x1F4FA;'),
      review(6, 'Стоит посмотреть.').replace('data-rating = "9"', 'data-rating = "42"'),
      review(7, 'Ещё один отзыв'),
    ].join(''));
  } });
  const got = await api.lookup({ ...movie, source: 'kinorium' });
  assert.match(query, /wdt:P4947 "603"/);
  assert.match(query, /wdt:P8847/);
  assert.doesNotMatch(query, /Матрица/);
  assert.equal(seen[1], kinoUrl);
  assert.deepEqual(got, {
    origin: 'ru.kinorium.com/116780/', unavailable: false, items: [
      { id: '5', author: 'Автор 5', text: 'Мне понравилось!📺', date: '2024-06-29', rating: 9, spoiler: true },
      { id: '6', author: 'Автор 6', text: 'Стоит посмотреть.', date: '2024-06-29', spoiler: true },
    ],
  });
  const long = await service.create({ read: url => url === kinoUrl
    ? page(review(1, 'Кино '.repeat(100)) + review(2, 'Сюжет '.repeat(200))) : links(wikiRow()) })
    .lookup({ ...movie, source: 'kinorium' });
  assert.equal(long.items.length, 2);
  assert.ok(long.items.reduce((n, item) => n + item.author.length + item.text.length, 0) <= 300);
  assert.ok(long.items.every(item => item.text.endsWith('…')));
});

test('ambiguous cross-references, wrong IDs, years, media types and untrusted review URLs cannot leak other titles', async () => {
  const q = { ...movie, source: 'kinorium' };
  for (const rows of [
    [], [wikiRow({ tmdb: '699' })], [wikiRow({ kino: '1/another' })],
    [wikiRow({ kino: 'https://127.0.0.1/' })], [wikiRow(), wikiRow({ work: 'Q2' })],
  ]) {
    let calls = 0;
    const api = service.create({ read() { calls++; return links(...rows); } });
    assert.deepEqual(await api.lookup(q), empty);
    assert.equal(calls, 1);
  }
  const html = page(review(1, 'Чужой отзыв'));
  for (const bad of [
    html.replace('116780', '000000'), html.replace('[]=movie', '[]=serial'), html.replace('1999', '1984'),
  ]) {
    const got = await service.create({ read: url => url === kinoUrl ? bad : links(wikiRow()) }).lookup(q);
    assert.deepEqual(got.items, []);
    assert.equal(got.unavailable, false);
  }
  const blocked = await service.create({ read: url => url === kinoUrl ? '<html>Unavailable</html>' : links(wikiRow()) }).lookup(q);
  assert.deepEqual(blocked, offline);
});

function episode(id, season, number, patch) {
  return { id, showId: 187, seasonNumber: season, episodeNumber: number, isSpecial: false, ...patch };
}
function reply(id, episodeId, patch) {
  return { id, episodeId, showId: 187, language: 'ru', rating: 4, statusId: 1, parentId: null,
    user: { login: 'Киноман', avatar: 'secret.jpg', gender: 'secret' }, createdAt: '2026-03-01T15:59:58+0300',
    comment: 'Текст ' + id, ...patch };
}
function rpc(result) {
  return { jsonrpc: '2.0', id: 1, result };
}

function showsFixture(records, options = {}) {
  const show = { id: 187, year: 2008, imdbId: 903747 };
  return function (url, timeout, request) {
    records.push({ url, ...request });
    if (request.method === 'shows.GetByExternalId') return options.external || rpc(show);
    if (request.method === 'shows.GetById') return rpc({ ...show, episodes: [
      episode(19307, 2, 4), episode(19298, 1, 2), episode(19297, 1, 1),
      episode(1, 0, 1), episode(2, 3, 0, { isSpecial: true }), episode(3, 3, 1, { showId: 99 }),
      episode(5, 3, 1), episode(6, 3, 1), episode(7, 1, 3, { isSpecial: true }),
      episode(15, 1, 4), episode(15, 1, 5), episode(19307, 2, 4),
    ], ...options.show });
    const id = request.params.episodeId;
    if (options.failEpisode) throw new Error('secret server details');
    return rpc({ hasSpoilers: false, comments: [
      reply(1, id, { rating: 2 }), reply(2, id, { rating: 30, isSpoiler: true }),
      ...[{ showId: 42 }, { episodeId: 9 }, { user: { isDeleted: true } }, { parentId: 1 },
        { isAutoHidden: true }, { isDeleted: true }, { isBad: true }, { isBlocked: true }, { statusId: 2 },
        { language: 'en' }].map((patch, i) => reply(i + 3, id, patch)),
    ] });
  };
}

test('MyShows validates the IMDb identity, exposes numbered episodes in order and never mixes their comments', async () => {
  const records = [];
  const api = service.create({ read: showsFixture(records) });
  const first = await api.lookup(tv);
  assert.deepEqual(first, {
    items: [
      { id: '2', author: 'Киноман', date: '2026-03-01', text: 'Текст 2', likes: 30, spoiler: true },
      { id: '1', author: 'Киноман', date: '2026-03-01', text: 'Текст 1', likes: 2, spoiler: false },
    ],
    unavailable: false, origin: 'myshows.me/view/episode/19297/', current: { season: 1, number: 1 },
    episodes: [{ season: 1, number: 1 }, { season: 1, number: 2 }, { season: 2, number: 4 }],
  });
  const next = await api.lookup({ ...tv, season: '2', episode: '4' });
  assert.equal(next.episodes, first.episodes);
  assert.deepEqual(next.current, { season: 2, number: 4 });
  assert.equal(next.origin, 'myshows.me/view/episode/19307/');
  const missing = await api.lookup({ ...tv, season: '3', episode: '1' });
  assert.deepEqual(missing.items, []);
  assert.equal(missing.current, undefined);
  assert.deepEqual(records, [
    { url: showsUrl, method: 'shows.GetByExternalId', params: { source: 'imdb', id: 903747 } },
    { url: showsUrl, method: 'shows.GetById', params: { showId: 187, withEpisodes: true } },
    { url: showsUrl, method: 'shows.EpisodeComments', params: { episodeId: 19297 } },
    { url: showsUrl, method: 'shows.EpisodeComments', params: { episodeId: 19307 } },
  ]);
  assert.doesNotMatch(JSON.stringify(first), /secret|avatar|episodeId|user|rating/);
});

test('MyShows treats a missing series as empty, rejects mismatches, and retains the episode picker on transient failure', async () => {
  for (const options of [
    { external: { id: 1, jsonrpc: '2.0', error: { code: 404 } } },
    { external: rpc({ id: 187, imdbId: 123 }) }, { show: { imdbId: 10 } }, { show: { id: 999 } },
    { show: { year: 2009 } }, { show: { episodes: [] } },
  ]) {
    const calls = [];
    const api = service.create({ read: showsFixture(calls, options) });
    assert.deepEqual(await api.lookup(tv), empty);
    assert.ok(calls.length < 3);
  }
  const options = { failEpisode: true }, calls = [];
  const api = service.create({ read: showsFixture(calls, options) });
  const failed = await api.lookup(tv);
  assert.equal(failed.unavailable, true);
  assert.equal(failed.episodes.length, 3);
  assert.deepEqual(failed.current, { season: 1, number: 1 });
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
  options.failEpisode = false;
  assert.equal((await api.lookup(tv)).items.length, 2);
  assert.equal(calls.length, 4);
});

test('a TV TMDB cross-reference is shared between MyShows and Kinorium, without transmitting a library title', async () => {
  const seen = [], records = [];
  const show = showsFixture(records);
  const api = service.create({ read(url, ms, request) {
    seen.push(url);
    if (request) return show(url, ms, request);
    return links(wikiRow({ tmdb: '1396', imdb: 'tt0903747', kino: '' }));
  } });
  const q = { ...tv, key: 'tmdb:tv:1396', title: 'Private title', originalTitle: 'Private original', director: 'Private author' };
  const [discussion, quotes] = await Promise.all([api.lookup(q), api.lookup({ ...q, source: 'kinorium' })]);
  assert.equal(discussion.items.length, 2);
  assert.deepEqual(quotes, empty);
  assert.equal(seen.length, 4);
  const query = new URL(seen[0]).searchParams.get('query');
  assert.match(query, /P4983 "1396"/);
  assert.doesNotMatch(seen.concat(JSON.stringify(records)).join(''), /Private/);
});

test('a failed Wikidata request does not prevent a verified direct Cinemeta or CUB cross-reference', async () => {
  const calls = [], records = [];
  const show = showsFixture(records);
  const api = service.create({ read(url, ms, request) {
    calls.push(url);
    if (request) return show(url, ms, request);
    if (url.includes('query.wikidata.org')) throw new Error('Wikidata offline');
    if (url === 'https://v3-cinemeta.strem.io/meta/movie/tt0133093.json') {
      return { meta: { id: 'tt0133093', moviedb_id: 603, type: 'movie', year: 1999, name: 'The Matrix' } };
    }
    if (url === 'https://tmdb.cub.best/?cat=tv&id=1396') {
      return { results: [{ id: 1396, name: 'Во все тяжкие', imdb_id: 'tt0903747', first_air_date: '2008-01-20' }] };
    }
    if (url === cubUrl) return cubResponse();
    throw new Error('Unexpected query');
  } });
  assert.equal((await api.lookup({ ...movie, key: 'imdb:tt0133093' })).items.length, 1);
  const series = { ...tv, key: 'tmdb:tv:1396' };
  assert.deepEqual(await api.lookup({ ...series, source: 'kinorium' }), offline);
  const before = calls.length;
  assert.equal((await api.lookup(series)).items.length, 2);
  assert.ok(calls.slice(before).every(url => !url.includes('query.wikidata.org')));
  assert.equal(calls.length, 8);
  const next = await api.lookup({ ...series, season: '2', episode: '4' });
  assert.deepEqual(next.current, { season: 2, number: 4 });
  assert.deepEqual(calls.slice(8), [showsUrl]);
  assert.equal(records.at(-1).method, 'shows.EpisodeComments');
});

test('a name-only lookup retains its search terms after a partial Cinemeta result and requires the exact IMDb ID', async () => {
  const queries = [];
  const api = service.create({ read(url) {
    if (url === cubUrl) return cubResponse();
    if (url.includes('query.wikidata.org')) return links();
    const film = { name: 'The Matrix', id: 'tt0133093', type: 'movie', year: 1999 };
    if (url.includes('/catalog/')) return { metas: [film] };
    if (url.includes('/meta/')) return { meta: film };
    queries.push(new URL(url).searchParams.get('query'));
    const row = { id: 603, title: 'The Matrix', release_date: '1999', imdb_id: film.id };
    return { results: [row, { ...row, id: 818, imdb_id: 'tt123' }] };
  } });
  const result = await api.lookup({ ...movie, key: '', title: 'The Matrix' });
  assert.equal(result.items.length, 1);
  assert.deepEqual(queries, ['The Matrix', 'The Matrix']);
});

test('Filmix titles use verified film details and disambiguate remakes before reading a thread', async () => {
  const seen = [], details = [];
  const api = service.create({
    filmix: { details(id) {
      details.push(id);
      return { id, title: 'Матрица', originalTitle: 'The Matrix', year: '1999', token: 'secret' };
    } },
    read(url) {
      seen.push(url);
      if (url === cubUrl) return cubResponse();
      const row = { id: 603, title: 'Матрица', original_title: 'The Matrix', release_date: '1999-03-31', imdb_id: 'tt0133093' };
      return { results: [row, { ...row, id: 7, release_date: '2009-01-01' }, { ...row, original_title: 'Other', id: 23 }] };
    },
  });
  const response = await api.lookup({ ...movie, key: 'filmix:17', year: '' });
  assert.equal(response.items.length, 1);
  assert.deepEqual(details, [17]);
  assert.equal(new URL(seen[0]).searchParams.get('airdate'), '1999');
  assert.equal(seen[1], cubUrl);
  assert.doesNotMatch(seen.join('') + JSON.stringify(response), /secret/);
  for (const patch of [{ year: '', key: '' }, { key: '', originalTitle: 'Unrelated' }]) {
    const queries = [];
    const result = await service.create({ read(url) {
      queries.push(url);
      if (url.includes('/catalog/')) return { metas: [] };
      return { results: [{ id: 603, title: 'Матрица', original_title: 'The Matrix', release_date: '1999' }] };
    } }).lookup({ ...movie, ...patch });
    assert.deepEqual(result, empty);
    assert.ok(queries.every(url => !url.includes('/discuss/')));
  }
});

test('Filmix checks the original title even with a known year and rejects a same-year translated namesake', async () => {
  for (const originalTitle of ['', 'Брат']) {
    let details = 0;
    const seen = [];
    const api = service.create({
      filmix: { details(id) {
        details++;
        return { id, title: 'Брат', originalTitle: 'Bhai', year: '1997' };
      } },
      read(url) {
        seen.push(url);
        if (url.includes('/catalog/')) return { metas: [] };
        return { results: [{ id: 2099, title: 'Брат', original_title: 'Брат', release_date: '1997' }] };
      },
    });
    assert.deepEqual(await api.lookup({ ...movie, key: 'filmix:51', title: 'Брат', year: '1997', originalTitle }), empty);
    assert.equal(details, 1);
    assert.ok(seen.every(url => !url.includes('/discuss/')));
  }
});

test('bounded payloads retain plain paragraphs without unsafe URLs, controls or partial Unicode characters', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => cubRow({
    id: 1 + i, comment: String(i) + '<br/>https://bad.test/?secret=1 \u202eЗаметка ' + '🎬'.repeat(2500),
  }));
  const api = service.create({ read: () => cubResponse(rows) });
  const got = await api.lookup(movie);
  assert.ok(got.items.length > 0 && got.items.length <= 60);
  assert.ok(got.items.reduce((sum, item) => sum + item.text.length, 0) <= 51000);
  for (const item of got.items) {
    assert.ok(item.text.length <= 3000);
    assert.ok(item.text.isWellFormed());
    assert.doesNotMatch(item.text, /https|secret|\u202e|<br/);
    assert.match(item.text, /\nЗаметка/);
  }
});

test('comment transport only uses fixed providers and guest read methods, without any caller credentials or redirects', async t => {
  const calls = [];
  function response(options, done) {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = body => {
      calls.push({ options, body });
      process.nextTick(() => {
        const res = Readable.from([gzipSync(Buffer.from('{"ok":true}'))]);
        res.statusCode = 200;
        res.headers = { 'content-encoding': 'gzip' };
        done(res);
      });
    };
    return req;
  }
  t.mock.method(https, 'request', response);
  t.mock.method(https, 'get', (options, done) => {
    const req = response(options, done);
    req.end();
    return req;
  });
  const rpc = { method: 'shows.EpisodeComments', params: { episodeId: 19297 } };
  for (const [address, body] of [
    ['https://cub.best/api/discuss/add/movie_603/1/ru'], ['https://cub.black/api/discuss/get/movie_3/1/ru?q=1'],
    ['https://ru.kinorium.com/account/'], ['https://ru.kinorium.com/1/?url=https://example.org'],
    ['https://ru.kinorium.com.invalid/1/'], ['https://api.myshows.me/profile/'], [showsUrl],
    [showsUrl, { method: 'shows.PostEpisodeComment' }], [cubUrl, rpc], [kinoUrl, rpc], ['https://tmdb.cub.best/', rpc],
  ]) await assert.rejects(transport(address, 100, body), /Некорректный источник/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await transport(showsUrl, 100, rpc), { ok: true });
  assert.deepEqual(await transport(cubUrl, 100), { ok: true });
  assert.equal(await transport(kinoUrl, 100), '{"ok":true}');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].body), { jsonrpc: '2.0', id: 1, ...rpc });
  for (const { options } of calls) {
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.headers['X-App-Token'], undefined);
    assert.equal(options.lookup, publicLookup);
    assert.equal(options.ecdhCurve, 'auto');
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
  }
});

test('truncated, redirected, damaged and oversized compressed responses are discarded', async t => {
  let mode;
  t.mock.method(https, 'get', (_, done) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    process.nextTick(() => {
      const body = mode === 'large' ? Buffer.alloc(400 * 1024, 32) : Buffer.from('{"result":true}');
      const data = mode === 'bad' ? Buffer.from('Not gzip') : gzipSync(body);
      const res = Readable.from([data]);
      res.headers = { 'content-encoding': 'gzip', 'content-length': String(data.length + (mode === 'short' ? 3 : 0)),
        location: 'https://127.0.0.1/' };
      res.statusCode = mode === 'redirect' ? 302 : 200;
      res.complete = mode !== 'aborted';
      done(res);
    });
    return req;
  });
  for (mode of ['large', 'bad', 'short', 'redirect', 'aborted']) {
    await assert.rejects(transport(cubUrl, 300), /Источник не ответил/);
  }
});
