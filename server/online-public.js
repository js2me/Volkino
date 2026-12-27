'use strict';

// Public metadata is converted to the same file list for both players. Only
// the helper ever sees provider URLs, including signed HLS query strings.
var crypto = require('crypto');
var transport = require('./online-public-http');
var ARCHIVE = 'https://archive.org';
var ANILIBRIA = 'https://anilibria.top/api/v1';
var MOVIES = ['feature_films', 'classic_cartoons', 'animationandcartoons'];
var PUBLIC = MOVIES.concat(['opensource_movies', 'prelinger']);

var info = require('./online-info');
var text = info.text;

function validId(source, id) {
  if (typeof id !== 'string') return false;
  if (source === 'archive') return /^[a-z0-9_-][a-z0-9_.-]{0,159}$/i.test(id);
  return source === 'anilibria' && /^[1-9]\d{0,9}$/.test(id);
}

function flagged(item) {
  return ['access-restricted-item', 'is_dark', 'is_restricted', 'is_private',
    'noindex', 'private', 'restricted', 'is_blocked_by_geo', 'is_blocked_by_copyrights',
    'is_paid', 'is_premium'].some(function (field) {
    var value = item[field];
    return value != null && !/^(?:false|0|no|)$/i.test(String(value));
  });
}

function animeType(item) {
  return item.type && /^(?:movie|film)$/i.test(item.type.value) ? 'movie' : 'tv';
}

function searchURL(source, query) {
  if (source === 'anilibria') {
    return ANILIBRIA + (query ? '/app/search/releases?query=' + encodeURIComponent(query)
      : '/anime/releases/latest?limit=20');
  }
  if (source !== 'archive') throw new Error('Неизвестный источник видео');
  var collections = query ? PUBLIC : MOVIES;
  var expression = 'mediatype:movies AND (collection:' + collections.join(' OR collection:') +
    ') AND format:("MPEG4" OR "h.264" OR "512Kb MPEG4")' +
    ' AND NOT access-restricted-item:true AND NOT noindex:true';
  if (query) {
    // Search for a literal title, not a user-provided Archive query expression.
    var title = query.replace(/[\\"]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title) throw new Error('Введите название видео');
    expression += ' AND title:("' + title + '")';
  }
  return ARCHIVE + '/advancedsearch.php?q=' + encodeURIComponent(expression) +
    '&fl%5B%5D=title,identifier,year,description,access-restricted-item,noindex' +
    '&sort%5B%5D=downloads%20desc&rows=20&output=json';
}

function results(source, response) {
  var anime = source === 'anilibria';
  var rows = anime ? response : response && response.response && response.response.docs;
  if (!Array.isArray(rows)) throw new Error('Источник не вернул список видео');
  var found = [], seen = new Set();
  for (var i = 0; i < rows.length && found.length < 20; i++) {
    var row = rows[i];
    if (!row || flagged(row)) continue;
    var id = anime ? String(row.id) : row.identifier;
    var name = anime ? row.name && (row.name.main || row.name.english) : row.title;
    var title = text(name);
    if (!title || !validId(source, id) || seen.has(id)) continue;
    seen.add(id);
    found.push({
      id: id, title: title, year: /^\d{4}$/.test(String(row.year)) ? String(row.year) : '',
      type: anime ? animeType(row) : 'movie', description: text(row.description, 650),
    });
  }
  return { results: found };
}

function playable(id, path, variants) {
  variants.sort(function (a, b) { return b.quality - a.quality || b.length - a.length; });
  return {
    file: {
      id: id, path: path, length: variants[0].length,
      qualities: Array.from(new Set(variants.map(function (v) { return v.quality; }).filter(Boolean))),
    },
    variants: variants,
  };
}

function archiveRelease(id, data) {
  var meta = data && data.metadata;
  if (!meta || meta.identifier !== id || meta.mediatype !== 'movies' || flagged(data) ||
      flagged(meta) || !Array.isArray(data.files) ||
      ![].concat(meta.collection).some(function (name) { return PUBLIC.indexOf(name) >= 0; }))
    throw new Error('Internet Archive: видео недоступно для открытого просмотра');
  var groups = new Map();
  data.files.forEach(function (entry) {
    if (!entry || flagged(entry) || typeof entry.name !== 'string' ||
        !/\.mp4$/i.test(entry.name) || entry.name.length > 600 ||
        /[\\\x00-\x1f]/.test(entry.name)) return;
    var segments = entry.name.split('/');
    if (segments.some(function (part) { return !part || part === '.' || part === '..'; })) return;
    var name = entry.original && typeof entry.original === 'string' ? entry.original : entry.name;
    var variants = groups.get(name);
    if (!variants) {
      if (groups.size >= 1000) return;
      groups.set(name, variants = []);
    }
    var height = Number(entry.height), size = Number(entry.size);
    variants.push({
      address: ARCHIVE + '/download/' + id + '/' + segments.map(encodeURIComponent).join('/'),
      name: entry.name,
      quality: Number.isInteger(height) && height >= 100 && height <= 8640 ? height : 0,
      length: Number.isSafeInteger(size) && size > 0 ? size : 0,
    });
  });
  var rows = [];
  groups.forEach(function (variants, name) {
    // 48 bits fit exactly in both JavaScript numbers and Android's long.
    var fileId = crypto.createHash('sha256').update(name).digest().readUIntBE(0, 6) + 1;
    var row = playable(fileId, '', variants);
    row.file.path = text(variants[0].name, 600) || text(meta.title) || id;
    rows.push(row);
  });
  rows.sort(function (a, b) { return a.file.path.localeCompare(b.file.path, undefined, { numeric: true }); });
  return { title: text(meta.title) || id, year: text(meta.year || meta.date, 4),
    isSeries: false, rows: rows, info: info.archive(meta) };
}

function animeRelease(id, data) {
  if (!data || String(data.id) !== id || flagged(data) || !Array.isArray(data.episodes))
    throw new Error('AniLibria: релиз недоступен для открытого просмотра');
  var title = text(data.name && (data.name.main || data.name.english)) || 'AniLibria';
  var series = animeType(data) === 'tv' || data.episodes.length > 1;
  var rows = [], seen = new Set();
  data.episodes.forEach(function (episode) {
    if (!episode || flagged(episode) || (episode.release_id && String(episode.release_id) !== id)) return;
    var ordinal = Number(episode.ordinal);
    if (!Number.isSafeInteger(ordinal) || ordinal <= 0 || seen.has(ordinal)) return;
    var variants = [];
    [1080, 720, 480].forEach(function (quality) {
      var address = episode['hls_' + quality];
      if (transport.isPlaylist(address)) variants.push({ address: address, quality: quality, length: 0 });
    });
    if (!variants.length) return;
    seen.add(ordinal);
    var label = text(episode.name || episode.name_english);
    var path = series ? 'Серия ' + ordinal + (label ? ' · ' + label : '') : title;
    rows.push(playable(ordinal, path.replace(/\//g, ' '), variants));
  });
  rows.sort(function (a, b) { return a.file.id - b.file.id; });
  return { title: title, year: text(data.year, 4), originalTitle: text(data.name && data.name.english),
    isSeries: series, rows: rows, info: info.anime(data) };
}

function create(options) {
  var client = transport.create(options || {});
  var culture = require('./online-culture').create(client, text, flagged, options && options.now);

  async function search(source, query) {
    if (typeof query !== 'string' || query.length > 160 || /[\x00-\x1f]/.test(query))
      throw new Error('Введите название длиной до 160 символов');
    if (source === 'culture') return culture.search(query.trim());
    return results(source, await client.json(searchURL(source, query.trim())));
  }

  async function release(source, id) {
    if (!validId(source, id)) throw new Error('Некорректный идентификатор видео');
    var item = source === 'archive'
      ? archiveRelease(id, await client.json(ARCHIVE + '/metadata/' + id))
      : animeRelease(id, await client.json(ANILIBRIA + '/anime/releases/' + id));
    if (!item.rows.length) throw new Error('Нет доступных видео для открытого просмотра');
    return item;
  }

  async function post(source, id) {
    if (source === 'culture') return culture.post(id);
    var item = await release(source, id);
    return { title: item.title, year: /^\d{4}$/.test(item.year) ? item.year : '', originalTitle: item.originalTitle,
      isSeries: item.isSeries, info: item.info, files: item.rows.map(function (row) { return row.file; }) };
  }

  async function grant(source, id, fileId, quality) {
    if (!Number.isSafeInteger(fileId) || fileId < 1 || !Number.isInteger(quality) || quality < 0)
      throw new Error('Некорректное видео или качество');
    if (source === 'culture') return culture.grant(id, fileId, quality);
    // Re-check access at play time. No client-supplied playback URL or stale link.
    var item = await release(source, id);
    var row = item.rows.find(function (row) { return row.file.id === fileId; });
    var variant = row && row.variants.find(function (v) { return !quality || v.quality === quality; });
    if (!variant) throw new Error('Видео или выбранное качество недоступно');
    return client.grant(source, variant.address);
  }

  return { search: search, post: post, grant: grant, stream: client.stream };
}

module.exports = { create: create };
