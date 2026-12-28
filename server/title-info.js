'use strict';

// Explicit per-title lookup, independent of the selected catalog and torrent search.
const fetchJSON = require('./title-info-http');
const wikidata = require('./title-info-wikidata');
const clean = require('./catalog').text;
const normalize = require('./title-search').normalize;

function text(value, length) {
  if (typeof value !== 'string') return '';
  return clean(value.slice(0, 3000)).slice(0, length || 180);
}
function year(value) {
  const match = String(value || '').match(/^(18\d\d|19\d\d|20\d\d)(?:\D|$)/);
  return match ? match[1] : '';
}
function context(q) {
  const key = q.key || '';
  const tmdb = /^tmdb:(movie|tv):([1-9]\d{0,11})$/.exec(key);
  const imdb = /^imdb:(tt\d{1,12})$/.exec(key);
  const filmix = /^filmix:([1-9]\d{0,9})$/.exec(key);
  const title = text(q.title);
  if (!title || typeof key !== 'string' || (q.type !== 'tv' && q.type !== 'movie') ||
      (key && !tmdb && !imdb && !filmix) || (tmdb && tmdb[1] !== q.type) ||
      (filmix && Number(filmix[1]) > 2147483647) || (q.year && year(q.year) !== String(q.year))) {
    throw new Error('Некорректная карточка фильма или сериала');
  }
  return {
    type: q.type, title: title, originalTitle: text(q.originalTitle), year: year(q.year),
    director: text(q.director, 100),
    tmdb: tmdb ? tmdb[2] : '', imdb: imdb ? imdb[1] : '', filmix: filmix ? Number(filmix[1]) : 0,
  };
}
function names(c) {
  const original = c.originalTitle;
  return original && normalize(original) !== normalize(c.title) ? [c.title, original] : [c.title];
}
function matches(c, titles) {
  const wanted = names(c).map(normalize).filter(Boolean);
  return titles.some(function (name) { return wanted.indexOf(normalize(text(name))) >= 0; });
}
function compatibleYear(c, actual) {
  return !c.year || !actual || c.year === actual;
}
function unique(items, id) {
  const distinct = new Map();
  items.forEach(function (item) { distinct.set(id(item), item); });
  return distinct.size === 1 ? items[0] : null;
}

function card(source, title, date, description) {
  return { source: source, title: text(title), year: year(date), description: text(description, 480), ratings: [], facts: [] };
}
function fact(info, label, value) {
  if (Array.isArray(value)) value = value.slice(0, 6).map(function (v) { return text(v, 60); }).filter(Boolean).join(', ');
  value = text(value, 220);
  if (value) info.facts.push({ label: label, value: value });
}
function rate(info, name, value) {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const n = Number(String(value).replace(',', '.'));
  if (n > 0 && n <= 10) info.ratings.push({ name: name, value: Math.round(n * 10) / 10, scale: 10 });
}

async function cub(c, get, read) {
  if (!c.tmdb && !c.imdb && !c.year) return null;
  const base = 'https://tmdb.cub.best/?cat=' + c.type;
  const tv = c.type === 'tv';
  const queries = c.tmdb ? ['&id=' + c.tmdb] : names(c).map(function (name) {
    return '&query=' + encodeURIComponent(name) + (c.year ? '&airdate=' + c.year : '') + '&sort=popular';
  });
  for (const query of queries) {
    const result = await get(base + query);
    if (!result || !Array.isArray(result.results)) throw new Error('Некорректный ответ CUB');
    const rows = result.results.filter(function (m) {
      if (!m || !/^[1-9]\d{0,11}$/.test(String(m.id)) || !text(tv ? m.name : m.title)) return false;
      if (m.media_type && m.media_type !== c.type) return false;
      const date = year(tv ? m.first_air_date : m.release_date);
      if (!compatibleYear(c, date)) return false;
      if (c.tmdb && String(m.id) !== c.tmdb) return false;
      if (c.imdb && m.imdb_id && m.imdb_id !== c.imdb) return false;
      if (c.tmdb) return true;
      if (c.imdb) return m.imdb_id === c.imdb;
      const aliases = [m.title, m.name, m.original_title, m.original_name]
        .concat(Array.isArray(m.names) ? m.names.slice(0, 12) : []);
      if (names(c).length > 1 && !aliases.some(function (value) {
        return normalize(text(value)) === normalize(c.originalTitle);
      })) return false;
      return date === c.year && matches(c, aliases);
    });
    const m = unique(rows, function (row) { return row.id; });
    if (!m) continue;
    const original = text(tv ? m.original_name : m.original_title);
    // A translation and year alone can still name a different film. For
    // instance "Брат" (1997) is also the Russian title of the Indian Bhai.
    if (!c.imdb && !c.tmdb && original && !matches(c, [original])) {
      if (!/^tt\d{1,12}$/.test(m.imdb_id)) continue;
      const candidates = await read('Cinemeta', function () { return cinemaSearch(c, c.title, get); });
      if (!candidates || !candidates.some(function (item) { return item.id === m.imdb_id; })) continue;
    }
    const date = tv ? m.first_air_date : m.release_date;
    const info = card('CUB', tv ? m.name : m.title, date, m.overview);
    rate(info, 'TMDB', m.vote_average);
    rate(info, 'Кинопоиск', m.kp_rating);
    rate(info, 'IMDb', m.imdb_rating);
    if (original !== info.title) fact(info, 'В оригинале', original);
    if (/^\d{4}-\d\d-\d\d$/.test(date)) fact(info, 'Премьера', date.split('-').reverse().join('.'));
    if (Number.isSafeInteger(m.vote_count) && m.vote_count > 0) fact(info, 'Голосов на TMDB', String(m.vote_count));
    if (tv && m.seasons && typeof m.seasons === 'object' && !Array.isArray(m.seasons)) {
      const seasons = Object.keys(m.seasons).filter(function (s) { return /^[1-9]\d{0,2}$/.test(s); });
      if (seasons.length) fact(info, 'Сезонов', String(seasons.length));
    }
    return { card: info, tmdb: String(m.id), imdb: /^tt\d{1,12}$/.test(m.imdb_id) ? m.imdb_id : '' };
  }
  return null;
}

async function cinemaSearch(c, query, get, includePremiere) {
  const type = c.type === 'tv' ? 'series' : 'movie';
  const result = await get('https://v3-cinemeta.strem.io/catalog/' + type + '/top/search=' + encodeURIComponent(query) + '.json');
  if (!result || !Array.isArray(result.metas)) throw new Error('Некорректный ответ Cinemeta');
  return result.metas.filter(function (m) {
    const date = m && year(m.releaseInfo || m.year);
    return m && m.type === type && typeof m.id === 'string' && /^tt\d{1,12}$/.test(m.id) &&
      (date === c.year || (includePremiere && c.director && c.type === 'movie' && Number(date) === Number(c.year) + 1));
  });
}

function sameDirector(name, actual) {
  const expected = normalize(name).split(' '), parts = normalize(actual).split(' ');
  if (expected.length < 2 || parts.length < 2) return false;
  // A middle name may be present only in Wikidata.
  return expected[0] === parts[0] && expected[expected.length - 1] === parts[parts.length - 1];
}

async function originalCandidate(c, candidates, get, read) {
  const ids = Array.from(new Set(candidates.map(function (m) { return m.id; })));
  if (!ids.length || ids.length > 6) return null;
  const rows = await read('Wikidata', function () { return wikidata.originals(ids, c.type, get); });
  if (!rows) return null;
  const found = unique(rows.filter(function (row) {
    if (!matches(c, [row.title]) || (c.tmdb && c.tmdb !== row.tmdb)) return false;
    if (c.director && !sameDirector(c.director, row.director)) return false;
    return true;
  }), function (row) { return row.work + ':' + row.imdb; });
  return found && candidates.find(function (m) { return m.id === found.imdb; });
}

async function cinemeta(c, get, read) {
  const base = 'https://v3-cinemeta.strem.io/';
  const type = c.type === 'tv' ? 'series' : 'movie';
  let id = c.imdb, verifiedYear = '';
  if (!id && c.year) {
    const alternatives = [];
    for (const query of names(c).reverse()) {
      const candidates = await cinemaSearch(c, query, get, true);
      const rows = candidates.filter(function (m) {
        return year(m.releaseInfo || m.year) === c.year && matches(c, [m.name, m.originalTitle]);
      });
      const found = unique(rows, function (m) { return m.id; });
      if (found) { id = found.id; break; }
      if (!rows.length) candidates.forEach(function (m) { alternatives.push(m); });
    }
    if (!id && /[а-яё]/i.test(c.title)) {
      const found = await originalCandidate(c, alternatives, get, read);
      if (found) {
        id = found.id;
        // Production and premiere can straddle New Year. Accept the later
        // premiere only after both original title and director were verified.
        verifiedYear = year(found.releaseInfo || found.year);
      }
    }
  }
  if (!id) return null;
  const data = await get(base + 'meta/' + type + '/' + id + '.json');
  const m = data && data.meta;
  if (!m || m.type !== type || (m.imdb_id || m.id) !== id || (m.id && m.id !== id) || !text(m.name)) return null;
  const date = year(m.releaseInfo || m.year || m.released);
  if ((verifiedYear ? verifiedYear !== date : !compatibleYear(c, date)) ||
      (c.tmdb && m.moviedb_id && String(m.moviedb_id) !== c.tmdb)) return null;
  const info = card('Cinemeta', m.name, date, m.description);
  rate(info, 'IMDb', m.imdbRating);
  fact(info, c.type === 'tv' ? 'Серия' : 'Длительность', text(m.runtime).replace(/ min$/, ' мин'));
  fact(info, 'Страны', m.country);
  fact(info, 'Жанры', m.genres || m.genre);
  fact(info, 'Режиссёр', m.director);
  fact(info, 'В ролях', m.cast);
  fact(info, 'Награды', m.awards);
  return { card: info, imdb: id, tmdb: /^[1-9]\d{0,11}$/.test(String(m.moviedb_id)) ? String(m.moviedb_id) : '' };
}

async function filmixCard(c, filmix) {
  const m = await filmix.details(c.filmix);
  if (!m || Number(m.id) !== c.filmix || (m.type && m.type !== c.type) ||
      !text(m.title) || !compatibleYear(c, year(m.year))) return null;
  const info = card('Filmix', m.title, m.year, m.description);
  rate(info, 'Кинопоиск', m.kpRating);
  rate(info, 'IMDb', m.imdbRating);
  fact(info, 'В оригинале', m.originalTitle);
  fact(info, 'Страны', m.countries);
  fact(info, 'Жанры', m.genres);
  fact(info, 'Режиссёр', m.directors);
  fact(info, 'В ролях', m.actors);
  return info;
}

function bounded(load, ms) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () { reject(new Error('Время ожидания истекло')); }, ms);
    Promise.resolve().then(load).then(function (value) {
      clearTimeout(timer); resolve(value);
    }, function (error) {
      clearTimeout(timer); reject(error);
    });
  });
}

// Reuse the ratings matchers without fetching ratings, descriptions and
// other providers after an unambiguous cross-reference has been found.
async function identify(context, get, filmix, timeout) {
  const c = Object.assign({}, context);
  let failure;
  async function tryRead(_provider, fn) {
    try { return await fn(); }
    catch (error) { failure = error; return null; }
  }
  if (c.filmix && filmix && (!c.year || names(c).length === 1)) {
    const m = await bounded(function () { return filmix.details(c.filmix); }, timeout);
    if (!m || Number(m.id) !== c.filmix || (m.type && m.type !== c.type) ||
        !text(m.title) || !compatibleYear(c, year(m.year))) return null;
    c.title = text(m.title);
    c.originalTitle = text(m.originalTitle) || c.originalTitle;
    c.year = year(m.year) || c.year;
  }
  if (!c.year && !c.imdb && !c.tmdb) return null;
  const matchers = c.tmdb ? [cub] : c.imdb ? [cinemeta, cub] : [cub, cinemeta];
  for (const match of matchers) {
    // A name-based Cinemeta fallback must match the supplied original title.
    const criteria = match === cinemeta && c.originalTitle && !c.imdb
      ? Object.assign({}, c, {title: c.originalTitle}) : c;
    const hit = await tryRead(match.name, function () { return match(criteria, get, tryRead); });
    if (!hit || (c.imdb && !hit.tmdb) || (c.tmdb && !hit.imdb)) continue;
    // A partial match (e.g. Cinemeta with IMDb only) may still need the
    // original search terms for a later exact-ID cross-reference.
    return {
      type: c.type, title: c.title, originalTitle: c.originalTitle,
      year: hit.card.year || c.year, tmdb: hit.tmdb, imdb: hit.imdb,
    };
  }
  if (failure) throw failure;
  return null;
}

function create(options) {
  options = options || {};
  const cache = new Map();
  const pending = new Map();
  const now = options.now || Date.now;
  const timeout = options.timeout || 3500;

  async function load(c) {
    const unavailable = [];
    const deadline = Date.now() + Math.min(timeout * 3, 9000);
    const searches = new Map();
    async function get(url) {
      if (searches.has(url)) return searches.get(url);
      const ms = Math.min(timeout, deadline - Date.now());
      if (ms <= 0) throw new Error('Время ожидания истекло');
      const response = options.fetchJSON ? bounded(function () { return options.fetchJSON(url); }, ms) : fetchJSON(url, ms);
      if (url.indexOf('/catalog/') !== -1) searches.set(url, response);
      return response;
    }
    async function read(name, fn) {
      try { return await fn(); }
      catch (_) {
        if (unavailable.indexOf(name) < 0) unavailable.push(name);
        return null;
      }
    }
    // Filmix search lacks a verified type. Use extras only for an exact post ID.
    const filmix = c.filmix && options.filmix ? read('Filmix', function () {
      return bounded(function () { return filmixCard(c, options.filmix); }, timeout);
    }) : null;
    if (!c.year && filmix) {
      const local = await filmix;
      if (local) c.year = local.year;
    }
    // Start with the direct ID, then pass its verified cross-reference to the
    // other providers. Multiple identically named works never pick a first hit.
    const first = c.imdb ? 'Cinemeta' : 'CUB';
    const second = c.imdb ? 'CUB' : 'Cinemeta';
    async function lookup(name) {
      return read(name, function () { return name === 'CUB' ? cub(c, get, read) : cinemeta(c, get, read); });
    }
    function reference(hit) {
      c.imdb = c.imdb || hit.imdb;
      c.tmdb = c.tmdb || hit.tmdb;
      c.year = c.year || hit.card.year;
      return read('Wikidata', function () { return wikidata(c, get); });
    }
    const primary = await lookup(first);
    let reviews = primary && reference(primary);
    const secondary = await lookup(second);
    if (!primary && secondary) reviews = reference(secondary);
    // If both metadata services are down, a catalog ID is still an exact
    // Wikidata lookup. Never override a reported identity mismatch this way.
    if (!primary && !secondary && (c.imdb || c.tmdb) &&
        unavailable.indexOf(first) >= 0 && unavailable.indexOf(second) >= 0) {
      reviews = read('Wikidata', function () { return wikidata(c, get); });
    }
    const cards = [primary && primary.card, secondary && secondary.card, await reviews, await filmix]
      .filter(function (item) { return item && (item.ratings.length || item.facts.length || item.description); });
    return { sources: cards, unavailable: unavailable };
  }

  async function lookup(q) {
    const c = context(q);
    const key = JSON.stringify(c);
    const old = cache.get(key);
    if (old && old.expires > now()) return old.value;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 8) throw new Error('Слишком много запросов. Попробуйте позже.');
    const request = load(c);
    pending.set(key, request);
    try {
      const value = await request;
      if (!value.unavailable.length) {
        cache.delete(key);
        if (cache.size >= 64) cache.delete(cache.keys().next().value);
        cache.set(key, { value: value, expires: now() + (value.sources.length ? 21600000 : 300000) });
      }
      return value;
    } finally {
      pending.delete(key);
    }
  }
  return { lookup: lookup };
}

module.exports = { create: create, context: context, identify: identify };
