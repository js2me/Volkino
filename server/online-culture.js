'use strict';

// Public, server-rendered pages and the site's own embedded player. Never
// execute page scripts or follow an external player's URL.
var cultureVariant = require('./online-public-http').cultureVariant;
var cultureInfo = require('./online-info').culture;
var ID = /^([1-9]\d{0,9})\.([a-z0-9][a-z0-9_-]{0,148})$/;
var FREE = /^\/file\/start\/api_free_[a-z0-9_-]+(?:\/[a-z0-9_-]+)+\.m3u8$/i;

function unavailable() { return new Error('Культура.РФ: нет открытого видео во встроенном плеере'); }
function description(movie) {
  var value = movie.shortText || movie.annotation || movie.text;
  if (typeof value !== 'string') return '';
  // The site mixes HTML and editorial markup. Keep the visible link label.
  return value.slice(0, 5000)
    .replace(/\[ФОТОВРЕЗКА(?:=[^\]]*)?\][\s\S]*?(?:\[\/ФОТОВРЕЗКА\]|$)/gi, ' ')
    .replace(/\[\/?(?:P|BR|H[1-6]?|ЛИНИЯ)\s*\/?\]/gi, ' ')
    .replace(/\[\/?(?:HTML|B|I|U|S|URL(?:EXTERNAL|INTERNAL)?|STRONG|EM|ПРОИЗВЕДЕНИЕ)(?:=[^\]]*)?\]/gi, '');
}
function pageData(html) {
  var match = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  try {
    var data = match && JSON.parse(match[1]).props.pageProps;
    if (data) return data;
  } catch (_) {}
  throw new Error('Культура.РФ: не удалось прочитать страницу');
}

// These masters contain complete, self-contained HLS renditions. Reject
// encrypted or more complex manifests instead of stripping their directives.
function levels(master) {
  var lines = master.body.trim().split(/\r?\n/), result = [];
  if (lines.shift() !== '#EXTM3U' || lines.length > 128) throw unavailable();
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line || /^#EXT-X-(?:VERSION:\d+|INDEPENDENT-SEGMENTS)$/.test(line)) continue;
    var resolution = /[,:]RESOLUTION=\d+x(\d{3,4})(?:,|$)/.exec(line);
    if (!/^#EXT-X-STREAM-INF:/.test(line) || !resolution || !lines[i + 1]) throw unavailable();
    result.push({ quality: Number(resolution[1]), address: cultureVariant(lines[++i].trim(), master.address) });
  }
  if (!result.length) throw unavailable();
  return result.sort(function (a, b) { return b.quality - a.quality; });
}

function create(client, text, flagged, clock) {
  var now = clock || Date.now;
  var cards = new Map();

  function blocked(item) {
    return flagged(item) || item.isPaid || item.isPrivate || item.isRestricted || item.isBlocked ||
      item.requiresAuth || item.geoBlocked || item.drm || item.hasAds || item.showWatermark;
  }

  async function page(path, deadline) {
    return pageData(await client.culturePage(path, deadline));
  }

  async function release(id, deadline) {
    var parts = typeof id === 'string' && ID.exec(id);
    if (!parts) throw new Error('Некорректный идентификатор Культура.РФ');
    var movie = (await page('/live/movies/' + parts[1] + '/' + parts[2], deadline)).movie;
    if (!movie || String(movie._id) !== parts[1] || movie.name !== parts[2] ||
        movie.status !== 'published' || movie.playerType !== 'builtIn' || movie.externalUrl ||
        blocked(movie) || (movie.useRights && movie.useRights !== 'Разрешено') ||
        (movie.rightsLicenseExpirationDate && !(Date.parse(movie.rightsLicenseExpirationDate) > now())) ||
        (movie.fromDate && !(Date.parse(movie.fromDate) <= now())) ||
        (movie.toDate && !(Date.parse(movie.toDate) > now())) || !Array.isArray(movie.materials)) return;
    var title = text(movie.title), rows = [], seen = new Set();
    movie.materials.forEach(function (material) {
      if (!material || material.status !== 'published' || material.type !== 'video' ||
          material.player || material.playerMock || blocked(material) || !Array.isArray(material.files) ||
          !Number.isSafeInteger(material._id) || material._id < 1 || seen.has(material._id)) return;
      var video = material.files.find(function (file) {
        return file && file.type === 'video' && Number.isSafeInteger(file._id) && file._id > 0 &&
          !file.acl && !blocked(file) && typeof file.publicId === 'string' &&
          file.publicId.length < 2048 && FREE.test(file.publicId);
      });
      if (!video) return;
      seen.add(material._id);
      var size = Number(video.size);
      rows.push({
        id: material._id, path: text(material.title).replace(/[\\/]/g, ' ') || title,
        length: Number.isSafeInteger(size) && size > 0 ? size : 0,
        videoId: video._id, publicId: video.publicId,
      });
    });
    if (!title || !rows.length) return;
    var synopsis = description(movie);
    return {
      rows: rows, title: title, isSeries: rows.length > 1 || !!movie.isSerial,
      year: /^\d{4}$/.test(String(movie.year)) ? String(movie.year) : '',
      originalTitle: text(movie.originalTitle), info: cultureInfo(movie, synopsis),
      description: text(synopsis, 320),
    };
  }

  async function search(query) {
    var deadline = now() + 20000;
    var data = await page('/live/cinema/movies' + (query ? '?query=' + encodeURIComponent(query) : ''), deadline);
    if (!Array.isArray(data.movies)) throw new Error('Культура.РФ: каталог недоступен');
    var ids = [];
    data.movies.some(function (movie) {
      if (!movie || blocked(movie) || !Number.isSafeInteger(movie._id) || typeof movie.name !== 'string') return false;
      var id = movie._id + '.' + movie.name;
      if (ID.test(id) && ids.indexOf(id) < 0) ids.push(id);
      return ids.length === 8;
    });
    // Only detail pages distinguish native video from external embeds. Bound
    // the work per search and cache just the summaries, never playback URLs.
    var results = [], index = 0, failures = 0;
    async function worker() {
      while (index < ids.length) {
        var position = index++, id = ids[position], card = cards.get(id);
        if (!card || card.expires <= now()) {
          try {
            var item = await release(id, deadline);
            card = { expires: now() + 300000, value: item && {
              id: id, title: item.title, type: item.isSeries ? 'tv' : 'movie',
              year: item.year, description: item.description,
            } };
            if (cards.size >= 128) cards.delete(cards.keys().next().value);
            cards.set(id, card);
          } catch (_) { failures++; continue; }
        }
        if (card.value) results[position] = card.value;
      }
    }
    await Promise.all([worker(), worker()]);
    results = results.filter(Boolean);
    if (!results.length && failures) throw new Error('Культура.РФ: не удалось проверить доступность видео');
    if (!results.length && ids.length) return { results: [], hint: unavailable().message };
    return { results: results };
  }

  async function player(row, deadline) {
    var embed = await page('/embedded/material/' + row.id, deadline);
    var media = embed.material;
    if (!media || embed.playerMarkup || media._id !== row.id || media.videoId !== row.videoId ||
        blocked(media) || !Array.isArray(media.sources)) throw unavailable();
    var source = media.sources.find(function (entry) {
      return entry && !blocked(entry) && /^application\/(?:x-mpegurl|vnd\.apple\.mpegurl)$/i.test(entry.type);
    });
    if (!source || cultureVariant(source.src) !== 'https://video-playlist.culture.ru' + row.publicId)
      throw unavailable();
    var master = await client.cultureMaster(source.src, deadline);
    return { address: source.src, levels: levels(master) };
  }

  async function post(id) {
    var deadline = now() + 20000;
    var item = await release(id, deadline);
    if (!item) throw unavailable();
    // The UI offers quality limits. Discover them once for the release, then
    // resolve the selected episode's actual renditions when playback starts.
    var first = await player(item.rows[0], deadline);
    var limits = Array.from(new Set(first.levels.map(function (v) { return v.quality; })));
    return { title: item.title, year: item.year, originalTitle: item.originalTitle, info: item.info,
      isSeries: item.isSeries, files: item.rows.map(function (row) {
      return { id: row.id, path: row.path, length: row.length, qualities: limits };
    }) };
  }

  async function grant(id, fileId, quality) {
    var deadline = now() + 20000;
    var item = await release(id, deadline);
    var row = item && item.rows.find(function (entry) { return entry.id === fileId; });
    if (!row) throw unavailable();
    var video = await player(row, deadline);
    if (!quality) return client.grant('culture', video.address);
    var level = video.levels.find(function (v) { return v.quality <= quality; });
    return client.grant('culture', (level || video.levels[video.levels.length - 1]).address);
  }

  return { search: search, post: post, grant: grant };
}

module.exports = { create: create };
