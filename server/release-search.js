'use strict';
// webOS runs Node 8. Keep this cache in the helper process, never on disk.
var core = require('./core'), titles = require('./title-search');
var freshFor = 45000, staleFor = 6 * 60 * 60 * 1000, maxBytes = 2 * 1024 * 1024;

function delay(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

function create(options) {
  var cfg = options.config, mode = cfg.searchProvider, now = options.now || Date.now;
  var cache = new Map(), pending = new Map(), bytes = 0;
  function remember(key, value, savedAt) {
    var size = Buffer.byteLength(JSON.stringify(value));
    if (cache.has(key)) {
      bytes -= cache.get(key).size;
      cache.delete(key);
    }
    if (size > maxBytes) return;
    cache.set(key, {time: now(), savedAt: savedAt === undefined ? now() : savedAt, value: value, size: size});
    bytes += size;
    while (bytes > maxBytes || cache.size > 24) {
      var first = cache.keys().next().value;
      bytes -= cache.get(first).size;
      cache.delete(first);
    }
  }

  async function load(base, path, data, auth, parse, timeout) {
    for (var attempt = 0; ; attempt++) {
      try {
        var body = await options.request(base, path, data, auth, timeout || 5500, true);
        var parsed = JSON.parse(body);
        return parse ? parse(parsed) : parsed;
      } catch (error) {
        // A single retry tolerates gateway errors and dropped connections.
        if (attempt || (error.status && error.status < 500 && error.status !== 408)) throw error;
        await delay(300);
      }
    }
  }

  function start(key, queries, context, saved) {
    var rows = [], failed = new Set(), providers = new Set(), reason = '';
    var tasks = [], early, timer;
    var preview = new Promise(function (resolve) { early = resolve; });
    var rank = context && function (title) { return titles.score({title:title}, context, true); };
    function snapshot() {
      return {results:core.mergeReleases(rows, rank), provider:Array.from(providers).sort().join(' + ')};
    }
    function source(name, fetch) {
      return Promise.all(queries.map(async function (query) {
        try {
          var items = await fetch(encodeURIComponent(query));
          providers.add(name);
          rows = rows.concat(items);
          // Allow fast sources to finish together before showing a partial list.
          if (items.length && !timer) timer = setTimeout(function () {
            early(Object.assign(snapshot(), {pending:true, notice:'Ищем ещё раздачи…'}));
          }, 400);
        } catch (_) { failed.add(name); }
      }));
    }
    if (mode === 'vilkadb' || mode === 'vilka-only') {
      tasks.push(source('VilkaDB', function (query) {
        return load('https://fxmlparsers.in.net', '/VilkaDB/?id=tmdb&torr_only=1&torr=' + query,
          null, null, function (page) { return core.vilkaResults(page, rank); });
      }));
    }
    if (mode === 'jacred') {
      if (!cfg.jacredUrl) throw new Error('Укажите адрес Jacred в настройках');
      tasks.push(source('Jacred', function (query) {
        return load(cfg.jacredUrl, '/api/v1.0/torrents?search=' + query +
          (cfg.jacredApiKey ? '&apikey=' + encodeURIComponent(cfg.jacredApiKey) : ''), null, null,
          function (r) { return core.normalize(r.Results || r.results || r, rank); });
      }));
    }
    var supplement = mode === 'vilkadb' && options.base && (!options.indexAvailable || options.indexAvailable());
    if (mode === 'torrserver' || mode === 'torznab' || supplement) {
      var torznab = mode === 'torznab', name = torznab ? 'Torznab' : 'Rutor';
      // Read the settings once per search. Never enable an index without a user action.
      tasks.push(load(options.base, '/settings', {action:'get'}, options.auth, null, 2500)
        .then(function (settings) {
          if (!settings[torznab ? 'EnableTorznabSearch' : 'EnableRutorSearch']) {
            if (mode !== 'vilkadb') {
              reason = torznab ? 'Включите Torznab и добавьте индексаторы в настройках TorrServer.' :
                'Поиск Rutor выключен в TorrServer. Включите его в настройках.';
            }
            return;
          }
          return source(name, function (query) {
            return load(options.base, (torznab ? '/torznab' : '') + '/search/?query=' + query,
              null, options.auth, function (r) { return core.normalize(r, rank); });
          });
        }).catch(function () { failed.add(name); }));
    }
    var complete = Promise.all(tasks).then(function () {
      clearTimeout(timer);
      pending.delete(key);
      var result = snapshot();
      var unavailable = Array.from(failed).sort().join(', ');
      if (failed.size && !rows.length && saved) {
        // A quick failure can finish before the UI sends its follow-up. Keep
        // the failure status, without extending the original results' lifetime.
        result = Object.assign({}, saved.value, {
          stale:true, notice:'Не удалось обновить раздачи. Показан сохранённый список.'
        });
        remember(key, result, saved.savedAt);
        return result;
      }
      if (failed.size) {
        result.partial = true;
        result.notice = 'Получены не все ответы от ' + unavailable + '.';
      }
      if (!rows.length) {
        result.hint = reason || (failed.size
          ? 'Не удалось завершить поиск. Недоступны данные ' + unavailable + '.'
          : context ? 'Совпадений по названию и году не найдено.' : 'Раздачи не найдены.');
        result.unavailable = !!reason || failed.size > 0;
      }
      remember(key, result);
      return result;
    });
    var job = {complete:complete, preview:Promise.race([preview, complete])};
    pending.set(key, job);
    return job;
  }

  return function search(q) {
    var context = titles.context(q);
    if (context) {
      // A display suffix from a catalog is not part of the release's name.
      ['title', 'originalTitle', 'searchTitle'].forEach(function (field) {
        context[field] = context[field].replace(/\s+\((?:мини-)?(?:сериал|фильм)\)$/i, '').trim();
      });
    }
    var queries = context ? titles.titles(context) : [String(q.q || '').trim()];
    if (!queries.length || queries.some(function (s) {
      return s.length < 2 || s.length > 160 || /[\x00-\x1f]|magnet:|:\/\//i.test(s);
    })) throw new Error('Введите название от 2 до 160 символов');
    var key = JSON.stringify([context, queries]);
    var entry = cache.get(key), age = entry && now() - entry.time;
    var saved = entry && now() - entry.savedAt < staleFor && entry.value.results.length ? entry : null;
    var job = pending.get(key);
    if (!job && entry && q.refresh !== '1' && (
      (q.wait === '1' && age < 10000) ||
      (saved && age < freshFor && !saved.value.partial && !saved.value.stale)
    )) return Promise.resolve(entry.value);
    if (!job) job = start(key, queries, context, saved);
    if (q.preview !== '1') return job.complete;
    if (saved) return Promise.resolve(Object.assign({}, saved.value, {
      pending:true, stale:true, notice:'Обновляем сохранённый список…'
    }));
    return job.preview;
  };
}
module.exports = {create:create};
