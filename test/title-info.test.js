'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const titleInfo = require('../server/title-info');
const fetchJSON = require('../server/title-info-http');

const movie = { key: 'tmdb:movie:438631', title: 'Дюна', year: '2021', type: 'movie' };
const cub = {
  id: 438631, title: 'Дюна', original_title: 'Dune', imdb_id: 'tt1160419',
  release_date: '2021-09-15', vote_average: 7.789, vote_count: 100, kp_rating: '7.7',
  overview: '<b>История</b> <script>secret()</script>о планете.',
};
const cinema = {
  type: 'movie', name: 'Dune', imdb_id: 'tt1160419', moviedb_id: 438631,
  year: '2021', imdbRating: '8.0', director: ['Denis Villeneuve'], runtime: '155 min',
  videos: [{ url: 'https://invalid.test/?token=secret' }],
};
function review(site, method, score, date) {
  const entity = 'http://www.wikidata.org/entity/';
  return {
    work: { value: entity + 'Q60834962' }, imdb: { value: 'tt1160419' }, movie: { value: '438631' },
    source: { value: entity + site }, method: { value: entity + method }, score: { value: score }, date: { value: date },
  };
}

test('TMDB identity resolves localized ratings and cross-references by ID, with correct scales and dates', async () => {
  const seen = [];
  const api = titleInfo.create({ fetchJSON(address) {
    const url = new URL(address);
    seen.push(url.hostname);
    if (url.hostname === 'tmdb.cub.best') {
      assert.equal(url.searchParams.get('id'), '438631');
      return { results: [cub] };
    }
    if (url.hostname === 'v3-cinemeta.strem.io') {
      assert.equal(url.pathname, '/meta/movie/tt1160419.json');
      return { meta: cinema };
    }
    assert.equal(url.hostname, 'query.wikidata.org');
    assert.match(url.searchParams.get('query'), /wdt:P345 "tt1160419"/);
    assert.doesNotMatch(url.searchParams.get('query'), /Дюна/);
    return { results: { bindings: [
      review('Q105584', 'Q108403393', '82%', '2022-01-01T00:00:00Z'),
      review('Q105584', 'Q108403393', '83%', '2022-11-29T00:00:00Z'),
      review('Q105584', 'Q108403540', '7.6/10', '2023-05-28T00:00:00Z'),
      review('Q150248', 'Q106515043', '74/100', '2023-07-10T00:00:00Z'),
      review('Q18709181', 'Q107218751', '4.5/5', '2026-02-22T00:00:00Z'),
      review('Q105584', 'Q108403393', '120%', '2026-01-01T00:00:00Z'),
      { ...review('Q150248', 'Q106515043', '98/100', '2026-01-01T00:00:00Z'), imdb: { value: 'tt123' } },
    ] } };
  } });
  const { sources, unavailable } = await api.lookup(movie);
  assert.equal(seen.length, 3);
  assert.deepEqual(unavailable, []);
  assert.deepEqual(sources.map(row => row.source), ['CUB', 'Cinemeta', 'Wikidata']);
  assert.deepEqual(sources[0].ratings, [
    { name: 'TMDB', value: 7.8, scale: 10 }, { name: 'Кинопоиск', value: 7.7, scale: 10 },
  ]);
  assert.equal(sources[0].description, 'История о планете.');
  assert.ok(sources[1].facts.some(fact => fact.value === '155 мин'));
  assert.deepEqual(sources[2].ratings, [
    { name: 'Rotten Tomatoes', value: 83, scale: 100, unit: '%', date: '2022-11-29' },
    { name: 'Metacritic', value: 74, scale: 100, date: '2023-07-10' },
    { name: 'Letterboxd', value: 4.5, scale: 5, date: '2026-02-22' },
  ]);
  assert.doesNotMatch(JSON.stringify(sources), /secret|invalid\.test|<script>/);
});

test('IMDb series ID is looked up as series, exposing the number of seasons and ignoring specials', async () => {
  const api = titleInfo.create({ fetchJSON(address) {
    const url = new URL(address);
    if (url.hostname === 'v3-cinemeta.strem.io') {
      assert.equal(url.pathname, '/meta/series/tt5753856.json');
      return { meta: { id: 'tt5753856', name: 'Dark', type: 'series', year: '2017–2020', moviedb_id: 70523, imdbRating: '8.7' } };
    }
    if (url.hostname === 'tmdb.cub.best') {
      assert.equal(url.search, '?cat=tv&id=70523');
      return { results: [{ name: 'Тьма', original_name: 'Dark', id: 70523, first_air_date: '2017-12-01', seasons: { 0: 1, 1: 10, 2: 8 } }] };
    }
    return { results: { bindings: [] } };
  } });
  const response = await api.lookup({ key: 'imdb:tt5753856', type: 'tv', title: 'Тьма', year: '2017' });
  assert.deepEqual(response.sources.map(item => item.title), ['Dark', 'Тьма']);
  assert.equal(response.sources[0].year, '2017');
  assert.ok(response.sources[1].facts.some(fact => fact.label === 'Сезонов' && fact.value === '2'));
});

test('Filmix metadata is requested by exact ID only and searches use localized and original titles', async () => {
  const queries = [];
  const api = titleInfo.create({
    filmix: { details(id) {
      assert.equal(id, 72);
      return { id, title: 'Дюна', year: 2021, originalTitle: 'Dune', kpRating: '7,7', imdbRating: '101', actors: ['Актёр'], token: 'secret' };
    } },
    fetchJSON(address) {
      const url = new URL(address);
      if (url.hostname === 'tmdb.cub.best') {
        const query = url.searchParams.get('query');
        queries.push(query);
        return { results: query === 'Dune' ? [cub] : [] };
      }
      if (url.hostname === 'v3-cinemeta.strem.io') return { meta: cinema };
      return { results: { bindings: [] } };
    },
  });
  const result = await api.lookup({ ...movie, key: 'filmix:72', originalTitle: 'Dune' });
  assert.deepEqual(queries, ['Дюна', 'Dune']);
  assert.deepEqual(result.sources.map(s => s.source), ['CUB', 'Cinemeta', 'Filmix']);
  assert.deepEqual(result.sources[2].ratings, [{ name: 'Кинопоиск', value: 7.7, scale: 10 }]);
  assert.doesNotMatch(JSON.stringify(result), /secret/);
});

test('an unconfirmed translated title is not confused with a same-year foreign namesake', async () => {
  const api = titleInfo.create({ fetchJSON(address) {
    if (address.includes('wikidata')) return { results: { bindings: [] } };
    if (address.includes('tmdb.cub.best')) return {
      results: [{ title: 'Брат', original_title: 'Bhai', id: 361992, release_date: '1997-01-01', imdb_id: 'tt0135161' }],
    };
    return { metas: [{ name: 'Brother', id: 'tt0118767', type: 'movie', releaseInfo: '1997' }] };
  } });
  assert.deepEqual(await api.lookup({ title: 'Брат', type: 'movie', year: '1997' }), { sources: [], unavailable: [] });
});

test('a transliterated series must have a unique, matching original title and type in Wikidata', async () => {
  const query = { title:'Мастер и Маргарита', year:'2005', type:'tv' };
  const entry = { work:{value:'Q1'}, imdb:{value:'tt0403783'}, tv:{value:'6395'}, original:{value:query.title} };
  let rows = [entry];
  const seen = [];
  function lookup(key) {
    return titleInfo.create({ fetchJSON(address) {
      if (address.includes('tmdb.cub.best')) return {results:[]};
      if (address.includes('/catalog/')) return {metas:[
        {name:'The Master and Margarita',id:'tt0403783',type:'series',year:2005},
        {name:'Other',id:'tt99',type:'series',year:2005},
        {name:'Another',id:'tt11',type:'series',year:1990},
      ]};
      if (address.includes('/meta/')) return {meta:{id:'tt0403783',name:'Master i Margarita',year:2005,type:'series',imdbRating:7.5}};
      const sparql = new URL(address).searchParams.get('query');
      if (!sparql.includes('VALUES ?imdb')) return {results:{bindings:[]}};
      seen.push(sparql);
      return {results:{bindings:rows}};
    } }).lookup({ ...query, key });
  }
  assert.equal((await lookup()).sources[0].ratings[0].value,7.5);
  assert.equal((await lookup('tmdb:tv:6395')).sources[0].ratings[0].value,7.5);
  assert.deepEqual((await lookup('tmdb:tv:8080')).sources,[]);
  assert.match(seen[0],/VALUES \?imdb \{ "tt0403783" "tt99" \}/);
  assert.doesNotMatch(seen[0],/Мастер|tt11/);
  for (rows of [
    [{...entry,movie:{value:'42'}}],
    [{...entry,original:{value:'Другая история'}}],
    [{...entry,imdb:{value:'tt11'}}],
    [entry,{...entry,work:{value:'Q2'},imdb:{value:'tt99'}}],
  ]) assert.deepEqual((await lookup()).sources,[]);
});

test('a premiere one year later requires exact original title, director and a consistent Cinemeta ID', async () => {
  let actual = 'Александр Артурович Роу', id = 'tt0058374';
  const lookup = director => titleInfo.create({fetchJSON(address) {
    if (address.includes('tmdb.cub.best')) return {results:[]};
    if (address.includes('/catalog/')) return {metas:[{name:'Frosty',id:'tt0058374',type:'movie',year:'1965'}]};
    if (address.includes('/meta/')) return {meta:{name:'Frosty',id,type:'movie',year:1965,imdbRating:'6.4'}};
    const original = new URL(address).searchParams.get('query').includes('VALUES ?imdb');
    return {results:{bindings:original ? [{
      work:{value:'Q1'},imdb:{value:'tt0058374'},movie:{value:'20932'},
      original:{value:'Морозко'},director:{value:actual},
    }] : []}};
  }}).lookup({title:'Морозко',type:'movie',year:'1964',director});
  assert.deepEqual((await lookup('')).sources,[]);
  assert.deepEqual((await lookup('Другой Роу')).sources,[]);
  assert.deepEqual((await lookup('Роу')).sources,[]);
  assert.equal((await lookup('Александр Роу')).sources[0].year,'1965');
  id = 'tt123456';
  assert.deepEqual((await lookup('Александр Роу')).sources,[]);
});

test('an unavailable translation check reports only the failing source', async () => {
  let calls = 0;
  const api = titleInfo.create({ fetchJSON(address) {
    calls++;
    if (address.includes('tmdb.cub.best')) return { results: [cub] };
    throw new Error('Cinemeta offline');
  } });
  assert.deepEqual(await api.lookup({ ...movie, key: '' }), { sources: [], unavailable: ['Cinemeta'] });
  assert.equal(calls, 2);
});

test('Wikidata can still resolve a known catalog ID while both metadata providers are unavailable', async () => {
  const api = titleInfo.create({ fetchJSON(address) {
    if (!address.includes('wikidata')) throw new Error('network');
    assert.match(new URL(address).searchParams.get('query'), /wdt:P4947 "438631"/);
    return { results: { bindings: [
      review('Q150248', 'Q106515043', '74/100', '2023-07-10'),
    ] } };
  } });
  const result = await api.lookup(movie);
  assert.deepEqual(result.unavailable, ['CUB', 'Cinemeta']);
  assert.deepEqual(result.sources.map(s => s.source), ['Wikidata']);
  assert.equal(result.sources[0].ratings[0].value, 74);
});

test('identity-only responses do not create a blank display panel', async () => {
  const api = titleInfo.create({ fetchJSON(address) {
    if (address.includes('tmdb.cub.best')) return { results: [{ title: cub.title, id: cub.id }] };
    if (address.includes('wikidata')) return { results: { bindings: [] } };
    return { metas: [] };
  } });
  assert.deepEqual(await api.lookup(movie), { sources: [], unavailable: [] });
});

test('mismatched type, year, IDs and ambiguous title hits are excluded', async () => {
  for (const other of [{ year: '1984' }, { type: 'series' }, { imdb_id: 'tt123456' }, { moviedb_id: 1 }]) {
    const api = titleInfo.create({ fetchJSON(address) {
      if (address.includes('tmdb.cub.best')) return { results: [cub] };
      if (address.includes('/meta/')) return { meta: { ...cinema, ...other } };
      return { results: { bindings: [] } };
    } });
    assert.deepEqual((await api.lookup(movie)).sources.map(s => s.source), ['CUB']);
  }
  const ambiguous = titleInfo.create({ fetchJSON(address) {
    if (address.includes('tmdb.cub.best')) return { results: [cub, { ...cub, id: 9876 }] };
    return { metas: [] };
  } });
  assert.deepEqual((await ambiguous.lookup({ ...movie, key: '', originalTitle: 'Dune' })).sources, []);
});

test('concurrent requests share a lookup, failed providers can retry, and cache entries expire', async () => {
  let now = 123, calls = 0, available = false;
  const api = titleInfo.create({ now: () => now, timeout: 25, fetchJSON(address) {
    calls++;
    if (address.includes('tmdb.cub.best')) return { results: [cub] };
    if (address.includes('wikidata')) {
      if (!available) throw new Error('secret from transport');
      return { results: { bindings: [] } };
    }
    if (!available) return new Promise(() => {});
    return { meta: cinema };
  } });
  const [a, b] = await Promise.all([api.lookup(movie), api.lookup(movie)]);
  assert.equal(calls, 3);
  assert.deepEqual(a, b);
  assert.deepEqual(a.sources.map(row => row.source), ['CUB']);
  assert.deepEqual(a.unavailable.sort(), ['Cinemeta', 'Wikidata']);
  assert.doesNotMatch(JSON.stringify(a), /secret/);
  available = true;
  assert.deepEqual((await api.lookup(movie)).unavailable, []);
  await api.lookup(movie);
  assert.equal(calls, 6);
  now += 7 * 60 * 60 * 1000;
  await api.lookup(movie);
  assert.equal(calls, 9);
});

test('invalid references never trigger a provider request', async () => {
  let calls = 0;
  const api = titleInfo.create({ fetchJSON() { calls++; } });
  for (const patch of [
    { key: 'http://example.org' }, { key: 'imdb:tt12?key=demo' }, { key: 'filmix:0' },
    { key: 'tmdb:tv:1234' }, { title: '' }, { year: '2020&secret' }, { type: 'series' },
  ]) await assert.rejects(api.lookup({ ...movie, ...patch }), /Некорректная карточка/);
  assert.equal(calls, 0);
});

test('metadata transport uses only fixed HTTPS origins, rejects redirects, limits data and aborts a stuck request', async t => {
  let mode = 'valid', calls = 0, aborted = 0;
  t.mock.method(https, 'get', function (options, done) {
    calls++;
    assert.equal(arguments.length, 2);
    assert.equal(options.hostname, 'tmdb.cub.best');
    assert.equal(options.path, '/?id=1');
    assert.equal(options.headers.Authorization, undefined);
    const req = new EventEmitter();
    req.destroy = () => { aborted++; };
    process.nextTick(() => {
      if (mode === 'stuck') return;
      const response = new EventEmitter();
      response.statusCode = mode === 'redirect' ? 301 : 200;
      response.headers = { location: 'http://example.org' };
      done(response);
      response.emit('data', mode === 'large' ? Buffer.alloc(400 * 1024) : Buffer.from('{"results":[]}'));
      response.emit('end');
    });
    return req;
  });
  for (const bad of [
    'http://tmdb.cub.best/', 'https://user@tmdb.cub.best/', 'https://127.0.0.1/',
    'https://tmdb.cub.best:8080/', 'https://tmdb.cub.best.example.com/',
  ]) await assert.rejects(fetchJSON(bad, 25));
  assert.equal(calls, 0);
  const url = 'https://tmdb.cub.best/?id=1';
  assert.deepEqual(await fetchJSON(url, 25), { results: [] });
  for (mode of ['large', 'redirect', 'stuck']) await assert.rejects(fetchJSON(url, 25));
  assert.equal(aborted, 3);
});
